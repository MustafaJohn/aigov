'use client';

import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Columns2, Copy, Download, FileText, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { Block, DetectedEntity, LegalNote } from '../lib/types';
import { compileProtectedDocument, downloadProcessedDocument, generateProtectedBlockText } from '../lib/restore';
import { Button, cx, ProtectedText, Segmented } from './ui';

interface RedactedOnlyViewProps {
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
  blocks,
  entities,
  notes = [],
  includeHidden = false,
  documentName = 'document',
  onProceedToAI,
  onBackToReview,
  aiLocked = false,
  gateReason = null,
}) => {
  const [copied, setCopied] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'clean' | 'comparison'>('clean');
  const [exportingFormat, setExportingFormat] = useState<'docx' | 'pdf' | 'txt' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const redactedText = compileProtectedDocument(blocks, entities, false);
  const activeCount = entities.filter((e) => e.is_active).length;
  const unmaskedCount = entities.length - activeCount;
  const visibleBlocks = blocks.filter((b) => b.visibility === 'visible');

  const handleCopy = () => {
    navigator.clipboard.writeText(redactedText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Placeholders stay in; saved case notes are added as annotations. Built by the gateway server.
  const handleDownload = async (format: 'docx' | 'pdf' | 'txt') => {
    setExportError(null);
    setExportingFormat(format);
    try {
      await downloadProcessedDocument({
        filename: documentName,
        format,
        redactionMode: 'restorable',
        includeHidden,
        includeAnnotations: true,
        blocks,
        entities,
        notes,
      });
    } catch (err: unknown) {
      setExportError((err instanceof Error && err.message) || 'The file could not be generated.');
    } finally {
      setExportingFormat(null);
    }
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

  const ProceedButton = onProceedToAI ? (
    <Button
      variant="primary"
      onClick={onProceedToAI}
      disabled={aiLocked}
      icon={aiLocked ? <Lock className="h-4 w-4" /> : undefined}
      aria-describedby={aiLocked ? 'protected-ai-locked' : undefined}
    >
      Continue to Ask AI
      {!aiLocked && <ArrowRight aria-hidden="true" className="h-4 w-4" />}
    </Button>
  ) : null;

  return (
    <div className="space-y-4">
      {/* Assurance summary: the one thing to read before anything leaves the firm */}
      <section
        aria-labelledby="assurance-heading"
        className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-seal-line bg-seal-tint px-4 py-3"
      >
        <div className="flex gap-3">
          <ShieldCheck aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-seal" />
          <div>
            <h2 id="assurance-heading" className="text-[15px] font-semibold text-seal-strong">
              This is exactly what an AI model would receive
            </h2>
            <p className="text-sm text-ink">
              {activeCount} item{activeCount === 1 ? '' : 's'} masked
              {unmaskedCount > 0 ? (
                <>
                  , <strong className="font-semibold text-caution">{unmaskedCount} left as written</strong> by your choice
                </>
              ) : (
                ''
              )}
              . The outbound guard checks it again when you send.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onBackToReview && (
            <Button size="sm" variant="ghost" icon={<ArrowLeft className="h-4 w-4" />} onClick={onBackToReview}>
              Back to review
            </Button>
          )}
          {ProceedButton}
        </div>
        {aiLocked && (
          <p id="protected-ai-locked" className="w-full text-sm text-caution">
            <Lock aria-hidden="true" className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />
            {gateReason || 'Resolve the intake notices before using AI.'}
          </p>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="View"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'clean', label: 'Protected copy', icon: <FileText className="h-3.5 w-3.5" /> },
            { value: 'comparison', label: 'Compare with original', icon: <Columns2 className="h-3.5 w-3.5" /> },
          ]}
        />
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            icon={copied ? <Check className="h-4 w-4 text-seal" /> : <Copy className="h-4 w-4" />}
            onClick={handleCopy}
          >
            <span aria-live="polite">{copied ? 'Copied' : 'Copy text'}</span>
          </Button>
          <div role="group" aria-label="Download protected copy" className="flex items-center gap-0.5">
            {(['docx', 'pdf', 'txt'] as const).map((fmt) => (
              <Button
                key={fmt}
                size="sm"
                variant="ghost"
                disabled={exportingFormat !== null}
                aria-busy={exportingFormat === fmt}
                title={`Download the protected copy with case notes as .${fmt}`}
                icon={
                  exportingFormat === fmt ? (
                    <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )
                }
                onClick={() => handleDownload(fmt)}
              >
                .{fmt}
              </Button>
            ))}
          </div>
        </div>
      </div>
      {exportError && (
        <p role="alert" className="-mt-2 text-sm text-danger">
          {exportError}
        </p>
      )}

      {viewMode === 'clean' ? (
        <div className="rounded-lg border border-line bg-vellum px-3 py-6 sm:px-8 sm:py-10">
          <article
            aria-label="Protected copy"
            className="mx-auto max-w-[68ch] rounded-md border border-line bg-surface px-5 py-8 shadow-raise sm:px-12 sm:py-12"
          >
            <p className="mb-6 flex flex-wrap justify-between gap-2 border-b border-line pb-3 text-xs text-muted">
              <span className="font-medium text-ink">Protected copy of {documentName}</span>
              <span className="tabular-nums">
                {redactedText.length.toLocaleString('en-GB')} characters · {visibleBlocks.length} sections
              </span>
            </p>
            <div className="space-y-4">
              {visibleBlocks.map((block) => (
                <p key={block.id} className="whitespace-pre-wrap font-serif text-[16.5px] leading-[1.75] text-ink">
                  <ProtectedText text={generateProtectedBlockText(block, entities)} />
                </p>
              ))}
            </div>
          </article>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ComparePane title="Original" note="Stays inside the firm" tone="exposed">
            {visibleBlocks.map((block) => (
              <p key={block.id} className="whitespace-pre-wrap">
                {renderOriginalBlockText(block)}
              </p>
            ))}
          </ComparePane>
          <ComparePane title="Protected copy" note="What AI receives" tone="seal">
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
    <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-raise lg:h-[calc(100dvh-330px)] lg:min-h-[480px]">
      <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        <span className={cx('text-xs font-medium', tone === 'seal' ? 'text-seal-strong' : 'text-exposed')}>{note}</span>
      </header>
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 font-serif text-[15.5px] leading-[1.7] text-ink">{children}</div>
    </section>
  );
}
