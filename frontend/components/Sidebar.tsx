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
import { cx, IconButton, View } from './ui';
import type { GateState } from './CustodyRail';

interface SidebarProps {
  activeView: View;
  /** When true the AI view cannot be opened (fail-safe gate not yet passed). */
  aiLocked?: boolean;
  onSelectView: (view: View) => void;
  hasDocument: boolean;
  documentName?: string;
  notes: LegalNote[];
  activeNoteId?: string | null;
  onSelectNote: (noteId: string) => void;
  onNewNote: () => void;
  onNewIntake: () => void;
  isOpen: boolean;
  /** Open state of the overlay sidebar below the lg breakpoint. */
  isMobileOpen?: boolean;
  onToggleOpen: () => void;
  entitiesCount: number;
  activeEntitiesCount: number;
  provider: string;
  gateState?: GateState;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  aiLocked = false,
  hasDocument,
  documentName,
  notes,
  activeNoteId,
  onSelectNote,
  onNewNote,
  onNewIntake,
  isOpen,
  isMobileOpen = false,
  onToggleOpen,
  entitiesCount,
  activeEntitiesCount,
  provider,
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
          'fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-line bg-surface transition-transform duration-200 lg:static lg:z-auto lg:w-64 lg:translate-x-0',
          isMobileOpen ? 'translate-x-0' : '-translate-x-full',
          !isOpen && 'lg:hidden'
        )}
      >
        {/* Brand */}
        <div className="flex h-14 items-center justify-between gap-2 border-b border-line px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand text-white">
              <Scale aria-hidden="true" className="h-4 w-4" />
            </span>
            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-semibold text-ink">Project Legal</p>
              <p className="truncate text-xs text-muted">Private AI gateway</p>
            </div>
          </div>
          <IconButton label="Hide sidebar" onClick={onToggleOpen} aria-controls="app-sidebar">
            <PanelLeftClose className="h-4 w-4" />
          </IconButton>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
          {/* Current document */}
          {hasDocument ? (
            <section aria-labelledby="sb-doc" className="rounded-lg border border-line bg-vellum p-3">
              <h2 id="sb-doc" className="text-xs font-medium text-muted">
                Open document
              </h2>
              <p className="mt-1 truncate font-serif text-[15px] font-semibold text-ink" title={documentName}>
                {documentName || 'Document'}
              </p>
              <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <dt className="text-muted">Masked</dt>
                  <dd className="font-semibold tabular-nums text-ink">
                    {activeEntitiesCount} of {entitiesCount}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">AI access</dt>
                  <dd
                    className={cx(
                      'font-semibold',
                      gateState === 'clear' ? 'text-seal-strong' : gateState === 'review' ? 'text-caution' : 'text-danger'
                    )}
                  >
                    {gateState === 'clear' ? 'Allowed' : gateState === 'review' ? 'Review first' : 'Blocked'}
                  </dd>
                </div>
              </dl>
            </section>
          ) : (
            <button
              type="button"
              onClick={onNewIntake}
              className="flex w-full items-center gap-2 rounded-md bg-brand px-3 py-2.5 text-sm font-medium text-white hover:bg-brand-hover cursor-pointer"
            >
              <Upload aria-hidden="true" className="h-4 w-4" />
              Upload a document
            </button>
          )}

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
                count={hasDocument ? activeEntitiesCount : undefined}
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

            {notes.length > 0 && (
              <ul aria-label="Notes" className="mt-1 ml-[22px] space-y-0.5 border-l border-line pl-2">
                {notes.slice(0, 8).map((note) => (
                  <li key={note.id}>
                    <button
                      type="button"
                      onClick={() => onSelectNote(note.id)}
                      aria-current={activeView === 'notes' && activeNoteId === note.id ? 'page' : undefined}
                      className={cx(
                        'block w-full truncate rounded-md px-2 py-1 text-left text-[13px] cursor-pointer',
                        activeView === 'notes' && activeNoteId === note.id
                          ? 'bg-brand-tint font-medium text-brand'
                          : 'text-muted hover:bg-vellum hover:text-ink'
                      )}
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
        </div>

        {/* Guard + provider status */}
        <div className="border-t border-line px-4 py-3 text-xs">
          <p className="flex items-center gap-1.5 font-medium text-seal-strong">
            <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
            Outbound guard checks every AI request
          </p>
          <p className="mt-1 truncate text-muted">
            Last AI route: <span className="font-medium capitalize text-ink">{provider}</span>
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
          'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm',
          active
            ? 'bg-brand-tint font-semibold text-brand'
            : disabled
              ? 'cursor-not-allowed text-faint'
              : 'text-ink hover:bg-vellum cursor-pointer'
        )}
      >
        {React.cloneElement(icon, { className: 'h-4 w-4 shrink-0', 'aria-hidden': true } as React.Attributes & { className: string })}
        <span className="flex-1 truncate">{label}</span>
        {count !== undefined && <span className="text-xs tabular-nums text-muted">{count}</span>}
      </button>
      {hint && <span className="sr-only">{hint}</span>}
    </li>
  );
}
