'use client';

import React from 'react';
import {
  Bot,
  Database,
  FileCheck2,
  FileSearch,
  Lock,
  NotebookPen,
  PanelLeftClose,
  Plus,
  Scale,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { LegalNote } from '../lib/types';
import { cx, GateState, IconButton, View } from './ui';

interface SidebarProps {
  activeView: View;
  /** When true the AI view cannot be opened (fail-safe gate not yet passed). */
  aiLocked?: boolean;
  onSelectView: (view: View) => void;
  hasDocument: boolean;
  documentName?: string;
  notes: LegalNote[];
  onSelectNote: (noteId: string) => void;
  onNewNote: () => void;
  isOpen: boolean;
  /** Open state of the overlay sidebar below the lg breakpoint. */
  isMobileOpen?: boolean;
  onToggleOpen: () => void;
  entitiesCount: number;
  gateState?: GateState;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  aiLocked = false,
  hasDocument,
  documentName,
  notes,
  onSelectNote,
  onNewNote,
  isOpen,
  isMobileOpen = false,
  onToggleOpen,
  entitiesCount,
  gateState = 'blocked',
}) => {
  return (
    <>
      {/* Scrim for the off-canvas sidebar on small screens */}
      {isMobileOpen && (
        <div aria-hidden="true" onClick={onToggleOpen} className="fixed inset-0 z-30 bg-ink/40 lg:hidden" />
      )}

      <aside
        id="app-sidebar"
        aria-label="Workspace"
        className={cx(
          'fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-line bg-surface transition-transform duration-200 lg:static lg:z-auto lg:w-60 lg:translate-x-0',
          isMobileOpen ? 'translate-x-0' : '-translate-x-full',
          !isOpen && 'lg:hidden'
        )}
      >
        {/* Brand */}
        <div className="flex h-14 items-center justify-between gap-2 border-b border-line px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-brand text-white">
              <Scale aria-hidden="true" className="h-4 w-4" />
            </span>
            <p className="truncate text-sm font-semibold text-ink">Project Legal</p>
          </div>
          <IconButton label="Hide sidebar" onClick={onToggleOpen} aria-controls="app-sidebar">
            <PanelLeftClose className="h-4 w-4" />
          </IconButton>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {/* Workflow */}
          <nav aria-labelledby="sb-workflow">
            <h2 id="sb-workflow" className="px-2 pb-1.5 text-xs font-medium text-muted">
              Workflow
            </h2>
            <ul className="space-y-0.5">
              <NavItem icon={<Upload />} label="Upload" active={activeView === 'intake'} onClick={() => onSelectView('intake')} />
              <NavItem
                icon={<FileSearch />}
                label="Review detections"
                active={activeView === 'review'}
                onClick={() => onSelectView('review')}
                disabled={!hasDocument}
              />
              <NavItem
                icon={<FileCheck2 />}
                label="Protected copy"
                active={activeView === 'redacted_only'}
                onClick={() => onSelectView('redacted_only')}
                disabled={!hasDocument}
              />
              <NavItem
                icon={aiLocked ? <Lock /> : <Bot />}
                label="Ask AI"
                active={activeView === 'ai'}
                onClick={() => onSelectView('ai')}
                disabled={!hasDocument || aiLocked}
                hint={hasDocument && aiLocked ? 'Locked until review is complete' : undefined}
              />
            </ul>
          </nav>

          {/* Records */}
          <nav aria-labelledby="sb-records">
            <h2 id="sb-records" className="px-2 pb-1.5 text-xs font-medium text-muted">
              Records
            </h2>
            <ul className="space-y-0.5">
              <NavItem
                icon={<Database />}
                label="Detected items"
                active={activeView === 'database'}
                onClick={() => onSelectView('database')}
                disabled={!hasDocument}
                count={hasDocument ? entitiesCount : undefined}
              />
              <NavItem
                icon={<NotebookPen />}
                label="Case notes"
                active={activeView === 'notes'}
                onClick={() => onSelectView('notes')}
                count={notes.length}
              />
            </ul>

            {notes.length > 0 && activeView !== 'notes' && (
              <ul aria-label="Notes" className="mt-1 ml-[22px] space-y-0.5 border-l border-line pl-2">
                {notes.slice(0, 6).map((note) => (
                  <li key={note.id}>
                    <button
                      type="button"
                      onClick={() => onSelectNote(note.id)}
                      className="block w-full truncate rounded-md px-2 py-1 text-left text-[13px] text-muted hover:bg-vellum hover:text-ink cursor-pointer"
                    >
                      {note.title || 'Untitled note'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              onClick={onNewNote}
              className="mt-1 ml-[22px] flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-muted hover:bg-vellum hover:text-ink cursor-pointer"
            >
              <Plus aria-hidden="true" className="h-3.5 w-3.5" />
              New note
            </button>
          </nav>

          {/* Gate status only when attention is needed */}
          {hasDocument && gateState !== 'clear' && (
            <div className="rounded-md border border-caution-line bg-caution-tint px-3 py-2 text-xs text-ink">
              <p className="font-medium text-caution">
                {gateState === 'review' ? 'Review required before AI' : 'Document blocked from AI'}
              </p>
              {documentName && (
                <p className="mt-0.5 truncate text-muted" title={documentName}>
                  {documentName}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Quiet assurance line */}
        <div className="border-t border-line px-4 py-3 text-xs text-muted">
          <p className="flex items-center gap-1.5">
            <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-seal" />
            <span>Every AI request is checked before sending</span>
          </p>
        </div>
      </aside>
    </>
  );
};

function NavItem({
  icon,
  label,
  active,
  onClick,
  disabled = false,
  count,
  hint,
}: {
  icon: React.ReactElement<{ className?: string }>;
  label: string;
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
  count?: number;
  hint?: string;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-current={active ? 'page' : undefined}
        title={hint}
        className={cx(
          'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm font-medium transition-colors',
          active
            ? 'bg-brand-tint text-brand'
            : disabled
              ? 'cursor-not-allowed text-faint'
              : 'text-ink hover:bg-vellum cursor-pointer'
        )}
      >
        {React.cloneElement(icon, { className: 'h-4 w-4 shrink-0', 'aria-hidden': true } as React.Attributes & { className: string })}
        <span className="flex-1 truncate">{label}</span>
        {count !== undefined && <span className="text-xs font-normal tabular-nums text-muted">{count}</span>}
      </button>
      {hint && <span className="sr-only">{hint}</span>}
    </li>
  );
}
