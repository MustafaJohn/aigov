'use client';

import React from 'react';
import { Check, Lock, ShieldAlert, ShieldCheck, ShieldX } from 'lucide-react';
import { cx, View } from './ui';

export type GateState = 'blocked' | 'review' | 'clear';

interface CustodyRailProps {
  activeView: View;
  onSelectView: (v: View) => void;
  gateState: GateState;
  gateReason: string | null;
  maskedCount: number;
}

const INSIDE: Array<{ view: View; label: string; short: string }> = [
  { view: 'intake', label: 'Upload', short: 'Upload' },
  { view: 'review', label: 'Review', short: 'Review' },
  { view: 'redacted_only', label: 'Protected copy', short: 'Protected' },
];

const ORDER: View[] = ['intake', 'review', 'redacted_only', 'ai'];

/**
 * The document's chain of custody. Steps left of the firm boundary see original text;
 * only masked text crosses the boundary, and only once the outbound guard is clear.
 */
export const CustodyRail: React.FC<CustodyRailProps> = ({
  activeView,
  onSelectView,
  gateState,
  gateReason,
  maskedCount,
}) => {
  const currentIdx = ORDER.indexOf(activeView);
  const aiLocked = gateState !== 'clear';

  const stepState = (view: View) => {
    const idx = ORDER.indexOf(view);
    if (view === activeView) return 'current';
    if (currentIdx > -1 && idx < currentIdx) return 'done';
    return 'todo';
  };

  const GateIcon = gateState === 'blocked' ? ShieldX : gateState === 'review' ? ShieldAlert : ShieldCheck;
  const gateText =
    gateState === 'blocked' ? 'AI blocked' : gateState === 'review' ? 'Review needed' : 'Clear to send';
  const gateTone =
    gateState === 'blocked'
      ? 'text-danger border-danger-line bg-danger-tint'
      : gateState === 'review'
        ? 'text-caution border-caution-line bg-caution-tint'
        : 'text-seal-strong border-seal-line bg-seal-tint';

  return (
    <nav aria-label="Document workflow" className="border-b border-line bg-surface">
      <ol className="mx-auto flex max-w-[1400px] items-stretch gap-0 px-3 sm:px-6">
        {/* Inside the firm */}
        <li className="flex min-w-0 flex-1 items-center">
          <span className="sr-only">Inside the firm:</span>
          <ol className="flex min-w-0 flex-1 items-center">
            {INSIDE.map((step, i) => {
              const s = stepState(step.view);
              return (
                <li key={step.view} className="flex min-w-0 flex-1 items-center">
                  <button
                    type="button"
                    onClick={() => onSelectView(step.view)}
                    aria-current={s === 'current' ? 'step' : undefined}
                    className={cx(
                      'group flex min-w-0 items-center gap-2 rounded-md py-3 pr-2 text-left cursor-pointer',
                      s === 'current' ? 'text-ink' : 'text-muted hover:text-ink'
                    )}
                  >
                    <StepDot n={i + 1} state={s} />
                    <span
                      className={cx(
                        'whitespace-nowrap text-[13px]',
                        s === 'current' ? 'font-semibold' : 'font-medium',
                        s === 'current' ? 'hidden sm:inline' : 'hidden md:inline'
                      )}
                    >
                      <span className="md:hidden">{step.short}</span>
                      <span className="hidden md:inline">{step.label}</span>
                    </span>
                  </button>
                  <span aria-hidden="true" className="mx-1 h-px min-w-3 flex-1 bg-line-strong" />
                </li>
              );
            })}
          </ol>
        </li>

        {/* The firm boundary, with the outbound guard sitting on it */}
        <li className="relative flex shrink-0 items-center px-2 sm:px-3">
          <span aria-hidden="true" className="boundary-line absolute inset-y-1.5 left-1/2 w-0 border-l-2 border-dashed border-brand/60" />
          <span
            className={cx(
              'relative z-10 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold',
              gateTone
            )}
            title={gateReason ?? 'Outbound guard will check the masked text again before it is sent'}
          >
            <GateIcon aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Outbound guard:</span>
            <span>{gateText}</span>
          </span>
        </li>

        {/* Outside the firm: only masked text */}
        <li className="flex min-w-0 flex-1 items-center">
          <span className="sr-only">Leaves the firm, masked text only:</span>
          <span aria-hidden="true" className="mx-1 h-px min-w-3 flex-1 bg-line-strong" />
          <button
            type="button"
            onClick={() => onSelectView('ai')}
            disabled={aiLocked}
            aria-current={activeView === 'ai' ? 'step' : undefined}
            aria-describedby={aiLocked ? 'rail-ai-locked' : undefined}
            className={cx(
              'flex min-w-0 items-center gap-2 rounded-md py-3 pr-2 text-left',
              aiLocked ? 'cursor-not-allowed text-faint' : 'cursor-pointer',
              !aiLocked && (activeView === 'ai' ? 'text-ink' : 'text-muted hover:text-ink')
            )}
          >
            {aiLocked ? (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line-strong bg-vellum">
                <Lock aria-hidden="true" className="h-3 w-3" />
              </span>
            ) : (
              <StepDot n={4} state={activeView === 'ai' ? 'current' : 'todo'} />
            )}
            <span className={cx('whitespace-nowrap text-[13px]', activeView === 'ai' ? 'font-semibold' : 'font-medium')}>
              Ask AI
              <span className="sr-only"> with {maskedCount} items masked</span>
            </span>
          </button>
          {aiLocked && (
            <span id="rail-ai-locked" className="sr-only">
              {gateReason ?? 'Locked until the outbound guard is clear.'}
            </span>
          )}
          <span aria-hidden="true" className="mx-1 hidden h-px min-w-3 flex-1 bg-line-strong sm:block" />
          <span className="hidden items-center gap-2 py-3 text-[13px] text-muted sm:flex">
            <StepDot n={5} state="todo" muted />
            <span className="hidden xl:inline">Restore in your browser</span>
            <span className="xl:hidden">Restore</span>
          </span>
        </li>
      </ol>
    </nav>
  );
};

function StepDot({ n, state, muted = false }: { n: number; state: 'done' | 'current' | 'todo'; muted?: boolean }) {
  if (state === 'done') {
    return (
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-seal text-white">
        <Check aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={3} />
        <span className="sr-only">Step {n}, done:</span>
      </span>
    );
  }
  return (
    <span
      className={cx(
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums',
        state === 'current'
          ? 'border-brand bg-brand text-white'
          : muted
            ? 'border-line bg-surface text-faint'
            : 'border-line-strong bg-surface text-muted'
      )}
    >
      {n}
    </span>
  );
}
