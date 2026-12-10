'use client';

import React, { useRef, useState } from 'react';
import { ArrowRight, FileText, FileUp, Loader2, Lock, ScanSearch, ShieldCheck, Undo2 } from 'lucide-react';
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
    <div className="mx-auto grid max-w-5xl gap-8 py-4 lg:py-10 xl:grid-cols-[1fr_340px] xl:gap-12">
      <div className="space-y-6">
        <div className="space-y-3">
          <h1 className="font-serif text-3xl font-semibold leading-tight text-balance text-ink sm:text-[2.5rem]">
            Use AI on a client document without the client&rsquo;s details leaving the firm.
          </h1>
          <p className="max-w-[60ch] text-base text-muted">
            Upload a document. We find the personal data, swap it for placeholders like{' '}
            <span className="rounded-sm border border-seal-line bg-seal-tint px-1 font-mono text-[0.85em] text-seal-strong">
              [PERSON 1]
            </span>
            , and only that masked copy is ever sent to an AI model. Names come back in your browser.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3" aria-busy={isLoading}>
          <div
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={handleDrop}
            className={cx(
              'relative rounded-lg border-2 border-dashed bg-surface px-6 py-10 text-center transition-colors',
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
              <div className="flex flex-col items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-seal-tint text-seal">
                  <FileText aria-hidden="true" className="h-6 w-6" />
                </span>
                <div>
                  <p className="font-medium text-ink">{selectedFile.name}</p>
                  <p className="text-sm text-muted">{(selectedFile.size / 1024).toFixed(1)} KB, ready to scan</p>
                </div>
                <label htmlFor="file-upload" className="text-sm font-medium text-brand underline-offset-2 hover:underline cursor-pointer">
                  Choose a different file
                </label>
              </div>
            ) : (
              <label htmlFor="file-upload" className="flex cursor-pointer flex-col items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-tint text-brand">
                  <FileUp aria-hidden="true" className="h-6 w-6" />
                </span>
                <span className="font-medium text-ink">
                  Drop a document here, or <span className="text-brand underline underline-offset-2">browse</span>
                </span>
              </label>
            )}
            <p id="file-upload-hint" className="mt-3 text-sm text-muted">
              Word, Excel, PDF or plain text, up to 25 MB. Scanned pages without text are blocked.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button
              type="submit"
              variant="primary"
              disabled={!selectedFile || isLoading}
              icon={isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : undefined}
              className="sm:min-w-56"
            >
              {isLoading ? 'Scanning for personal data…' : 'Scan document'}
              {!isLoading && <ArrowRight aria-hidden="true" className="h-4 w-4" />}
            </Button>
            <p className="text-sm text-muted">
              No real file to hand?{' '}
              <button
                type="button"
                disabled={isLoading}
                onClick={() => onSyntheticLoad(SYNTHETIC_LEGAL_DOC)}
                className="font-medium text-brand underline underline-offset-2 hover:text-brand-hover disabled:text-faint cursor-pointer"
              >
                Load the synthetic sample memo
              </button>
            </p>
          </div>
        </form>
      </div>

      {/* What happens to the document */}
      <aside aria-labelledby="custody-heading" className="h-fit rounded-lg border border-line bg-surface p-5 shadow-raise">
        <h2 id="custody-heading" className="text-[15px] font-semibold text-ink">
          What happens to your document
        </h2>
        <ol className="mt-4 space-y-4 text-sm">
          <Step icon={<ScanSearch />} title="Scanned by the gateway server">
            Personal data under UK GDPR is detected. The file is not stored after the scan.
          </Step>
          <Step icon={<Lock />} title="You confirm what is masked">
            Review every detection, add anything missed, and check the protected copy.
          </Step>
          <Step icon={<ShieldCheck />} title="Checked again before it leaves" tone="seal">
            The outbound guard re-scans the masked text and blocks the request if anything looks personal.
          </Step>
          <Step icon={<Undo2 />} title="Names restored only in your browser">
            The placeholder key never reaches the server or the AI provider.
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
      <div>
        <p className="font-medium text-ink">{title}</p>
        <p className="text-muted">{children}</p>
      </div>
    </li>
  );
}
