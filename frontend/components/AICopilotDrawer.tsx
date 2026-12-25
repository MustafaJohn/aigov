'use client';

import React, { useState, useEffect } from 'react';
import { Check, Copy, Download, Loader2, Lock, MessageSquareText, NotebookPen, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { AIChatMessage, AIOptionInfo, AIOptionsResponse, AITier, DetectedEntity, LegalNote, PracticeArea, PromptCategory, SelfPromptAction } from '../lib/types';
import { PRACTICE_AREAS, PROMPT_CATEGORIES, getLegalPromptPresets } from '../lib/prompts';
import { downloadTextFile, restoreProtectedText } from '../lib/restore';
import { Badge, cx, IconButton, inputClass } from './ui';

const BACKEND_URL = process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

/** Message ids are created in event handlers, never during render. */
const newMessageId = (suffix: string) => `msg_${Date.now()}_${suffix}`;

interface AICopilotDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  practiceArea?: PracticeArea;
  detectedPracticeArea?: PracticeArea;
  onPracticeAreaChange?: (area: PracticeArea) => void;
  onExecutePrompt: (tier: AITier, prompt: string, backendName?: string, practiceArea?: PracticeArea) => Promise<{ summary: string; inbound_warnings?: string[]; display_location?: string } | string>;
  onAddToNotes: (title: string, content: string, category?: LegalNote['category']) => void;
  isLoading: boolean;
  /** Used only to restore placeholders in this browser; never sent anywhere. */
  entities?: DetectedEntity[];
  /** True while the fail-safe gate is closed; the drawer then explains why instead of offering to send. */
  aiLocked?: boolean;
  lockedReason?: string | null;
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
  entities = [],
  aiLocked = false,
  lockedReason = null,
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

  // Escape closes the drawer.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);


  const handlePreviewPreset = (item: SelfPromptAction) => {
    setCustomInput(item.prompt);
    setSelectedPresetTitle(item.title);
    inputRef.current?.focus();
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customInput.trim() || isLoading || aiLocked || !selectedOption?.enabled) return;

    const promptText = customInput.trim();
    const promptTitle = selectedPresetTitle;
    setCustomInput('');
    setSelectedPresetTitle(undefined);

    const userMsg: AIChatMessage = {
      id: newMessageId('u'),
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
        id: newMessageId('a'),
        sender: 'assistant',
        text: answer,
        promptTitle,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (caught: unknown) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      setMessages((prev) => [
        ...prev,
        {
          id: newMessageId('err'),
          sender: 'assistant',
          text: `Error: ${err.message}`,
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

  if (!isOpen) return null;

  const canSend = !isLoading && !aiLocked && Boolean(selectedOption?.enabled);
  const allPresets = getLegalPromptPresets({ practiceArea });
  const presets = selectedCategory === 'All' ? allPresets : allPresets.filter((sp) => sp.category === selectedCategory);

  return (
    <aside
      id="ai-drawer"
      aria-labelledby="ai-drawer-title"
      className="sheet-in fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-line bg-surface shadow-float sm:w-[400px]"
    >
      <header className="flex h-14 items-center justify-between gap-2 border-b border-line px-4">
        <div className="flex items-center gap-2">
          <MessageSquareText aria-hidden="true" className="h-4 w-4 text-brand" />
          <h2 id="ai-drawer-title" className="text-[15px] font-semibold text-ink">
            Quick ask
          </h2>
          <Badge tone="seal">Masked text only</Badge>
        </div>
        <div className="flex items-center gap-0.5">
          {messages.length > 0 && (
            <IconButton label="Clear conversation" onClick={() => setMessages([])}>
              <RotateCcw className="h-4 w-4" />
            </IconButton>
          )}
          <IconButton label="Close quick ask" onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>
      </header>

      {aiLocked ? (
        <div className="m-4 rounded-md border border-caution-line bg-caution-tint p-3 text-sm text-ink">
          <p className="flex items-center gap-1.5 font-semibold text-caution">
            <Lock aria-hidden="true" className="h-4 w-4" />
            AI is locked for this document
          </p>
          <p className="mt-1">{lockedReason || 'Finish the review before asking AI.'}</p>
        </div>
      ) : (
        <div className="space-y-3 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <label htmlFor="drawer-provider" className="shrink-0 text-[13px] font-medium text-ink">
              Provider
            </label>
            <select
              id="drawer-provider"
              value={selectedOption.backend_name}
              disabled={!allowSelection}
              onChange={(e) => setSelectedBackend(e.target.value)}
              className={cx(inputClass, 'w-full h-8 text-[13px]')}
            >
              {aiOptions.map((opt) => (
                <option key={opt.backend_name || opt.label} value={opt.backend_name} disabled={!opt.enabled}>
                  {opt.label}
                  {!opt.enabled ? ' (not set up)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="drawer-practice-area" className="shrink-0 text-[13px] font-medium text-ink">
              Practice area
            </label>
            <select
              id="drawer-practice-area"
              value={practiceArea}
              onChange={(e) => onPracticeAreaChange?.(e.target.value as PracticeArea)}
              className={cx(inputClass, 'w-full h-8 text-[13px]')}
            >
              {PRACTICE_AREAS.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.label}
                  {area.id === detectedPracticeArea && area.id !== 'general' ? ' (detected)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div role="radiogroup" aria-label="Task type" className="flex flex-wrap gap-1">
            {(['All', ...PROMPT_CATEGORIES] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                role="radio"
                aria-checked={selectedCategory === cat}
                onClick={() => setSelectedCategory(cat)}
                className={cx(
                  'rounded-full border px-2 py-0.5 text-xs font-medium transition-colors',
                  selectedCategory === cat ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-muted hover:bg-vellum hover:text-ink'
                )}
              >
                {cat === 'Document Understanding' ? 'Understanding' : cat === 'Drafting Assistance' ? 'Drafting' : cat}
              </button>
            ))}
          </div>
          <ul className="grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto" aria-label="Task presets">
            {presets.map((sp) => {
              const isPreviewed = customInput === sp.prompt;
              return (
                <li key={sp.id}>
                  <button
                    type="button"
                    onClick={() => handlePreviewPreset(sp)}
                    disabled={!canSend}
                    aria-pressed={isPreviewed}
                    title={sp.description}
                    className={cx(
                      'h-full w-full rounded-md border px-2 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                      isPreviewed ? 'border-brand bg-brand-tint ring-1 ring-brand' : 'border-line hover:border-line-strong hover:bg-vellum'
                    )}
                  >
                    <span className="flex items-center gap-1 truncate text-[13px] font-medium text-ink">
                      <Sparkles aria-hidden="true" className="h-3 w-3 shrink-0 text-brand" />
                      <span className="truncate">{sp.title}</span>
                    </span>
                    <span className="block truncate text-[11px] text-muted">
                      {sp.source === 'contextual' ? `Suggested · ${sp.badge}` : sp.badge}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
        {messages.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">
            Answers arrive with placeholders and are shown here with names restored in your browser.
          </p>
        ) : (
          messages.map((m) => {
            const isError = m.sender === 'assistant' && m.text.startsWith('Error:');
            const shown = m.sender === 'assistant' && !isError ? restoreProtectedText(m.text, entities).restoredText : m.text;
            return (
              <div
                key={m.id}
                className={cx(
                  'rounded-md border p-3 text-sm',
                  m.sender === 'user'
                    ? 'ml-8 border-line bg-vellum'
                    : isError
                      ? 'border-danger-line bg-danger-tint text-danger'
                      : 'border-line bg-surface shadow-raise'
                )}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-muted">
                    {isError ? 'Not sent' : m.promptTitle || (m.sender === 'user' ? 'You asked' : 'Answer')}
                  </p>
                  {m.sender === 'assistant' && !isError && (
                    <div className="-my-1 flex items-center">
                      <IconButton label="Copy answer" className="h-7 w-7" onClick={() => handleCopy(m.text, m.id)}>
                        {copiedId === m.id ? <Check className="h-3.5 w-3.5 text-seal" /> : <Copy className="h-3.5 w-3.5" />}
                      </IconButton>
                      <IconButton
                        label="Download as Markdown"
                        className="h-7 w-7"
                        onClick={() => downloadTextFile(m.text, `${m.promptTitle || 'analysis'}.md`)}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </IconButton>
                      <IconButton
                        label="Save to case notes"
                        className="h-7 w-7"
                        onClick={() => onAddToNotes(m.promptTitle || 'AI insight', m.text, 'AI Insight')}
                      >
                        <NotebookPen className="h-3.5 w-3.5" />
                      </IconButton>
                    </div>
                  )}
                </div>
                <p className="whitespace-pre-wrap leading-relaxed text-ink">{shown}</p>
              </div>
            );
          })
        )}

        {isLoading && (
          <p className="flex items-center gap-2 rounded-md border border-brand/30 bg-brand-tint px-3 py-2 text-sm text-brand">
            <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            Sending masked text through the outbound guard…
          </p>
        )}
      </div>

      <form onSubmit={handleCustomSubmit} className="border-t border-line p-3">
        <label htmlFor="drawer-question" className="sr-only">
          Ask about this document
        </label>
        <div className="flex items-end gap-2">
          <textarea
            id="drawer-question"
            ref={inputRef}
            rows={3}
            value={customInput}
            onChange={(e) => {
              setCustomInput(e.target.value);
              if (selectedPresetTitle) setSelectedPresetTitle(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
              }
            }}
            disabled={!canSend}
            placeholder={aiLocked ? 'AI is locked' : 'Pick a task to edit its prompt, or ask your own question'}
            className={cx(inputClass, 'w-full resize-none py-2 text-[13px] leading-relaxed')}
          />
          <IconButton
            label="Send"
            type="submit"
            disabled={!customInput.trim() || !canSend}
            className="h-10 w-10 bg-brand text-white hover:bg-brand-hover hover:text-white disabled:bg-line disabled:text-muted"
          >
            <Send className="h-4 w-4" />
          </IconButton>
        </div>
      </form>
    </aside>
  );
};
