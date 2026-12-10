'use client';

import React, { useState } from 'react';
import { Database, Download, FileCheck2, Loader2, NotebookPen, Package } from 'lucide-react';
import { Block, DetectedEntity, LegalNote } from '../lib/types';
import { compileProtectedDocument, downloadProcessedDocument, downloadTextFile } from '../lib/restore';
import { Badge, Button, Dialog, Segmented } from './ui';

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
    const headers = ['Entity ID', 'Original Text', 'Type', 'Jargon Token', 'Status', 'Origin'];
    const rows = entities.map((e) => [
      e.id,
      `"${e.text.replace(/"/g, '""')}"`,
      e.type,
      e.placeholder,
      e.is_active ? 'Active' : 'Unhighlighted',
      e.is_manual ? 'Manual' : 'Auto',
    ]);
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    downloadTextFile(csvContent, `entities-${documentName}.csv`);
  };

  const handleDownloadNotes = () => {
    if (notes.length === 0) return;
    const compiled = notes
      .map((n) => `# ${n.title} [${n.category || 'General'}]\n*Date: ${n.created_at}*\n\n${n.content}\n\n---\n`)
      .join('\n');
    downloadTextFile(compiled, `case-notes-${documentName}.md`);
  };

  const handleDownloadBundle = () => {
    const redactedText = compileProtectedDocument(blocks, entities, false);
    const activeEntities = entities.filter((e) => e.is_active);

    const bundle = `# PROJECT LEGAL MATTER BUNDLE
Document: ${documentName}
Export Date: ${new Date().toISOString()}
Status: Redacted with Typed Placeholders ([PERSON 1], [ORG 2])

---

## 1. REDACTED DOCUMENT TEXT
${redactedText}

---

## 2. PROTECTED PII ENTITIES (${activeEntities.length} active)
${activeEntities.map((e) => `- **${e.type}**: "${e.text}" replaced with \`${e.placeholder}\``).join('\n')}

---

## 3. CASE NOTES & LAWYER WORKSPACE (${notes.length} notes)
${notes.map((n) => `### ${n.title} (${n.category || 'General'})\n*${n.created_at}*\n${n.content}`).join('\n\n')}
`;

    downloadTextFile(bundle, `legal-bundle-${documentName}.md`);
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title="Export"
      description="Files download to this computer. Word, PDF and text copies are built by the firm's gateway server; nothing is sent to an AI provider."
      size="lg"
    >
      <section aria-labelledby="export-protected" className="mb-4 rounded-lg border border-seal-line bg-seal-tint/50 p-4">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface">
            <FileCheck2 className="h-5 w-5 text-seal" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 id="export-protected" className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
              Protected copy
              <Badge tone="seal">Safe to share</Badge>
            </h3>
            <p className="text-[13px] text-muted">
              The document with every masked item replaced, keeping your saved notes as annotations if you choose.
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <Segmented<RedactionMode>
            label="How masked items appear"
            value={redactionMode}
            onChange={setRedactionMode}
            options={[
              { value: 'restorable', label: 'Placeholders [PERSON 1]' },
              { value: 'permanent', label: 'Blacked out ████' },
            ]}
          />
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={includeAnnotations}
              onChange={(e) => setIncludeAnnotations(e.target.checked)}
              className="h-4 w-4 rounded border-line-strong accent-[var(--color-brand)]"
            />
            Include case notes ({notes.length})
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
          icon={<Database className="h-5 w-5 text-exposed" />}
          title="Detected items (.csv)"
          detail={`All ${entities.length} items with their original text and placeholder.`}
          tag={<Badge tone="exposed">Contains personal data</Badge>}
          action={<Button size="sm" variant="secondary" onClick={handleDownloadEntitiesCSV}>Download</Button>}
        />
        <ExportRow
          icon={<NotebookPen className="h-5 w-5 text-muted" />}
          title="Case notes (.md)"
          detail={`${notes.length} note${notes.length === 1 ? '' : 's'} from this browser.`}
          action={
            <Button size="sm" variant="secondary" onClick={handleDownloadNotes} disabled={notes.length === 0}>
              Download
            </Button>
          }
        />
        <ExportRow
          icon={<Package className="h-5 w-5 text-brand" />}
          title="Matter bundle (.md)"
          detail="Protected copy, the list of masked items with originals, and case notes in one file."
          tag={<Badge tone="exposed">Contains personal data</Badge>}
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
  tag,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  tag?: React.ReactNode;
  action: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
      <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-vellum">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
          {title}
          {tag}
        </p>
        <p className="text-[13px] text-muted">{detail}</p>
      </div>
      <div className="shrink-0">{action}</div>
    </li>
  );
}
