'use client';

import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  X,
  Send,
  Loader2,
  Copy,
  Check,
  Download,
  PlusCircle,
  RotateCcw,
  Bot
} from 'lucide-react';
import { AIChatMessage, AIOptionInfo, LegalNote, AIOptionsResponse, AITier, PracticeArea, PromptCategory, SelfPromptAction } from '../lib/types';
import { PRACTICE_AREAS, PROMPT_CATEGORIES, getLegalPromptPresets } from '../lib/prompts';
import { downloadTextFile } from '../lib/restore';

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

interface AICopilotDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  practiceArea?: PracticeArea;
  detectedPracticeArea?: PracticeArea;
  onPracticeAreaChange?: (area: PracticeArea) => void;
  onExecutePrompt: (tier: AITier, prompt: string, backendName?: string, practiceArea?: PracticeArea) => Promise<{ summary: string; inbound_warnings?: string[]; display_location?: string } | string>;
  onAddToNotes: (title: string, content: string, category?: LegalNote['category']) => void;
  isLoading: boolean;
}

export const AICopilotDrawer: React.FC<AICopilotDrawerProps> = ({
  isOpen,
  onClose,
  practiceArea = 'general',
  detectedPracticeArea = 'general',
  onPracticeAreaChange,
  onExecutePrompt,
  onAddToNotes,
  isLoading,
}) => {
  const [messages, setMessages] = useState<AIChatMessage[]>([]);
  const [customInput, setCustomInput] = useState<string>('');
  const [selectedPresetTitle, setSelectedPresetTitle] = useState<string | undefined>(undefined);
  const [selectedCategory, setSelectedCategory] = useState<'All' | PromptCategory>('All');
  const [allowSelection, setAllowSelection] = useState<boolean>(true);
  const inputRef = React.useRef<HTMLTextAreaElement | null>(null);
  const [aiOptions, setAiOptions] = useState<AIOptionInfo[]>([
    {
      tier: 'standard',
      backend_name: 'public-openai',
      enabled: false,
      label: 'OpenAI (Public API)',
      privacy_label: 'Public provider (OpenAI)',
      region: 'eu-west',
      display_location: 'OpenAI (Public API)',
    },
  ]);
  const [selectedBackend, setSelectedBackend] = useState<string>('public-openai');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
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
  }, [isOpen]);

  const selectedOption = aiOptions.find((o) => o.backend_name === selectedBackend) || aiOptions[0];
  const tier = selectedOption.tier;

  if (!isOpen) return null;

  const handlePreviewPreset = (item: SelfPromptAction) => {
    setCustomInput(item.prompt);
    setSelectedPresetTitle(item.title);
    inputRef.current?.focus();
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customInput.trim() || isLoading || !selectedOption?.enabled) return;

    const promptText = customInput.trim();
    const promptTitle = selectedPresetTitle;
    setCustomInput('');
    setSelectedPresetTitle(undefined);

    const userMsg: AIChatMessage = {
      id: `msg_${Date.now()}_u`,
      sender: 'user',
      text: promptText,
      promptTitle,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setMessages((prev) => [...prev, userMsg]);

    try {
      const res = await onExecutePrompt(tier, promptText, selectedOption.backend_name, practiceArea);
      const answer = typeof res === 'string' ? res : res.summary;
      const aiMsg: AIChatMessage = {
        id: `msg_${Date.now()}_a`,
        sender: 'assistant',
        text: answer,
        promptTitle,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: unknown) {
      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_err`,
          sender: 'assistant',
          text: `Error: ${(err instanceof Error ? err.message : String(err))}`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    }
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <aside className="w-80 sm:w-96 bg-white border-l border-[#e9e9e7] h-screen fixed right-0 top-0 shadow-xl flex flex-col z-50 select-none text-[#37352f]">
      {/* Drawer Header */}
      <div className="p-3.5 border-b border-[#e9e9e7] flex items-center justify-between bg-[#f7f7f5]">
        <div className="flex items-center space-x-2">
          <div className="w-6 h-6 rounded-md bg-purple-600 text-white flex items-center justify-center shadow-2xs">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-[#37352f]">AI Legal Copilot</h3>
            <p className="text-[10px] text-[#787774]">Safe Reasoning on Redacted Text</p>
          </div>
        </div>

        <div className="flex items-center space-x-1">
          {messages.length > 0 && (
            <button
              onClick={() => setMessages([])}
              className="p-1 rounded hover:bg-[#efefed] text-[#787774] cursor-pointer"
              title="Clear conversation"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-[#efefed] text-[#787774] hover:text-[#37352f] cursor-pointer"
            title="Close Drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* AI Provider / Tier Selector */}
      <div className="px-3.5 py-2 border-b border-[#e9e9e7] bg-white flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#787774]">AI Mode</span>
        <select
          value={selectedOption.backend_name}
          disabled={!allowSelection}
          onChange={(e) => setSelectedBackend(e.target.value)}
          className="text-[11px] font-medium text-[#37352f] bg-[#f7f7f5] border border-[#e9e9e7] rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-purple-500 max-w-[220px] disabled:opacity-60"
        >
          {aiOptions.map((opt) => (
            <option key={opt.backend_name || opt.label} value={opt.backend_name} disabled={!opt.enabled}>
              {opt.label}{!opt.enabled ? ' (Unavailable)' : ''}
            </option>
          ))}
        </select>
      </div>

      {/* 1-Click Self-Prompts (Categorized Presets) */}
      <div className="p-3 border-b border-[#e9e9e7] bg-[#fdfdfc] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#787774]">
            Legal Task Presets
          </span>
          <select
            value={practiceArea}
            onChange={(e) => onPracticeAreaChange?.(e.target.value as PracticeArea)}
            aria-label="Practice area lens"
            className="text-[10px] font-medium text-[#37352f] bg-white border border-[#e9e9e7] rounded px-1.5 py-0.5 focus:outline-none focus:ring-1 focus:ring-purple-500 max-w-[155px]"
          >
            {PRACTICE_AREAS.map((area) => (
              <option key={area.id} value={area.id}>
                {area.label}{area.id === detectedPracticeArea && area.id !== 'general' ? ' (Auto)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-1">
          {(['All', ...PROMPT_CATEGORIES] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full border cursor-pointer transition-colors ${
                selectedCategory === cat
                  ? 'bg-purple-600 text-white border-purple-600'
                  : 'bg-white text-[#787774] border-[#e9e9e7] hover:bg-[#f7f7f5]'
              }`}
            >
              {cat === 'Document Understanding'
                ? 'Understanding'
                : cat === 'Drafting Assistance'
                ? 'Drafting'
                : cat}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {(() => {
            const quickPrompts = getLegalPromptPresets({ practiceArea });
            const filtered = selectedCategory === 'All'
              ? quickPrompts
              : quickPrompts.filter((sp) => sp.category === selectedCategory);
            return filtered.map((sp) => {
              const isPreviewed = customInput === sp.prompt;
              const isContextual = sp.source === 'contextual';
              return (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => handlePreviewPreset(sp)}
                  disabled={isLoading || !selectedOption?.enabled}
                  className={`text-left p-2 rounded-lg border text-[11px] font-medium text-[#37352f] transition-all cursor-pointer truncate disabled:opacity-50 ${
                    isPreviewed
                      ? 'border-purple-600 bg-purple-50 ring-1 ring-purple-600'
                      : isContextual
                      ? 'border-amber-200 bg-amber-50/40 hover:border-amber-300 hover:bg-amber-50'
                      : 'border-[#e9e9e7] hover:border-purple-300 hover:bg-purple-50/40'
                  }`}
                  title="Click to preview and edit prompt before sending"
                >
                  <div className="truncate font-semibold">{sp.title}</div>
                  <div className="text-[9px] text-[#787774] truncate">
                    {isContextual ? `Suggested · ${sp.badge}` : sp.badge}
                  </div>
                </button>
              );
            });
          })()}
        </div>
      </div>

      {/* Chat Messages Stream */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 font-sans text-xs">
        {messages.length === 0 ? (
          <div className="py-12 text-center text-[#787774] text-xs space-y-2">
            <Bot className="w-8 h-8 mx-auto text-[#b4b2ac]" />
            <p className="font-medium">AI Copilot is ready.</p>
            <p className="text-[11px] text-[#787774] max-w-xs mx-auto">
              Click any self-prompt above or ask a question. The AI reasons on the safe redacted text.
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`p-3 rounded-xl border text-xs ${
                m.sender === 'user'
                  ? 'bg-[#f7f7f5] border-[#e9e9e7]'
                  : 'bg-white border-[#e9e9e7] shadow-2xs'
              }`}
            >
              <div className="flex items-center justify-between text-[10px] font-bold text-[#787774] mb-1.5 border-b border-[#e9e9e7]/60 pb-1">
                <span>{m.promptTitle || (m.sender === 'user' ? 'Prompt' : 'AI Analysis')}</span>
                {m.sender === 'assistant' && (
                  <div className="flex items-center space-x-1 font-normal">
                    <button
                      onClick={() => handleCopy(m.text, m.id)}
                      className="p-1 hover:bg-[#efefed] rounded cursor-pointer"
                      title="Copy"
                    >
                      {copiedId === m.id ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                    <button
                      onClick={() => downloadTextFile(m.text, `${m.promptTitle || 'analysis'}.md`)}
                      className="p-1 hover:bg-[#efefed] rounded cursor-pointer"
                      title="Download Markdown"
                    >
                      <Download className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => onAddToNotes(m.promptTitle || 'AI Insight', m.text, 'AI Insight')}
                      className="flex items-center gap-0.5 px-1.5 py-0.5 bg-purple-50 text-purple-800 rounded font-semibold cursor-pointer"
                      title="Save to Notes"
                    >
                      <PlusCircle className="w-2.5 h-2.5" />
                      <span>Note</span>
                    </button>
                  </div>
                )}
              </div>
              <div className="whitespace-pre-wrap leading-relaxed text-[#37352f]">
                {m.text}
              </div>
            </div>
          ))
        )}

        {isLoading && (
          <div className="p-3 rounded-xl bg-purple-50 border border-purple-200 text-purple-900 text-xs flex items-center space-x-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-purple-600" />
            <span>AI is reasoning on protected text...</span>
          </div>
        )}
      </div>

      {/* Drawer Input Bar */}
      <form onSubmit={handleCustomSubmit} className="p-2.5 border-t border-[#e9e9e7] bg-white">
        <div className="flex items-end space-x-1.5">
          <textarea
            ref={inputRef}
            rows={3}
            value={customInput}
            onChange={(e) => {
              setCustomInput(e.target.value);
              if (selectedPresetTitle) setSelectedPresetTitle(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleCustomSubmit(e);
              }
            }}
            disabled={isLoading}
            placeholder="Click a preset above to preview it here, or type a question..."
            className="flex-1 text-xs px-3 py-2 rounded-lg border border-[#e9e9e7] focus:outline-none focus:ring-1 focus:ring-purple-500 bg-[#f7f7f5] resize-y min-h-[64px]"
          />
          <button
            type="submit"
            disabled={!customInput.trim() || isLoading || !selectedOption?.enabled}
            className="p-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-40 cursor-pointer shrink-0"
            title="Send prompt"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
      </form>
    </aside>
  );
};
