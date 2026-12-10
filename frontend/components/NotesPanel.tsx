'use client';

import React, { useState } from 'react';
import { Check, Copy, Download, FileText, Plus, Trash2 } from 'lucide-react';
import { LegalNote } from '../lib/types';
import { downloadTextFile } from '../lib/restore';
import { Button, cx, Field, IconButton, inputClass } from './ui';

interface NotesPanelProps {
  notes: LegalNote[];
  onAddNote: (note: Omit<LegalNote, 'id' | 'created_at'>) => void;
  onUpdateNote: (id: string, updated: Partial<LegalNote>) => void;
  onDeleteNote: (id: string) => void;
  /** Note to open, e.g. when picked from the sidebar. */
  activeNoteId?: string | null;
  onSelectNote?: (id: string | null) => void;
}

const CATEGORIES: Array<NonNullable<LegalNote['category']>> = ['General', 'Risk', 'Strategy', 'Obligations', 'AI Insight'];

export const NotesPanel: React.FC<NotesPanelProps> = ({
  notes,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  activeNoteId: controlledId,
  onSelectNote,
}) => {
  const [localId, setLocalId] = useState<string | null>(notes.length > 0 ? notes[0].id : null);
  const activeNoteId = controlledId !== undefined ? controlledId : localId;
  const setActiveNoteId = (id: string | null) => {
    if (onSelectNote) onSelectNote(id);
    else setLocalId(id);
  };

  const [newTitle, setNewTitle] = useState<string>('');
  const [newContent, setNewContent] = useState<string>('');
  const [newCategory, setNewCategory] = useState<LegalNote['category']>('General');
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const activeNote = notes.find((n) => n.id === activeNoteId);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    onAddNote({ title: newTitle.trim(), content: newContent.trim(), category: newCategory });
    setNewTitle('');
    setNewContent('');
    setIsCreating(false);
  };

  const handleDownloadAllNotes = () => {
    if (notes.length === 0) return;
    const compiled = notes
      .map((n) => `# ${n.title} [${n.category || 'General'}]\n*Created: ${n.created_at}*\n\n${n.content}\n\n---\n`)
      .join('\n');
    downloadTextFile(compiled, `matter-case-notes-${Date.now()}.md`);
  };

  const handleCopyNote = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const deleteNote = (id: string) => {
    onDeleteNote(id);
    if (activeNoteId === id) {
      const remaining = notes.filter((item) => item.id !== id);
      setActiveNoteId(remaining.length > 0 ? remaining[0].id : null);
    }
  };

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-raise md:h-[calc(100dvh-210px)] md:min-h-[560px] md:flex-row">
      {/* List */}
      <div className="flex shrink-0 flex-col border-b border-line bg-vellum md:w-72 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <h2 className="text-[15px] font-semibold text-ink">
            Notes <span className="font-normal text-muted">({notes.length})</span>
          </h2>
          <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setIsCreating(true)}>
            New
          </Button>
        </div>
        <ul className="max-h-64 flex-1 space-y-0.5 overflow-y-auto p-2 md:max-h-none" aria-label="Notes">
          {notes.length === 0 ? (
            <li className="px-3 py-10 text-center text-sm text-muted">
              <FileText aria-hidden="true" className="mx-auto mb-2 h-6 w-6 text-faint" />
              No notes yet.
            </li>
          ) : (
            notes.map((n) => {
              const current = activeNoteId === n.id && !isCreating;
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNoteId(n.id);
                      setIsCreating(false);
                    }}
                    aria-current={current ? 'true' : undefined}
                    className={cx(
                      'block w-full rounded-md px-3 py-2 text-left cursor-pointer',
                      current ? 'bg-surface shadow-raise' : 'hover:bg-surface/70'
                    )}
                  >
                    <span className="block truncate text-sm font-medium text-ink">{n.title || 'Untitled note'}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                      <span>{n.category || 'General'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{n.created_at}</span>
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
        {notes.length > 0 && (
          <div className="border-t border-line p-2">
            <Button size="sm" variant="ghost" icon={<Download className="h-4 w-4" />} onClick={handleDownloadAllNotes} className="w-full">
              Download all (.md)
            </Button>
          </div>
        )}
      </div>

      {/* Editor */}
      <div className="flex min-h-[420px] flex-1 flex-col overflow-y-auto">
        {isCreating ? (
          <form onSubmit={handleCreateSubmit} className="mx-auto flex w-full max-w-[72ch] flex-1 flex-col gap-4 p-5 sm:p-8">
            <h2 className="font-serif text-xl font-semibold text-ink">New note</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_200px]">
              <Field label="Title" htmlFor="note-title">
                <input
                  id="note-title"
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Escrow undertakings"
                  className={cx(inputClass, 'w-full h-10')}
                />
              </Field>
              <Field label="Category" htmlFor="note-category">
                <select
                  id="note-category"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as LegalNote['category'])}
                  className={cx(inputClass, 'w-full h-10')}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="flex flex-1 flex-col space-y-1.5">
              <label htmlFor="note-body" className="block text-[13px] font-medium text-ink">
                Note
              </label>
              <textarea
                id="note-body"
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="Observations, citations, or analysis pasted from the AI workspace"
                className={cx(inputClass, 'w-full min-h-[240px] flex-1 resize-none py-3 leading-relaxed')}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setIsCreating(false)}>
                Cancel
              </Button>
              <Button size="sm" type="submit" variant="primary">
                Save note
              </Button>
            </div>
          </form>
        ) : activeNote ? (
          <article className="mx-auto flex w-full max-w-[72ch] flex-1 flex-col gap-3 p-5 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <label htmlFor="active-note-category" className="sr-only">
                  Category
                </label>
                <select
                  id="active-note-category"
                  value={activeNote.category || 'General'}
                  onChange={(e) => onUpdateNote(activeNote.id, { category: e.target.value as LegalNote['category'] })}
                  className="rounded-sm border border-line bg-surface px-1.5 py-0.5 text-xs font-medium text-ink cursor-pointer"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <span>Created {activeNote.created_at}</span>
                <span className="flex items-center gap-1 text-seal-strong">
                  <Check aria-hidden="true" className="h-3 w-3" /> Saved in this browser
                </span>
              </div>
              <div className="flex items-center">
                <IconButton label="Copy note" onClick={() => handleCopyNote(activeNote.content)}>
                  {copied ? <Check className="h-4 w-4 text-seal" /> : <Copy className="h-4 w-4" />}
                </IconButton>
                <IconButton
                  label="Download note as Markdown"
                  onClick={() => downloadTextFile(activeNote.content, `${activeNote.title.toLowerCase().replace(/\s+/g, '-')}.md`)}
                >
                  <Download className="h-4 w-4" />
                </IconButton>
                <IconButton label="Delete note" onClick={() => deleteNote(activeNote.id)} className="hover:bg-danger-tint hover:text-danger">
                  <Trash2 className="h-4 w-4" />
                </IconButton>
              </div>
            </div>
            <label htmlFor="active-note-title" className="sr-only">
              Title
            </label>
            <input
              id="active-note-title"
              type="text"
              value={activeNote.title}
              onChange={(e) => onUpdateNote(activeNote.id, { title: e.target.value })}
              placeholder="Untitled note"
              className="w-full rounded-sm border-0 bg-transparent p-0 font-serif text-2xl font-semibold text-ink placeholder:text-faint"
            />
            <label htmlFor="active-note-body" className="sr-only">
              Note
            </label>
            <textarea
              id="active-note-body"
              value={activeNote.content}
              onChange={(e) => onUpdateNote(activeNote.id, { content: e.target.value })}
              placeholder="Write your observations, analysis and notes"
              className="min-h-[360px] w-full flex-1 resize-none rounded-sm border-0 bg-transparent p-0 font-serif text-[16.5px] leading-[1.75] text-ink placeholder:text-faint"
            />
          </article>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <p className="text-sm text-muted">Pick a note, or start a new one.</p>
            <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setIsCreating(true)}>
              New note
            </Button>
          </div>
        )}
      </div>
    </div>
  );
};
