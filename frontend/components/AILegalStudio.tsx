'use client';

import React, { useState, useEffect } from 'react';
import {
  Bot,
  Sparkles,
  Send,
  Loader2,
  Copy,
  Check,
  Download,
  ShieldCheck,
  PlusCircle,
  RotateCcw,
  FileText,
  Lock,
  Eye,
  EyeOff
} from 'lucide-react';
import { Block, DetectedEntity, LegalNote, PracticeArea, PromptCategory, AIChatMessage, AITier, AIOptionInfo, AIOptionsResponse } from '../lib/types';
import { PRACTICE_AREAS, PROMPT_CATEGORIES, getLegalPromptPresets } from '../lib/prompts';
import { compileProtectedDocument, downloadTextFile, restoreProtectedText } from '../lib/restore';

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

const DEFAULT_OPTIONS: AIOptionInfo[] = [
  {
    tier: 'standard',
    backend_name: 'public-openai',
    enabled: false,
    label: 'OpenAI (Public API)',
    privacy_label: 'Public provider (OpenAI) — placeholders only',
    region: 'eu-west',
    display_location: 'OpenAI (Public API)',
  },
  {
    tier: 'standard',
    backend_name: 'public-gemini',
    enabled: false,
    label: 'Google Gemini (Public API)',
    privacy_label: 'Public provider (Gemini) — placeholders only',
    region: 'global',
    display_location: 'Gemini (Public API)',
  },
  {
    tier: 'private',
    backend_name: 'cloud-deepseek',
    enabled: false,
    label: 'Cloud DeepSeek (UK region)',
    privacy_label: 'DeepSeek hosted by a UK-region cloud (managed, in-region)',
    region: 'uk-managed',
    display_location: 'Cloud DeepSeek, UK',
    status_note: 'Not yet provisioned.',
  },
  {
    tier: 'private',
    backend_name: 'private-gpu-deepseek',
    enabled: false,
    label: 'Private DeepSeek (Private GPUs)',
    privacy_label: 'Self-hosted DeepSeek on private GPUs (future)',
    region: 'private-gpu',
    display_location: 'Private GPU DeepSeek',
    status_note: 'Not yet provisioned.',
  },
];

interface AILegalStudioProps {
  blocks: Block[];
  entities: DetectedEntity[];
  includeHidden: boolean;
  practiceArea?: PracticeArea;
  detectedPracticeArea?: PracticeArea;
  onPracticeAreaChange?: (area: PracticeArea) => void;
  onExecutePrompt: (tier: AITier, prompt: string, backendName?: string, practiceArea?: PracticeArea) => Promise<{ summary: string; inbound_warnings?: string[]; display_location?: string } | string>;
  onAddToNotes: (title: string, content: string, category?: LegalNote['category']) => void;
  isLoading: boolean;
}

export const AILegalStudio: React.FC<AILegalStudioProps> = ({
  blocks,
  entities,
  includeHidden,
  practiceArea = 'general',
  detectedPracticeArea = 'general',
  onPracticeAreaChange,
  onExecutePrompt,
  onAddToNotes,
  isLoading,
}) => {
  const [selectedBackend, setSelectedBackend] = useState<string>('public-openai');
  const [aiOptions, setAiOptions] = useState<AIOptionInfo[]>(DEFAULT_OPTIONS);
  const [allowSelection, setAllowSelection] = useState<boolean>(true);
  const [customPrompt, setCustomPrompt] = useState<string>('');
  const [selectedPresetTitle, setSelectedPresetTitle] = useState<string | undefined>(undefined);
  const [selectedCategory, setSelectedCategory] = useState<'All' | PromptCategory>('All');
  const [chatHistory, setChatHistory] = useState<AIChatMessage[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showRedactedDoc, setShowRedactedDoc] = useState<boolean>(true);
  const [outputViewMode, setOutputViewMode] = useState<Record<string, 'restored' | 'raw' | 'side_by_side'>>({});
  const promptInputRef = React.useRef<HTMLTextAreaElement | null>(null);

  const allPrompts = getLegalPromptPresets({ practiceArea });
  const visiblePresets = selectedCategory === 'All'
    ? allPrompts
    : allPrompts.filter((p) => p.category === selectedCategory);

  useEffect(() => {
    let active = true;
    fetch(`${BACKEND_URL}/api/llm/options`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: AIOptionsResponse | null) => {
        if (active && data?.options?.length) {
          const nonDemo = data.options.filter((o) => o.tier !== 'demo');
          if (nonDemo.length > 0) {
            setAiOptions(nonDemo);
            setAllowSelection(data.allow_client_tier_selection);
            const firstEnabled = nonDemo.find((o) => o.enabled);
            if (firstEnabled) {
              setSelectedBackend((prev) =>
                nonDemo.some((o) => o.backend_name === prev && o.enabled) ? prev : firstEnabled.backend_name
              );
            }
          }
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const compiledText = compileProtectedDocument(blocks, entities, includeHidden);
  const selectedOption = aiOptions.find((o) => o.backend_name === selectedBackend) || aiOptions[0];
  const hasEnabledProvider = aiOptions.some((o) => o.enabled);

  const runPrompt = async (promptText: string, promptTitle?: string) => {
    if (!selectedOption?.enabled || isLoading) return;

    const userMsg: AIChatMessage = {
      id: `msg_${Date.now()}_u`,
      sender: 'user',
      text: promptText,
      promptTitle,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    setChatHistory((prev) => [...prev, userMsg]);

    try {
      const res = await onExecutePrompt(selectedOption.tier, promptText, selectedOption.backend_name, practiceArea);
      const summaryText = typeof res === 'string' ? res : res.summary;
      const inboundWarnings = typeof res === 'object' ? (res.inbound_warnings || []) : [];
      const displayLocation = typeof res === 'object' ? res.display_location : undefined;
      const aiMsg: AIChatMessage = {
        id: `msg_${Date.now()}_a`,
        sender: 'assistant',
        text: summaryText,
        inbound_warnings: inboundWarnings,
        display_location: displayLocation,
        promptTitle,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setChatHistory((prev) => [...prev, aiMsg]);
    } catch (err: unknown) {
      setChatHistory((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_err`,
          sender: 'assistant',
          text: `Error: ${(err instanceof Error ? err.message : String(err))}`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);
    }
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPrompt.trim() || isLoading || !selectedOption?.enabled) return;
    const text = customPrompt.trim();
    const title = selectedPresetTitle;
    setCustomPrompt('');
    setSelectedPresetTitle(undefined);
    await runPrompt(text, title);
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleDownload = (text: string, title?: string) => {
    const filename = `${title ? title.toLowerCase().replace(/\s+/g, '-') : 'ai-analysis'}-${Date.now()}.md`;
    downloadTextFile(text, filename);
  };

  const renderRedactedPreview = (text: string) => {
    const placeholderRegex = /(\[[A-Z_]+(?:\s+\d+)?\])/g;
    return text.split(placeholderRegex).map((part, idx) => {
      if (placeholderRegex.test(part)) {
        return (
          <span
            key={`p_${idx}`}
            className="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-mono text-[11px] font-semibold"
          >
            {part}
          </span>
        );
      }
      return <span key={`t_${idx}`}>{part}</span>;
    });
  };

  return (
    <div className="space-y-4">
      {/* Top Bar: Provider Selection (Always Visible) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
              <Bot className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-sm text-slate-900">AI Legal Studio</h3>
                <span className="text-[10px] bg-emerald-50 text-emerald-800 font-semibold px-2 py-0.5 rounded-full border border-emerald-200 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-emerald-600" />
                  Redacted Payload Only
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Ask questions about the redacted document below. Real names and details are restored only in your browser.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowRedactedDoc(!showRedactedDoc)}
              className="flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 px-2.5 py-1.5 rounded-lg cursor-pointer"
            >
              {showRedactedDoc ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showRedactedDoc ? 'Hide Redacted Doc' : 'Show Redacted Doc'}</span>
            </button>
            {chatHistory.length > 0 && (
              <button
                type="button"
                onClick={() => setChatHistory([])}
                className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Model Selector Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
          {aiOptions.map((opt) => {
            const isSelected = selectedOption?.backend_name === opt.backend_name;
            const disabled = !opt.enabled || !allowSelection;
            return (
              <label
                key={opt.backend_name}
                className={`border rounded-lg p-2.5 transition-all flex flex-col justify-between ${
                  disabled
                    ? 'border-slate-200 bg-slate-50/70 text-slate-400 cursor-not-allowed'
                    : isSelected
                    ? 'border-indigo-600 bg-indigo-50/50 text-indigo-950 ring-1 ring-indigo-600 cursor-pointer'
                    : 'border-slate-200 hover:border-slate-300 text-slate-700 cursor-pointer'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold truncate">{opt.label}</span>
                  {!opt.enabled ? (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-medium bg-slate-200 text-slate-600 px-1.5 py-0.5 rounded shrink-0">
                      <Lock className="w-2.5 h-2.5" />
                      Soon
                    </span>
                  ) : (
                    <span className={`w-2 h-2 rounded-full shrink-0 ${isSelected ? 'bg-indigo-600' : 'bg-emerald-500'}`} />
                  )}
                  <input
                    type="radio"
                    name="backend_select"
                    disabled={disabled}
                    checked={isSelected}
                    onChange={() => setSelectedBackend(opt.backend_name)}
                    className="sr-only"
                  />
                </div>
                <p className="text-[10px] text-slate-500 mt-1 line-clamp-1" title={opt.privacy_label}>
                  {opt.privacy_label}
                </p>
                {!opt.enabled && opt.status_note && (
                  <p className="text-[10px] text-slate-400 mt-0.5 italic line-clamp-1" title={opt.status_note}>
                    {opt.status_note}
                  </p>
                )}
              </label>
            );
          })}
        </div>
      </div>

      {/* Main Split Workspace: Redacted Doc Reference + AI Q&A */}
      <div className={`grid grid-cols-1 ${showRedactedDoc ? 'lg:grid-cols-12' : ''} gap-4 items-start`}>
        {/* Left: Redacted Document Reference */}
        {showRedactedDoc && (
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden flex flex-col max-h-[620px]">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-3.5 h-3.5 text-slate-600" />
                <span className="text-xs font-bold text-slate-800">Redacted Document (Sent to AI)</span>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(compiledText, 'redacted_doc')}
                className="text-[11px] text-slate-600 hover:text-slate-900 flex items-center gap-1 px-2 py-0.5 rounded hover:bg-slate-200/60 cursor-pointer"
              >
                {copiedId === 'redacted_doc' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedId === 'redacted_doc' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="p-4 overflow-y-auto text-xs text-slate-700 leading-relaxed whitespace-pre-wrap font-sans">
              {compiledText ? renderRedactedPreview(compiledText) : (
                <span className="text-slate-400 italic">No document text available.</span>
              )}
            </div>
          </div>
        )}

        {/* Right: Prompt Bar + Quick Actions + Conversation */}
        <div className={`${showRedactedDoc ? 'lg:col-span-7' : ''} space-y-4`}>
          {/* Prompt Input at the Top */}
          <form onSubmit={handleCustomSubmit} className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs font-bold text-slate-800">
                  Everyday Legal Presets &amp; Custom Prompt
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={practiceArea}
                    onChange={(e) => onPracticeAreaChange?.(e.target.value as PracticeArea)}
                    aria-label="Practice area lens"
                    className="text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-2 py-0.5 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                  >
                    {PRACTICE_AREAS.map((area) => (
                      <option key={area.id} value={area.id}>
                        {area.label}{area.id === detectedPracticeArea && area.id !== 'general' ? ' (Auto)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {(['All', ...PROMPT_CATEGORIES] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border transition-colors cursor-pointer ${
                      selectedCategory === cat
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
              {visiblePresets.map((item) => {
                const isPreviewed = customPrompt === item.prompt;
                const isContextual = item.source === 'contextual';
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isLoading || !hasEnabledProvider}
                    onClick={() => {
                      setCustomPrompt(item.prompt);
                      setSelectedPresetTitle(item.title);
                      promptInputRef.current?.focus();
                    }}
                    title="Click to preview and edit prompt before sending"
                    className={`text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed min-w-0 ${
                      isPreviewed
                        ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-600'
                        : isContextual
                        ? 'border-amber-200 bg-amber-50/40 hover:bg-amber-50 hover:border-amber-300'
                        : 'border-indigo-200/80 bg-indigo-50/40 hover:bg-indigo-50 hover:border-indigo-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Sparkles className={`w-3 h-3 shrink-0 ${isContextual ? 'text-amber-600' : 'text-indigo-600'}`} />
                        <span className="text-[11px] font-semibold text-indigo-950 truncate">{item.title}</span>
                      </div>
                      {isContextual && (
                        <span className="text-[9px] font-semibold uppercase tracking-wide bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded shrink-0">
                          Suggested
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-600 truncate mt-0.5">{item.description}</p>
                  </button>
                );
              })}
            </div>

            <div className="flex items-end gap-2">
              <textarea
                ref={promptInputRef}
                rows={3}
                value={customPrompt}
                onChange={(e) => {
                  setCustomPrompt(e.target.value);
                  if (selectedPresetTitle) setSelectedPresetTitle(undefined);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleCustomSubmit(e);
                  }
                }}
                disabled={isLoading || !hasEnabledProvider}
                placeholder={
                  hasEnabledProvider
                    ? 'Click any preset above to preview it here, or type your own question (Enter to send, Shift+Enter for newline)...'
                    : 'No AI provider enabled — add OPENAI_API_KEY or GEMINI_API_KEY in backend/.env'
                }
                className="flex-1 text-xs px-3.5 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 bg-slate-50/50 resize-y min-h-[72px]"
              />
              <button
                type="submit"
                disabled={!customPrompt.trim() || isLoading || !selectedOption?.enabled}
                className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 h-[38px]"
              >
                {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{isLoading ? 'Sending...' : 'Ask AI'}</span>
              </button>
            </div>
          </form>

          {/* Loading Banner */}
          {isLoading && (
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3.5 flex items-center justify-center gap-2.5 text-indigo-900 text-xs">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
              <span className="font-medium">
                Analysing protected document with {selectedOption?.label}...
              </span>
            </div>
          )}

          {/* Conversation Stream */}
          {chatHistory.length === 0 && !isLoading ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-xl p-8 text-center text-xs text-slate-500">
              Select a legal task preset or ask a custom question above to analyse the redacted document using{' '}
              <strong>{selectedOption?.label}</strong>.
            </div>
          ) : (
            <div className="space-y-3">
              {chatHistory.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl border p-4 shadow-2xs ${
                    msg.sender === 'user' ? 'bg-slate-50 border-slate-200' : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-2.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-6 h-6 rounded-md flex items-center justify-center text-[11px] font-bold ${
                          msg.sender === 'user' ? 'bg-slate-200 text-slate-700' : 'bg-indigo-600 text-white'
                        }`}
                      >
                        {msg.sender === 'user' ? 'Q' : 'AI'}
                      </span>
                      <span className="text-xs font-bold text-slate-800">
                        {msg.promptTitle || (msg.sender === 'user' ? 'Question' : 'AI Response')}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span>{msg.timestamp}</span>
                      {msg.sender === 'assistant' && (
                        <>
                          <button
                            onClick={() => handleCopy(msg.text, msg.id)}
                            className="p-1 text-slate-500 hover:text-slate-800 rounded hover:bg-slate-100 cursor-pointer"
                            title="Copy"
                          >
                            {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            onClick={() => handleDownload(msg.text, msg.promptTitle)}
                            className="p-1 text-slate-500 hover:text-indigo-600 rounded hover:bg-slate-100 cursor-pointer"
                            title="Download Markdown"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => onAddToNotes(msg.promptTitle || 'AI Analysis', msg.text, 'AI Insight')}
                            className="flex items-center gap-1 text-[11px] text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2 py-0.5 rounded cursor-pointer"
                          >
                            <PlusCircle className="w-3 h-3" />
                            <span>Save Note</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {msg.sender === 'user' ? (
                    <div className="text-xs sm:text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                      {msg.text}
                    </div>
                  ) : (
                    (() => {
                      const restoreRes = restoreProtectedText(msg.text, entities);
                      const mode = outputViewMode[msg.id] || 'restored';

                      return (
                        <div className="space-y-3">
                          {msg.inbound_warnings && msg.inbound_warnings.length > 0 && (
                            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1">
                              <div className="font-semibold flex items-center gap-1.5 text-amber-800">
                                <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                                <span>Inbound Scan Notice:</span>
                              </div>
                              <ul className="list-disc list-inside space-y-0.5 text-[11px]">
                                {msg.inbound_warnings.map((warn, wIdx) => (
                                  <li key={wIdx}>{warn}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px]">
                            <div className="flex items-center gap-2">
                              {msg.display_location && (
                                <span className="text-slate-600">
                                  Provider: <strong className="text-slate-800">{msg.display_location}</strong>
                                </span>
                              )}
                              <span className="font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                Restored {restoreRes.restoredCount}/{restoreRes.totalPlaceholders}
                              </span>
                            </div>

                            <div className="flex items-center gap-1">
                              {(['restored', 'raw', 'side_by_side'] as const).map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => setOutputViewMode((prev) => ({ ...prev, [msg.id]: m }))}
                                  className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                                    mode === m
                                      ? 'bg-indigo-600 text-white'
                                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {m === 'restored' ? 'Restored' : m === 'raw' ? 'Protected' : 'Compare'}
                                </button>
                              ))}
                            </div>
                          </div>

                          {mode === 'restored' && (
                            <div className="text-xs sm:text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                              {restoreRes.restoredText}
                            </div>
                          )}

                          {mode === 'raw' && (
                            <div className="text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50 p-3 rounded-lg border border-slate-200">
                              {msg.text}
                            </div>
                          )}

                          {mode === 'side_by_side' && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                                <div className="text-[10px] font-bold text-slate-500 uppercase">Protected AI Output</div>
                                <div className="font-mono text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                                  {msg.text}
                                </div>
                              </div>
                              <div className="rounded-lg border border-indigo-200 bg-indigo-50/20 p-3 space-y-1.5">
                                <div className="text-[10px] font-bold text-indigo-700 uppercase">Restored View</div>
                                <div className="text-xs sm:text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                                  {restoreRes.restoredText}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
