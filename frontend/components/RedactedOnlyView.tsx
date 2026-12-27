'use client';

import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Columns2, Copy, FileText, Lock } from 'lucide-react';
import { Block, DetectedEntity, LegalNote } from '../lib/types';
import { compileProtectedDocument, generateProtectedBlockText } from '../lib/restore';
import { FormattedPreview } from './FormattedPreview';
import { Button, cx, ProtectedText, Segmented } from './ui';

interface RedactedOnlyViewProps {
  docId?: string;
  blocks: Block[];
  entities: DetectedEntity[];
  notes?: LegalNote[];
  includeHidden?: boolean;
  documentName?: string;
  onProceedToAI?: () => void;
  onBackToReview?: () => void;
  aiLocked?: boolean;
  gateReason?: string | null;
}

export const RedactedOnlyView: React.FC<RedactedOnlyViewProps> = ({
  docId,
  blocks,
  entities,
  documentName = 'document',
  onProceedToAI,
  onBackToReview,
  aiLocked = false,
  gateReason = null,
}) => {
  const hasFormattedPreview = Boolean(docId && /\.(pdf|docx|xlsx)$/i.test(documentName));
  const [copied, setCopied] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'formatted' | 'clean' | 'comparison'>(hasFormattedPreview ? 'formatted' : 'clean');

  const redactedText = compileProtectedDocument(blocks, entities, false);
  const visibleBlocks = blocks.filter((b) => b.visibility === 'visible');

  const handleCopy = () => {
    navigator.clipboard.writeText(redactedText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const renderOriginalBlockText = (block: Block) => {
    const blockEntities = entities
      .filter((e) => e.block_id === block.id && e.is_active)
      .sort((a, b) => a.start - b.start);
    if (blockEntities.length === 0) return <span>{block.text}</span>;

    const elements: React.ReactNode[] = [];
    let lastIdx = 0;
    blockEntities.forEach((ent, i) => {
      if (ent.start > lastIdx) elements.push(<span key={`txt_${i}`}>{block.text.substring(lastIdx, ent.start)}</span>);
      elements.push(
        <mark key={`ent_${ent.id}`} className="rounded-[3px] bg-exposed-tint px-0.5 text-ink shadow-[inset_0_-2px_0_var(--color-exposed-line)]">
          {ent.text}
        </mark>
      );
      lastIdx = ent.end;
    });
    if (lastIdx < block.text.length) elements.push(<span key="txt_end">{block.text.substring(lastIdx)}</span>);
    return elements;
  };

  return (
    <div className="space-y-4">
      {aiLocked && (
        <p role="alert" id="protected-ai-locked" className="flex items-center gap-2 rounded-md border border-caution-line bg-caution-tint px-3.5 py-2.5 text-sm text-caution">
          <Lock aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{gateReason || 'Resolve the intake notices before using AI.'}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<'formatted' | 'clean' | 'comparison'>
            label="View"
            value={viewMode}
            onChange={setViewMode}
            options={[
              ...(hasFormattedPreview ? [{ value: 'formatted' as const, label: 'Formatted', icon: <FileText className="h-3.5 w-3.5" /> }] : []),
              { value: 'clean' as const, label: hasFormattedPreview ? 'Text' : 'Protected copy', icon: <FileText className="h-3.5 w-3.5" /> },
              { value: 'comparison' as const, label: 'Compare', icon: <Columns2 className="h-3.5 w-3.5" /> },
            ]}
          />
          <Button
            size="sm"
            variant="ghost"
            icon={copied ? <Check className="h-4 w-4 text-seal" /> : <Copy className="h-4 w-4" />}
            onClick={handleCopy}
          >
            <span aria-live="polite">{copied ? 'Copied' : 'Copy text'}</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onBackToReview && (
            <Button size="sm" variant="ghost" icon={<ArrowLeft className="h-4 w-4" />} onClick={onBackToReview}>
              Back to review
            </Button>
          )}
          {onProceedToAI && (
            <Button
              size="sm"
              variant="primary"
              onClick={onProceedToAI}
              disabled={aiLocked}
              icon={aiLocked ? <Lock className="h-4 w-4" /> : undefined}
              aria-describedby={aiLocked ? 'protected-ai-locked' : undefined}
              className="h-9 px-3.5"
            >
              Continue to Ask AI
              {!aiLocked && <ArrowRight aria-hidden="true" className="h-4 w-4" />}
            </Button>
          )}
        </div>
      </div>

      {viewMode === 'formatted' && hasFormattedPreview ? (
        <FormattedPreview docId={docId} documentName={documentName} blocks={blocks} entities={entities} />
      ) : viewMode === 'clean' ? (
        <article
          aria-label="Protected copy"
          className="mx-auto max-w-[74ch] rounded-lg border border-line bg-surface px-5 py-7 shadow-raise sm:px-10 sm:py-10"
        >
          <div className="space-y-4">
            {visibleBlocks.map((block) => (
              <p key={block.id} className="whitespace-pre-wrap font-serif text-[16px] leading-[1.75] text-ink">
                <ProtectedText text={generateProtectedBlockText(block, entities)} />
              </p>
            ))}
          </div>
        </article>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ComparePane title="Original" note="Local only" tone="exposed">
            {visibleBlocks.map((block) => (
              <p key={block.id} className="whitespace-pre-wrap">
                {renderOriginalBlockText(block)}
              </p>
            ))}
          </ComparePane>
          <ComparePane title="Protected copy" note="Sent to AI" tone="seal">
            {visibleBlocks.map((block) => (
              <p key={block.id} className="whitespace-pre-wrap">
                <ProtectedText text={generateProtectedBlockText(block, entities)} />
              </p>
            ))}
          </ComparePane>
        </div>
      )}
    </div>
  );
};

function ComparePane({
  title,
  note,
  tone,
  children,
}: {
  title: string;
  note: string;
  tone: 'exposed' | 'seal';
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-raise lg:h-[calc(100dvh-230px)] lg:min-h-[460px]">
      <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        <span className={cx('text-xs font-medium', tone === 'seal' ? 'text-seal-strong' : 'text-exposed')}>{note}</span>
      </header>
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 font-serif text-[15.5px] leading-[1.7] text-ink">{children}</div>
    </section>
  );
}
