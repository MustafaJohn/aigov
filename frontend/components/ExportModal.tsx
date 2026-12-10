'use client';

import React from 'react';
import { Database, FileCheck2, NotebookPen, Package } from 'lucide-react';
import { Block, DetectedEntity, LegalNote } from '../lib/types';
import { compileProtectedDocument, downloadTextFile } from '../lib/restore';
import { Badge, Button, Dialog } from './ui';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  documentName?: string;
  blocks: Block[];
  entities: DetectedEntity[];
  notes: LegalNote[];
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  documentName = 'document',
  blocks,
  entities,
  notes,
}) => {
  const handleDownloadRedacted = () => {
    const text = compileProtectedDocument(blocks, entities, false);
    downloadTextFile(text, `redacted-${documentName}.txt`);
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
      description="Files download to this computer. Nothing is uploaded."
      size="lg"
    >
      <ul className="divide-y divide-line">
        <ExportRow
          icon={<FileCheck2 className="h-5 w-5 text-seal" />}
          title="Protected copy (.txt)"
          detail="The document with personal data replaced by placeholders."
          tag={<Badge tone="seal">Safe to share</Badge>}
          action={<Button size="sm" variant="secondary" onClick={handleDownloadRedacted}>Download</Button>}
        />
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
