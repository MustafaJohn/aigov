'use client';

import React, { useRef, useState } from 'react';
import { ArrowRight, FileText, FileUp, Loader2, Lock, ScanSearch, ShieldCheck } from 'lucide-react';
import { SYNTHETIC_LEGAL_DOC } from '../lib/syntheticSamples';
import { Button, cx } from './ui';

interface IntakeScreenProps {
  onFileUpload: (file: File) => Promise<void>;
  onSyntheticLoad: (content: string) => Promise<void>;
  isLoading: boolean;
}

const ACCEPT = '.docx,.xlsx,.pdf,.txt';

export const IntakeScreen: React.FC<IntakeScreenProps> = ({ onFileUpload, onSyntheticLoad, isLoading }) => {
  const [dragActive, setDragActive] = useState<boolean>(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') setDragActive(true);
    else if (e.type === 'dragleave') setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) setSelectedFile(e.dataTransfer.files[0]);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) setSelectedFile(e.target.files[0]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    await onFileUpload(selectedFile);
  };

  return (
    <div className="mx-auto grid max-w-5xl gap-8 py-2 lg:py-8 xl:grid-cols-[1fr_320px] xl:gap-12">
      <div className="space-y-5">
        <div className="space-y-2.5">
          <h1 className="font-serif text-[1.75rem] font-semibold leading-tight text-balance text-ink sm:text-[2.25rem]">
            Use AI on client documents privately.
          </h1>
          <p className="max-w-[58ch] text-[15px] leading-relaxed text-muted">
            Personal details are replaced with placeholders such as{' '}
            <span className="rounded-sm border border-seal-line bg-seal-tint px-1 font-mono text-[0.85em] text-seal-strong">
              [PERSON 1]
            </span>{' '}
            before anything is sent to an AI provider. Names are restored in your browser.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3" aria-busy={isLoading}>
          <div
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={handleDrop}
            className={cx(
              'relative rounded-lg border-2 border-dashed bg-surface px-6 py-9 text-center transition-colors',
              dragActive
                ? 'border-brand bg-brand-tint'
                : selectedFile
                  ? 'border-seal-line'
                  : 'border-line-strong hover:border-faint'
            )}
          >
            <input
              ref={inputRef}
              type="file"
              id="file-upload"
              accept={ACCEPT}
              onChange={handleFileChange}
              className="sr-only"
              aria-describedby="file-upload-hint"
            />
            {selectedFile ? (
              <div className="flex flex-col items-center gap-2.5">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-seal-tint text-seal">
                  <FileText aria-hidden="true" className="h-5 w-5" />
                </span>
                <div>
                  <p className="font-medium text-ink">{selectedFile.name}</p>
                  <p className="text-sm tabular-nums text-muted">{(selectedFile.size / 1024).toFixed(1)} KB</p>
                </div>
                <label htmlFor="file-upload" className="text-sm font-medium text-brand underline-offset-2 hover:underline cursor-pointer">
                  Choose another file
                </label>
              </div>
            ) : (
              <label htmlFor="file-upload" className="flex cursor-pointer flex-col items-center gap-2.5">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-tint text-brand">
                  <FileUp aria-hidden="true" className="h-5 w-5" />
                </span>
                <span className="font-medium text-ink">
                  Drop a document here, or <span className="text-brand underline underline-offset-2">browse</span>
                </span>
              </label>
            )}
            <p id="file-upload-hint" className="mt-2.5 text-sm text-muted">
              DOCX, XLSX, PDF or TXT up to 25 MB. Image-only scans are blocked.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button
              type="submit"
              variant="primary"
              disabled={!selectedFile || isLoading}
              icon={isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : undefined}
              className="sm:min-w-48"
            >
              {isLoading ? 'Scanning document…' : 'Scan document'}
              {!isLoading && <ArrowRight aria-hidden="true" className="h-4 w-4" />}
            </Button>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => onSyntheticLoad(SYNTHETIC_LEGAL_DOC)}
              className="text-left text-sm font-medium text-brand underline underline-offset-2 hover:text-brand-hover disabled:text-faint cursor-pointer"
            >
              Try the sample memo
            </button>
          </div>
        </form>
      </div>

      {/* How it works */}
      <aside aria-labelledby="custody-heading" className="h-fit border-t border-line pt-6 xl:border-l xl:border-t-0 xl:pl-8 xl:pt-1">
        <h2 id="custody-heading" className="text-sm font-semibold text-ink">
          How your document is protected
        </h2>
        <ol className="mt-4 space-y-4 text-sm">
          <Step icon={<ScanSearch />} title="Scanned for personal data">
            Identifies names, addresses, references and financial details. Files are not stored after scanning.
          </Step>
          <Step icon={<Lock />} title="Reviewed before sharing">
            Check detections, add anything missed, and inspect the masked copy.
          </Step>
          <Step icon={<ShieldCheck />} title="Checked on every AI request" tone="seal">
            Blocks outbound requests if personal data remains in the masked text.
          </Step>
        </ol>
      </aside>
    </div>
  );
};

function Step({
  icon,
  title,
  children,
  tone = 'brand',
}: {
  icon: React.ReactElement<{ className?: string }>;
  title: string;
  children: React.ReactNode;
  tone?: 'brand' | 'seal';
}) {
  return (
    <li className="flex gap-3">
      <span
        className={cx(
          'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
          tone === 'seal' ? 'bg-seal-tint text-seal' : 'bg-brand-tint text-brand'
        )}
      >
        {React.cloneElement(icon, { className: 'h-4 w-4', 'aria-hidden': true } as React.Attributes & { className: string })}
      </span>
      <div className="space-y-0.5">
        <p className="font-medium text-ink">{title}</p>
        <p className="text-muted leading-snug">{children}</p>
      </div>
    </li>
  );
}
