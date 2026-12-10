'use client';

import React, { useState, useEffect } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  NotebookPen,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { Block, DetectedEntity, LegalNote, SelfPromptAction, AIChatMessage, AITier, AIOptionInfo, AIOptionsResponse } from '../lib/types';
import { compileProtectedDocument, downloadTextFile, restoreProtectedText } from '../lib/restore';
import { Badge, Button, cx, IconButton, inputClass, ProtectedText, Segmented } from './ui';

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

/** Message ids are created in event handlers, never during render. */
const newMessageId = (suffix: string) => `msg_${Date.now()}_${suffix}`;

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
  onExecutePrompt: (tier: AITier, prompt: string, backendName?: string) => Promise<{ summary: string; inbound_warnings?: string[]; display_location?: string } | string>;
  onAddToNotes: (title: string, content: string, category?: LegalNote['category']) => void;
  isLoading: boolean;
}

const ENABLE_PHASE2_EXTENDED_TASKS = process.env.NEXT_PUBLIC_ENABLE_PHASE2_TASKS === 'true';

const ALL_SELF_PROMPTS: SelfPromptAction[] = [
  {
    id: 'summary',
    title: 'Executive Legal Summary',
    badge: 'Summary',
    description: 'Summarise parties, core issues, and next steps.',
    prompt: 'Provide a structured executive legal summary of this matter: 1. Parties and context, 2. Core issues, 3. Key obligations or claims, 4. Immediate next steps.'
  },
  {
    id: 'risks',
    title: 'Risk & Liability Analysis',
    badge: 'Risk',
    description: 'Analyze legal risks, exposures, and regulatory issues.',
    prompt: 'Perform a comprehensive legal risk and liability assessment on this document: 1. Financial exposure, 2. Breach and enforcement risks, 3. Regulatory or SRA compliance obligations.'
  },
  {
    id: 'obligations',
    title: 'Obligations & Deadlines',
    badge: 'Deadlines',
    description: 'Extract all action items, conditions, and timetable.',
    prompt: 'Extract all legal obligations, conditions precedent, undertakings, and procedural deadlines from this document into a clear Markdown table with responsible parties and due dates.'
  },
  {
    id: 'advice_memo',
    title: 'Draft Client Advice Memo',
    badge: 'Drafting',
    description: 'Draft a formal advice memorandum for the client.',
    prompt: 'Draft a formal, privileged Client Legal Advice Memorandum based on this document. Outline executive recommendations, legal strengths, tactical posture, and proposed next actions.'
  },
];

const SELF_PROMPTS: SelfPromptAction[] = ENABLE_PHASE2_EXTENDED_TASKS
  ? ALL_SELF_PROMPTS
  : ALL_SELF_PROMPTS.filter((p) => p.id === 'summary');

export const AILegalStudio: React.FC<AILegalStudioProps> = ({
  blocks,
  entities,
  includeHidden,
  onExecutePrompt,
  onAddToNotes,
  isLoading,
}) => {
  const [selectedBackend, setSelectedBackend] = useState<string>('public-openai');
  const [aiOptions, setAiOptions] = useState<AIOptionInfo[]>(DEFAULT_OPTIONS);
  const [allowSelection, setAllowSelection] = useState<boolean>(true);
  const [customPrompt, setCustomPrompt] = useState<string>('');
  const [chatHistory, setChatHistory] = useState<AIChatMessage[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showRedactedDoc, setShowRedactedDoc] = useState<boolean>(true);
  const [outputViewMode, setOutputViewMode] = useState<Record<string, 'restored' | 'raw' | 'side_by_side'>>({});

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
      id: newMessageId('u'),
      sender: 'user',
      text: promptText,
      promptTitle,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    setChatHistory((prev) => [...prev, userMsg]);

    try {
      const res = await onExecutePrompt(selectedOption.tier, promptText, selectedOption.backend_name);
      const summaryText = typeof res === 'string' ? res : res.summary;
      const inboundWarnings = typeof res === 'object' ? (res.inbound_warnings || []) : [];
      const displayLocation = typeof res === 'object' ? res.display_location : undefined;
      const aiMsg: AIChatMessage = {
        id: newMessageId('a'),
        sender: 'assistant',
        text: summaryText,
        inbound_warnings: inboundWarnings,
        display_location: displayLocation,
        promptTitle,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setChatHistory((prev) => [...prev, aiMsg]);
    } catch (caught: unknown) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      setChatHistory((prev) => [
        ...prev,
        {
          id: newMessageId('err'),
          sender: 'assistant',
          text: `Error: ${err.message}`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);
    }
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPrompt.trim() || isLoading || !selectedOption?.enabled) return;
    const text = customPrompt.trim();
    setCustomPrompt('');
    await runPrompt(text);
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

  const busy = isLoading;
  const canSend = Boolean(selectedOption?.enabled) && !busy;

  return (
    <div className="space-y-4">
      {/* Provider choice */}
      <fieldset className="rounded-lg border border-line bg-surface p-4 shadow-raise">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <legend className="text-[15px] font-semibold text-ink">Choose where the masked text goes</legend>
            <p className="mt-0.5 text-[13px] text-muted">
              Every provider receives placeholders only. Names are put back in this browser after the answer arrives.
            </p>
          </div>
          <Badge tone="seal" icon={<ShieldCheck className="h-3.5 w-3.5" />}>
            Masked text only
          </Badge>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {aiOptions.map((opt) => {
            const isSelected = selectedOption?.backend_name === opt.backend_name;
            const disabled = !opt.enabled || !allowSelection;
            return (
              <label
                key={opt.backend_name}
                className={cx(
                  'relative flex flex-col gap-1 rounded-md border p-3 transition-colors',
                  disabled
                    ? 'cursor-not-allowed border-line bg-vellum'
                    : isSelected
                      ? 'cursor-pointer border-brand bg-brand-tint shadow-[inset_0_0_0_1px_var(--color-brand)]'
                      : 'cursor-pointer border-line-strong bg-surface hover:border-faint',
                  'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand'
                )}
              >
                <input
                  type="radio"
                  name="backend_select"
                  disabled={disabled}
                  checked={isSelected}
                  onChange={() => setSelectedBackend(opt.backend_name)}
                  className="sr-only"
                />
                <span className="flex items-center justify-between gap-2">
                  <span className={cx('text-sm font-semibold', disabled ? 'text-muted' : 'text-ink')}>{opt.label}</span>
                  {!opt.enabled ? (
                    <Badge icon={<Lock className="h-3 w-3" />}>Not set up</Badge>
                  ) : isSelected ? (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-brand">
                      <Check aria-hidden="true" className="h-2.5 w-2.5 text-white" strokeWidth={3} />
                    </span>
                  ) : (
                    <span aria-hidden="true" className="h-4 w-4 rounded-full border border-line-strong" />
                  )}
                </span>
                <span className="text-xs text-muted">{opt.privacy_label}</span>
                {!opt.enabled && opt.status_note && <span className="text-xs text-faint">{opt.status_note}</span>}
              </label>
            );
          })}
        </div>
        {!hasEnabledProvider && (
          <p className="mt-3 rounded-md border border-caution-line bg-caution-tint px-3 py-2 text-[13px] text-ink">
            No AI provider is switched on yet. An administrator can enable one by adding <code className="font-mono text-xs">OPENAI_API_KEY</code>{' '}
            or <code className="font-mono text-xs">GEMINI_API_KEY</code> to <code className="font-mono text-xs">backend/.env</code>.
          </p>
        )}
      </fieldset>

      <div className={cx('grid grid-cols-1 items-start gap-4', showRedactedDoc && 'lg:grid-cols-12')}>
        {/* What the AI sees */}
        {showRedactedDoc && (
          <section
            aria-labelledby="ai-sees-heading"
            className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-raise lg:sticky lg:top-4 lg:col-span-5 lg:max-h-[calc(100dvh-190px)]"
          >
            <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
              <h2 id="ai-sees-heading" className="text-[15px] font-semibold text-ink">
                What the AI sees
              </h2>
              <Button
                size="sm"
                variant="ghost"
                icon={copiedId === 'redacted_doc' ? <Check className="h-4 w-4 text-seal" /> : <Copy className="h-4 w-4" />}
                onClick={() => handleCopy(compiledText, 'redacted_doc')}
              >
                {copiedId === 'redacted_doc' ? 'Copied' : 'Copy'}
              </Button>
            </header>
            <div className="max-h-[420px] overflow-y-auto whitespace-pre-wrap px-4 py-4 font-serif text-[15px] leading-[1.7] text-ink lg:max-h-none">
              {compiledText ? <ProtectedText text={compiledText} /> : <span className="italic text-muted">No document text available.</span>}
            </div>
          </section>
        )}

        {/* Conversation */}
        <div className={cx('space-y-4', showRedactedDoc && 'lg:col-span-7')}>
          <form onSubmit={handleCustomSubmit} className="space-y-3 rounded-lg border border-line bg-surface p-4 shadow-raise" aria-busy={busy}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="ai-question" className="text-[15px] font-semibold text-ink">
                Ask about this document
              </label>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={showRedactedDoc ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  onClick={() => setShowRedactedDoc(!showRedactedDoc)}
                  aria-pressed={showRedactedDoc}
                >
                  {showRedactedDoc ? 'Hide masked text' : 'Show masked text'}
                </Button>
                {chatHistory.length > 0 && (
                  <Button size="sm" variant="ghost" icon={<RotateCcw className="h-4 w-4" />} onClick={() => setChatHistory([])}>
                    Clear
                  </Button>
                )}
              </div>
            </div>
            <textarea
              id="ai-question"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  if (!e.nativeEvent.isComposing) (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
                }
              }}
              disabled={busy || !hasEnabledProvider}
              rows={3}
              aria-describedby="ai-question-hint"
              placeholder={
                hasEnabledProvider
                  ? 'e.g. What is [PERSON 2] claiming against [ORG 1], and what are the deadlines?'
                  : 'Switch on an AI provider to ask questions'
              }
              className={cx(inputClass, 'w-full resize-y py-2 leading-relaxed')}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id="ai-question-hint" className="text-xs text-muted">
                Refer to people by their placeholder. Ctrl or ⌘ + Enter sends.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {SELF_PROMPTS.map((item) => (
                  <Button
                    key={item.id}
                    size="sm"
                    variant="secondary"
                    disabled={!canSend}
                    icon={<Sparkles className="h-4 w-4 text-brand" />}
                    onClick={() => runPrompt(item.prompt, item.title)}
                    title={item.description}
                  >
                    {item.title}
                  </Button>
                ))}
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!customPrompt.trim() || !canSend}
                  icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                >
                  {busy ? 'Sending' : 'Send'}
                </Button>
              </div>
            </div>
          </form>

          <div aria-live="polite" className="sr-only">
            {busy ? `Sending masked text to ${selectedOption?.label}.` : ''}
          </div>

          {busy && (
            <div className="flex items-center gap-2.5 rounded-lg border border-brand/30 bg-brand-tint px-4 py-3 text-sm text-brand">
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              Sending the masked text through the outbound guard to {selectedOption?.label}…
            </div>
          )}

          {chatHistory.length === 0 && !busy ? (
            <div className="rounded-lg border border-dashed border-line-strong px-6 py-10 text-center">
              <p className="font-medium text-ink">No questions yet</p>
              <p className="mx-auto mt-1 max-w-[46ch] text-sm text-muted">
                Ask a question or run <strong className="font-semibold text-ink">{SELF_PROMPTS[0]?.title}</strong>. The answer comes back
                with placeholders, and names are restored here in your browser.
              </p>
            </div>
          ) : (
            <ol className="space-y-3" aria-label="Conversation">
              {chatHistory.map((msg) => (
                <li
                  key={msg.id}
                  className={cx(
                    'rounded-lg border p-4',
                    msg.sender === 'user' ? 'ml-6 border-line bg-vellum sm:ml-12' : 'border-line bg-surface shadow-raise'
                  )}
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-ink">
                      {msg.sender === 'user' ? 'You asked' : msg.promptTitle || 'Answer'}
                      <span className="ml-2 text-xs font-normal text-muted">{msg.timestamp}</span>
                    </p>
                    {msg.sender === 'assistant' && (
                      <div className="flex items-center gap-0.5">
                        <IconButton label="Copy answer" onClick={() => handleCopy(msg.text, msg.id)}>
                          {copiedId === msg.id ? <Check className="h-4 w-4 text-seal" /> : <Copy className="h-4 w-4" />}
                        </IconButton>
                        <IconButton label="Download as Markdown" onClick={() => handleDownload(msg.text, msg.promptTitle)}>
                          <Download className="h-4 w-4" />
                        </IconButton>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<NotebookPen className="h-4 w-4" />}
                          onClick={() => onAddToNotes(msg.promptTitle || 'AI analysis', msg.text, 'AI Insight')}
                        >
                          Save to notes
                        </Button>
                      </div>
                    )}
                  </div>

                  {msg.sender === 'user' ? (
                    <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-ink">{msg.text}</p>
                  ) : (
                    (() => {
                      const restoreRes = restoreProtectedText(msg.text, entities);
                      const mode = outputViewMode[msg.id] || 'restored';
                      const isError = msg.text.startsWith('Error:');

                      if (isError) {
                        return (
                          <p role="alert" className="rounded-md border border-danger-line bg-danger-tint px-3 py-2 text-sm text-danger">
                            {msg.text}
                          </p>
                        );
                      }

                      return (
                        <div className="space-y-3">
                          {msg.inbound_warnings && msg.inbound_warnings.length > 0 && (
                            <div className="rounded-md border border-caution-line bg-caution-tint px-3 py-2 text-[13px] text-ink">
                              <p className="font-semibold text-caution">The answer was scanned on the way back in</p>
                              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                                {msg.inbound_warnings.map((warn, wIdx) => (
                                  <li key={wIdx}>{warn}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                              <Badge tone="seal" icon={<Undo2 className="h-3 w-3" />}>
                                {restoreRes.restoredCount} of {restoreRes.totalPlaceholders} names restored in your browser
                              </Badge>
                              {msg.display_location && <span>via {msg.display_location}</span>}
                            </div>
                            <Segmented
                              size="xs"
                              label="Answer view"
                              value={mode}
                              onChange={(m) => setOutputViewMode((prev) => ({ ...prev, [msg.id]: m }))}
                              options={[
                                { value: 'restored', label: 'With names' },
                                { value: 'raw', label: 'As received' },
                                { value: 'side_by_side', label: 'Compare' },
                              ]}
                            />
                          </div>

                          {mode === 'restored' && (
                            <div className="whitespace-pre-wrap text-[15px] leading-relaxed text-ink">{restoreRes.restoredText}</div>
                          )}

                          {mode === 'raw' && (
                            <div className="whitespace-pre-wrap rounded-md border border-line bg-vellum p-3 text-[15px] leading-relaxed text-ink">
                              <ProtectedText text={msg.text} />
                            </div>
                          )}

                          {mode === 'side_by_side' && (
                            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                              <div className="rounded-md border border-line bg-vellum p-3">
                                <p className="mb-1.5 text-xs font-medium text-muted">As received from the AI</p>
                                <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
                                  <ProtectedText text={msg.text} />
                                </div>
                              </div>
                              <div className="rounded-md border border-seal-line bg-surface p-3">
                                <p className="mb-1.5 text-xs font-medium text-seal-strong">With names, in your browser only</p>
                                <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{restoreRes.restoredText}</div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
};
