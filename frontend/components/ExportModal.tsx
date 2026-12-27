'use client';

import React, { useState } from 'react';
import { Database, Download, FileCheck2, Loader2, NotebookPen, Package } from 'lucide-react';
import { Block, DetectedEntity, LegalNote } from '../lib/types';
import {
  buildEntitiesCSV,
  buildNotesMarkdown,
  compileProtectedDocument,
  downloadProcessedDocument,
  downloadTextFile,
} from '../lib/restore';
import { Button, Dialog, Segmented } from './ui';

type ExportFormat = 'docx' | 'pdf' | 'txt';
type RedactionMode = 'restorable' | 'permanent';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  docId?: string;
  documentName?: string;
  blocks: Block[];
  entities: DetectedEntity[];
  notes: LegalNote[];
  /** Include hidden sections (tracked changes, comments) the lawyer chose to review. */
  includeHidden?: boolean;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  docId,
  documentName = 'document',
  blocks,
  entities,
  notes,
  includeHidden = false,
}) => {
  const [redactionMode, setRedactionMode] = useState<RedactionMode>('restorable');
  const [includeAnnotations, setIncludeAnnotations] = useState(true);
  const [exportingFormat, setExportingFormat] = useState<ExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const handleDownloadFormatted = async (format: ExportFormat) => {
    setExportError(null);
    setExportingFormat(format);
    try {
      await downloadProcessedDocument({
        docId,
        filename: documentName,
        format,
        redactionMode,
        includeHidden,
        includeAnnotations,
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

  const handleDownloadEntitiesCSV = () => {
    downloadTextFile(buildEntitiesCSV(entities), `entities-${documentName}.csv`);
  };

  const handleDownloadNotes = () => {
    if (notes.length === 0) return;
    downloadTextFile(buildNotesMarkdown(notes), `case-notes-${documentName}.md`);
  };

  const handleDownloadBundle = () => {
    const redactedText = compileProtectedDocument(blocks, entities, false);
    const activeEntities = entities.filter((e) => e.is_active);

    const bundle = `# Project Legal Matter Bundle
Document: ${documentName}
Export Date: ${new Date().toISOString()}

---

## Redacted document
${redactedText}

---

## Masked items (${activeEntities.length})
${activeEntities.map((e) => `- **${e.type}**: "${e.text}" → \`${e.placeholder}\``).join('\n')}

---

## Case notes (${notes.length})
${notes.map((n) => `### ${n.title} (${n.category || 'General'})\n*${n.created_at}*\n${n.content}`).join('\n\n')}
`;

    downloadTextFile(bundle, `legal-bundle-${documentName}.md`);
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title="Export"
      description="Files download to this computer. Nothing is sent to an AI provider."
      size="lg"
    >
      <section aria-labelledby="export-protected" className="mb-4 rounded-lg border border-seal-line bg-seal-tint/40 p-4">
        <div className="flex items-start gap-3">
          <FileCheck2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-seal" />
          <div className="min-w-0 flex-1">
            <h3 id="export-protected" className="text-sm font-semibold text-ink">
              Protected copy
            </h3>
            <p className="text-[13px] text-muted">Masked document ready to share outside the firm.</p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <Segmented<RedactionMode>
            label="Masking style"
            value={redactionMode}
            onChange={setRedactionMode}
            options={[
              { value: 'restorable', label: 'Placeholders' },
              { value: 'permanent', label: 'Blacked out' },
            ]}
          />
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={includeAnnotations}
              onChange={(e) => setIncludeAnnotations(e.target.checked)}
              className="h-4 w-4 rounded border-line-strong accent-[var(--color-brand)]"
            />
            Include notes ({notes.length})
          </label>
        </div>

        {exportError && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {exportError}
          </p>
        )}

        <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="Download protected copy as">
          {(['docx', 'pdf', 'txt'] as const).map((fmt) => (
            <Button
              key={fmt}
              size="sm"
              variant="secondary"
              disabled={exportingFormat !== null}
              aria-busy={exportingFormat === fmt}
              icon={
                exportingFormat === fmt ? (
                  <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Download className="h-4 w-4" />
                )
              }
              onClick={() => handleDownloadFormatted(fmt)}
            >
              {fmt === 'docx' ? 'Word' : fmt === 'pdf' ? 'PDF' : 'Text'}
              <span className="sr-only"> (.{fmt})</span>
            </Button>
          ))}
        </div>
      </section>

      <ul className="divide-y divide-line">
        <ExportRow
          icon={<Database className="h-4 w-4 text-exposed" />}
          title="Detected items (.csv)"
          detail={`${entities.length} items. Includes original personal data.`}
          caution
          action={<Button size="sm" variant="secondary" onClick={handleDownloadEntitiesCSV}>Download CSV</Button>}
        />
        <ExportRow
          icon={<NotebookPen className="h-4 w-4 text-muted" />}
          title="Case notes (.md)"
          detail={`${notes.length} note${notes.length === 1 ? '' : 's'} saved in this browser.`}
          action={
            <Button size="sm" variant="secondary" onClick={handleDownloadNotes} disabled={notes.length === 0}>
              Download notes
            </Button>
          }
        />
        <ExportRow
          icon={<Package className="h-4 w-4 text-brand" />}
          title="Matter bundle (.md)"
          detail="Protected copy, detected items and notes. Includes original personal data."
          caution
          action={<Button size="sm" variant="primary" onClick={handleDownloadBundle}>Download bundle</Button>}
        />
      </ul>
    </Dialog>
  );
};

function ExportRow({
  icon,
  title,
  detail,
  caution = false,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  caution?: boolean;
  action: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
      <span aria-hidden="true" className="shrink-0">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className={caution ? 'text-xs text-exposed' : 'text-xs text-muted'}>{detail}</p>
      </div>
      <div className="shrink-0">{action}</div>
    </li>
  );
}
