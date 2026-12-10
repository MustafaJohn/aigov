'use client';

import React, { useState } from 'react';
import { ArrowRight, Check, Eye, Filter, NotebookPen, Plus, Save, Search, ShieldAlert, Trash2, X } from 'lucide-react';
import { Block, CustomAnnotationCategory, DetectedEntity, GDPRCategory } from '../lib/types';
import { compileProtectedDocument, downloadTextFile, GDPR_CATEGORY_META, getEntityGDPRCategory } from '../lib/restore';
import { Badge, Button, cx, Dialog, Field, GDPR_FILTER_OPTIONS, GdprBadge, IconButton, inputClass, MANUAL_TYPES, Token, typeLabel } from './ui';

/** Tallest the selection popover gets (all types, a new-category form and the note field). */
const POPOVER_MAX_HEIGHT = 380;

const GDPR_CREATE_OPTIONS: Array<{ value: GDPRCategory; label: string }> = [
  { value: 'ORDINARY_PERSONAL', label: 'Personal data (Art 4)' },
  { value: 'SPECIAL_CATEGORY', label: 'Special category (Art 9)' },
  { value: 'CRIMINAL_OFFENCE', label: 'Criminal offence (Art 10)' },
  { value: 'CORPORATE_BUSINESS', label: 'Corporate / business' },
  { value: 'CUSTOM', label: 'Custom' },
];

interface SideBySideReviewProps {
  blocks: Block[];
  entities: DetectedEntity[];
  onToggleEntity: (entityId: string) => void;
  onAddManualEntity: (text: string, blockId?: string, entityType?: string, annotation?: string, gdprCategory?: GDPRCategory) => void;
  onRemoveEntity: (entityId: string) => void;
  customCategories?: CustomAnnotationCategory[];
  onAddCustomCategory?: (name: string, gdprCategory: GDPRCategory) => CustomAnnotationCategory | null;
  includeHidden: boolean;
  onToggleIncludeHidden: () => void;
  onProceedToAI: () => void;
  onProceedToRedacted?: () => void;
  /** Lets the page know how many uncertain items still block dispatch (used to lock the AI view). */
  onUnresolvedUncertainChange?: (count: number) => void;
  resolvedUncertainKeys?: Set<string>;
  onResolveUncertainKey?: (key: string) => void;
  onSaveDocument?: () => void;
  onAddQuickNote?: (title: string, content: string) => void;
}

export const SideBySideReview: React.FC<SideBySideReviewProps> = ({
  blocks,
  entities,
  onToggleEntity,
  onAddManualEntity,
  onRemoveEntity,
  customCategories = [],
  onAddCustomCategory,
  includeHidden,
  onToggleIncludeHidden,
  onProceedToAI,
  onProceedToRedacted,
  onUnresolvedUncertainChange,
  resolvedUncertainKeys: externalResolvedKeys,
  onResolveUncertainKey,
  onSaveDocument,
  onAddQuickNote,
}) => {
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>('ALL');
  const [selectedGdprFilter, setSelectedGdprFilter] = useState<'ALL' | GDPRCategory>('ALL');
  const [showNewCatCreator, setShowNewCatCreator] = useState<boolean>(false);
  const [newCatName, setNewCatName] = useState<string>('');
  const [newCatGdpr, setNewCatGdpr] = useState<GDPRCategory>('ORDINARY_PERSONAL');
  const [customTerm, setCustomTerm] = useState<string>('');
  const [selectedText, setSelectedText] = useState<string>('');
  const [selectionContext, setSelectionContext] = useState<{ blockId?: string; start?: number; end?: number } | null>(null);
  const [selectionPos, setSelectionPos] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const [selectionAnnotation, setSelectionAnnotation] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showQuickNoteModal, setShowQuickNoteModal] = useState<boolean>(false);
  const [quickNoteTitle, setQuickNoteTitle] = useState<string>('');
  const [quickNoteText, setQuickNoteText] = useState<string>('');
  const [noteSavedToast, setNoteSavedToast] = useState<boolean>(false);

  const displayBlocks = blocks.filter((b) => {
    if (b.visibility === 'visible') return true;
    if (includeHidden && (b.visibility === 'hidden' || b.visibility === 'metadata')) {
      return true;
    }
    return false;
  });

  const hiddenBlocksCount = blocks.filter(
    (b) => b.visibility === 'hidden' || b.visibility === 'metadata'
  ).length;

  const activeEntitiesCount = entities.filter((e) => e.is_active).length;
  const entityTypes = Array.from(new Set(entities.map((e) => e.type)));

  // Listen to user text selection inside the original document view
  const handleMouseUp = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && sel.toString().trim().length > 0) {
      const text = sel.toString().trim();
      setSelectedText(text);

      // Try to determine the block ID if selection occurred inside a block container
      const anchorNode = sel.anchorNode;
      const element = anchorNode instanceof HTMLElement ? anchorNode : anchorNode?.parentElement;
      const blockEl = element?.closest('[data-block-id]');
      const blockId = blockEl?.getAttribute('data-block-id') || undefined;
      setSelectionContext({ blockId });

      const rect = sel.getRangeAt(0).getBoundingClientRect();
      const popoverWidth = 340;
      const clampedLeft = Math.max(12, Math.min(rect.left, window.innerWidth - popoverWidth - 12));
      // Below the selection if the whole popover fits, otherwise above it (anchored by its bottom
      // edge), otherwise pinned inside the window; it scrolls internally when taller than the room.
      const maxHeight = Math.min(POPOVER_MAX_HEIGHT, window.innerHeight - 24);
      if (window.innerHeight - rect.bottom - 8 >= maxHeight) {
        setSelectionPos({ top: rect.bottom + 8, left: clampedLeft });
      } else if (rect.top - 8 >= maxHeight) {
        setSelectionPos({ bottom: window.innerHeight - rect.top + 8, left: clampedLeft });
      } else {
        setSelectionPos({ top: Math.max(12, window.innerHeight - maxHeight - 12), left: clampedLeft });
      }
    } else {
      setSelectedText('');
      setSelectionContext(null);
      setSelectionPos(null);
      setSelectionAnnotation('');
    }
  };

  const [customTermType, setCustomTermType] = useState<string>('PERSON');

  const handleManualHighlightClick = (entityType: string = 'PERSON', gdprCat?: GDPRCategory) => {
    if (!selectedText) return;
    onAddManualEntity(selectedText, selectionContext?.blockId, entityType, selectionAnnotation, gdprCat);
    setSelectedText('');
    setSelectionContext(null);
    setSelectionPos(null);
    setSelectionAnnotation('');
    window.getSelection()?.removeAllRanges();
  };

  // A lawyer-defined category ("Privilege", "Witness") with its own GDPR tier. When created from
  // the selection popover it is applied to the selected text straight away.
  const handleCreateCustomCategory = (applyToSelection: boolean) => {
    if (!newCatName.trim() || !onAddCustomCategory) return;
    const created = onAddCustomCategory(newCatName.trim(), newCatGdpr);
    setNewCatName('');
    setShowNewCatCreator(false);
    if (created) {
      setCustomTermType(created.typeKey);
      if (applyToSelection && selectedText) handleManualHighlightClick(created.typeKey, created.gdprCategory);
    }
  };

  const handleAddCustomTermSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customTerm.trim()) return;
    onAddManualEntity(customTerm.trim(), undefined, customTermType);
    setCustomTerm('');
  };

  /** "New category" link that opens a small form; used in the side panel and the selection popover. */
  const renderCategoryCreator = (applyToSelection: boolean, idPrefix: string) => {
    if (!onAddCustomCategory) return null;
    if (!showNewCatCreator) {
      return (
        <button
          type="button"
          onClick={() => setShowNewCatCreator(true)}
          className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
        >
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          New custom category
        </button>
      );
    }
    return (
      <div className="space-y-2 rounded-md border border-manual-line bg-manual-tint/40 p-2.5">
        <div className="flex flex-wrap gap-1.5">
          <label htmlFor={`${idPrefix}-cat-name`} className="sr-only">
            Category name
          </label>
          <input
            id={`${idPrefix}-cat-name`}
            type="text"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleCreateCustomCategory(applyToSelection);
              }
            }}
            placeholder="Name, e.g. Privilege"
            className={cx(inputClass, 'h-8 min-w-0 flex-1 text-[13px]')}
          />
          <select
            aria-label="GDPR tier for this category"
            value={newCatGdpr}
            onChange={(e) => setNewCatGdpr(e.target.value as GDPRCategory)}
            className={cx(inputClass, 'h-8 w-auto text-[13px]')}
          >
            {GDPR_CREATE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex justify-end gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => setShowNewCatCreator(false)}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" disabled={!newCatName.trim()} onClick={() => handleCreateCustomCategory(applyToSelection)}>
            {applyToSelection ? 'Create and apply' : 'Create'}
          </Button>
        </div>
      </div>
    );
  };

  const handleDownloadRedacted = () => {
    const text = compileProtectedDocument(blocks, entities, includeHidden);
    downloadTextFile(text, 'redacted-document.txt');
  };

  // Deliverable 5: Deduplicate entities by unique canonical value and track uncertain items
  const [localResolvedKeys, setLocalResolvedKeys] = useState<Set<string>>(new Set());
  const resolvedUncertainKeys = externalResolvedKeys ?? localResolvedKeys;
  const markUncertainResolved = (key: string) => {
    if (onResolveUncertainKey) {
      onResolveUncertainKey(key);
    } else {
      setLocalResolvedKeys((prev) => new Set([...prev, key]));
    }
  };

  const entityGroups = React.useMemo(() => {
    const map = new Map<string, {
      key: string;
      text: string;
      type: string;
      placeholder: string;
      ids: string[];
      count: number;
      isActive: boolean;
      isManual: boolean;
      confidence: number;
      isUncertain: boolean;
      gdprCategory: GDPRCategory;
      annotation?: string;
    }>();

    for (const ent of entities) {
      const key = `${ent.text.trim().toLowerCase()}__${ent.type}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          text: ent.text.trim(),
          type: ent.type,
          placeholder: ent.placeholder || '[PROTECTED]',
          ids: [ent.id],
          count: 1,
          isActive: ent.is_active,
          isManual: Boolean(ent.is_manual),
          confidence: ent.confidence ?? 1.0,
          isUncertain: ent.tier ? ent.tier === 'uncertain' : (!ent.is_manual && (ent.confidence !== undefined && ent.confidence < 0.85)),
          gdprCategory: getEntityGDPRCategory(ent),
          annotation: ent.annotation,
        });
      } else {
        const existing = map.get(key)!;
        existing.ids.push(ent.id);
        existing.count += 1;
        if (ent.is_active) existing.isActive = true;
        if (!existing.annotation && ent.annotation) existing.annotation = ent.annotation;
      }
    }
    return Array.from(map.values());
  }, [entities]);

  const gdprCounts = React.useMemo(() => {
    const counts: Record<GDPRCategory, number> = {
      ORDINARY_PERSONAL: 0,
      SPECIAL_CATEGORY: 0,
      CRIMINAL_OFFENCE: 0,
      CORPORATE_BUSINESS: 0,
      CUSTOM: 0,
    };
    for (const grp of entityGroups) counts[grp.gdprCategory] += 1;
    return counts;
  }, [entityGroups]);

  const uncertainGroups = entityGroups.filter((g) => g.isUncertain && !resolvedUncertainKeys.has(g.key));
  const unresolvedUncertainCount = uncertainGroups.length;

  React.useEffect(() => {
    onUnresolvedUncertainChange?.(unresolvedUncertainCount);
  }, [unresolvedUncertainCount, onUnresolvedUncertainChange]);

  const handleToggleGroup = (grp: typeof entityGroups[0]) => {
    const shouldActivate = !grp.isActive;
    grp.ids.forEach((id) => {
      const current = entities.find((e) => e.id === id);
      if (current && current.is_active !== shouldActivate) {
        onToggleEntity(id);
      }
    });
    if (grp.isUncertain) {
      markUncertainResolved(grp.key);
    }
  };

  const handleConfirmUncertain = (grpKey: string, ids: string[]) => {
    ids.forEach((id) => {
      const current = entities.find((e) => e.id === id);
      if (current && !current.is_active) {
        onToggleEntity(id);
      }
    });
    markUncertainResolved(grpKey);
  };

  const handleDismissUncertain = (grpKey: string, ids: string[]) => {
    ids.forEach((id) => {
      const current = entities.find((e) => e.id === id);
      if (current && current.is_active) {
        onToggleEntity(id);
      }
    });
    markUncertainResolved(grpKey);
  };

  const filteredGroups = entityGroups.filter((grp) => {
    if (selectedGdprFilter !== 'ALL' && grp.gdprCategory !== selectedGdprFilter) return false;
    if (selectedTypeFilter !== 'ALL' && grp.type !== selectedTypeFilter) return false;
    if (searchQuery.trim() && !grp.text.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  });

  const clearSelection = () => {
    setSelectedText('');
    setSelectionContext(null);
    setSelectionPos(null);
    setSelectionAnnotation('');
    window.getSelection()?.removeAllRanges();
  };

  React.useEffect(() => {
    if (!selectedText) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearSelection();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selectedText]);

  // Original text with each detection shown in place. Masked items carry the token they become.
  const renderOriginalText = (block: Block) => {
    const blockEntities = entities.filter((e) => e.block_id === block.id).sort((a, b) => a.start - b.start);
    if (blockEntities.length === 0) return <span>{block.text}</span>;

    const elements: React.ReactNode[] = [];
    let lastIdx = 0;

    blockEntities.forEach((ent, i) => {
      if (ent.start > lastIdx) {
        elements.push(<span key={`txt_${i}`}>{block.text.substring(lastIdx, ent.start)}</span>);
      }
      elements.push(
        <button
          key={`ent_${ent.id}`}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleEntity(ent.id);
          }}
          onMouseUp={(e) => e.stopPropagation()}
          aria-pressed={ent.is_active}
          aria-label={`${ent.text}, ${typeLabel(ent.type)}. ${
            ent.is_active ? `Masked as ${ent.placeholder}. Press to leave unmasked.` : 'Not masked. Press to mask.'
          }`}
          title={ent.is_active ? `Masked as ${ent.placeholder}. Click to leave unmasked.` : 'Not masked: will be sent as written. Click to mask.'}
          className={cx(
            'inline rounded-[3px] px-0.5 text-left font-[inherit] leading-[inherit] transition-colors cursor-pointer select-none',
            ent.is_active
              ? ent.is_manual
                ? 'bg-manual-tint text-ink shadow-[inset_0_-2px_0_var(--color-manual-line)] hover:bg-[#e2d9f7]'
                : 'bg-exposed-tint text-ink shadow-[inset_0_-2px_0_var(--color-exposed-line)] hover:bg-[#fbe4b6]'
              : 'text-ink underline decoration-caution decoration-dashed decoration-2 underline-offset-4 hover:bg-caution-tint'
          )}
        >
          {ent.text}
          {ent.is_active && (
            <span className="ml-1 align-[1px] rounded-sm bg-seal px-1 font-mono text-[10.5px] font-medium tracking-tight text-white">
              {ent.placeholder}
            </span>
          )}
        </button>
      );
      lastIdx = ent.end;
    });

    if (lastIdx < block.text.length) elements.push(<span key="txt_end">{block.text.substring(lastIdx)}</span>);
    return elements;
  };

  const proceed = onProceedToRedacted ? onProceedToRedacted : onProceedToAI;
  const blocked = unresolvedUncertainCount > 0;

  return (
    <div className="space-y-4">
      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted" aria-live="polite">
          <strong className="font-semibold text-ink tabular-nums">{activeEntitiesCount}</strong> of{' '}
          <span className="tabular-nums">{entities.length}</span> detected items will be masked
          {blocked && (
            <>
              {' '}
              ·{' '}
              <strong className="font-semibold text-caution">
                {unresolvedUncertainCount} uncertain item{unresolvedUncertainCount === 1 ? '' : 's'} to decide
              </strong>
            </>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {onAddQuickNote && (
            <Button size="sm" variant="ghost" icon={<NotebookPen className="h-4 w-4" />} onClick={() => setShowQuickNoteModal(true)}>
              Add note
            </Button>
          )}
          <Button size="sm" variant="ghost" icon={<Save className="h-4 w-4" />} onClick={onSaveDocument || handleDownloadRedacted}>
            Save protected copy
          </Button>
          <Button
            variant="primary"
            onClick={proceed}
            disabled={blocked}
            aria-describedby={blocked ? 'review-blocked-reason' : undefined}
          >
            Check protected copy
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Button>
          {blocked && (
            <span id="review-blocked-reason" className="sr-only">
              Confirm or dismiss {unresolvedUncertainCount} uncertain items first.
            </span>
          )}
        </div>
      </div>

      {noteSavedToast && (
        <p role="status" className="rounded-md border border-seal-line bg-seal-tint px-3 py-2 text-sm text-seal-strong">
          Note saved to case notes.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Document canvas */}
        <section
          aria-labelledby="canvas-heading"
          className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-raise lg:col-span-8 lg:h-[calc(100dvh-250px)] lg:min-h-[560px]"
        >
          <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-2.5">
            <h2 id="canvas-heading" className="text-[15px] font-semibold text-ink">
              Original document
              <span className="ml-2 text-xs font-normal text-muted">stays inside the firm</span>
            </h2>
            <ul aria-label="Highlight key" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-3 w-3 rounded-[3px] bg-exposed-tint shadow-[inset_0_-2px_0_var(--color-exposed-line)]" />
                Detected, masked
              </li>
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-3 w-3 rounded-[3px] bg-manual-tint shadow-[inset_0_-2px_0_var(--color-manual-line)]" />
                Added by you
              </li>
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-0 w-3 border-b-2 border-dashed border-caution" />
                Not masked
              </li>
            </ul>
          </header>

          <div className="flex items-center gap-2 border-b border-line bg-vellum px-4 py-2 text-xs text-muted">
            <Eye aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>Select any text to mask it. Click a highlight to mask or unmask it.</span>
            {hiddenBlocksCount > 0 && (
              <label
                className="ml-auto flex shrink-0 items-center gap-1.5 font-medium text-ink cursor-pointer"
                title="Hidden text and metadata are shown here and included, masked, in what is sent to AI"
              >
                <input type="checkbox" checked={includeHidden} onChange={onToggleIncludeHidden} className="h-4 w-4 accent-brand" />
                Include {hiddenBlocksCount} hidden section{hiddenBlocksCount === 1 ? '' : 's'}
              </label>
            )}
          </div>

          <div onMouseUp={handleMouseUp} className="flex-1 overflow-y-auto bg-vellum px-3 py-4 sm:px-6 sm:py-6 select-text">
            <article className="mx-auto max-w-[68ch] rounded-md border border-line bg-surface px-5 py-6 shadow-raise sm:px-10 sm:py-10">
              {displayBlocks.map((block) => (
                <div
                  key={block.id}
                  data-block-id={block.id}
                  className="mb-4 whitespace-pre-wrap font-serif text-[16.5px] leading-[1.75] text-ink last:mb-0"
                >
                  {block.visibility !== 'visible' && (
                    <span className="mb-1 block">
                      <Badge tone="caution">
                        Hidden {block.type.toLowerCase()} ({block.visibility})
                      </Badge>
                    </span>
                  )}
                  {renderOriginalText(block)}
                </div>
              ))}
            </article>
          </div>
        </section>

        {/* Inspector */}
        <section
          aria-labelledby="inspector-heading"
          className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-raise lg:col-span-4 lg:h-[calc(100dvh-250px)] lg:min-h-[560px]"
        >
          <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
            <h2 id="inspector-heading" className="text-[15px] font-semibold text-ink">
              Detected items
            </h2>
            <Badge tone="seal">{activeEntitiesCount} masked</Badge>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {/* Uncertain items gate */}
            {blocked && (
              <section aria-labelledby="uncertain-heading" className="m-3 rounded-md border border-caution-line bg-caution-tint p-3">
                <h3 id="uncertain-heading" className="flex items-center gap-1.5 text-sm font-semibold text-caution">
                  <ShieldAlert aria-hidden="true" className="h-4 w-4" />
                  Decide on {unresolvedUncertainCount} uncertain item{unresolvedUncertainCount === 1 ? '' : 's'}
                </h3>
                <p className="mt-1 text-[13px] text-ink">
                  The detector isn&rsquo;t sure these are personal data. AI stays locked until you choose.
                </p>
                <ul className="mt-2.5 space-y-1.5">
                  {uncertainGroups.map((grp) => (
                    <li key={`unc_${grp.key}`} className="flex items-center justify-between gap-2 rounded-md border border-caution-line bg-surface px-2.5 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{grp.text}</p>
                        <p className="text-xs text-muted">{typeLabel(grp.type)}</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button size="sm" variant="seal" onClick={() => handleConfirmUncertain(grp.key, grp.ids)} aria-label={`Mask ${grp.text}`}>
                          Mask
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => handleDismissUncertain(grp.key, grp.ids)} aria-label={`Leave ${grp.text} unmasked`}>
                          Leave
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Add a term */}
            <form onSubmit={handleAddCustomTermSubmit} className="space-y-2 border-b border-line px-4 py-3">
              <label htmlFor="custom-term" className="block text-[13px] font-medium text-ink">
                Mask something the scan missed
              </label>
              <input
                id="custom-term"
                type="text"
                value={customTerm}
                onChange={(e) => setCustomTerm(e.target.value)}
                placeholder="Word or phrase"
                className={cx(inputClass, 'h-9 w-full')}
              />
              <div className="flex gap-1.5">
                <select
                  aria-label="Type"
                  value={customTermType}
                  onChange={(e) => setCustomTermType(e.target.value)}
                  className={cx(inputClass, 'h-9 min-w-0 flex-1')}
                >
                  {MANUAL_TYPES.map((t) => (
                    <option key={t.type} value={t.type}>
                      {t.label}
                    </option>
                  ))}
                  {customCategories.map((cat) => (
                    <option key={cat.id} value={cat.typeKey}>
                      {cat.name}
                    </option>
                  ))}
                </select>
                <IconButton label="Add" type="submit" disabled={!customTerm.trim()} className="h-9 w-9 bg-brand text-white hover:bg-brand-hover hover:text-white disabled:bg-line disabled:text-muted">
                  <Plus className="h-4 w-4" />
                </IconButton>
              </div>
              {!selectedText && renderCategoryCreator(false, 'panel')}
            </form>

            {/* Filter */}
            <div className="flex flex-wrap gap-1.5 px-4 pt-3">
              <select
                aria-label="Show GDPR tier"
                value={selectedGdprFilter}
                onChange={(e) => setSelectedGdprFilter(e.target.value as 'ALL' | GDPRCategory)}
                className={cx(inputClass, 'h-8 w-full text-[13px]')}
              >
                {GDPR_FILTER_OPTIONS.filter((o) => o.value === 'ALL' || gdprCounts[o.value] > 0).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.value === 'ALL' ? `${o.label} (${entityGroups.length})` : `${o.label} (${gdprCounts[o.value]})`}
                  </option>
                ))}
              </select>
              <div className="relative min-w-[9rem] flex-1">
                <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
                <input
                  type="search"
                  aria-label="Filter detected items"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter"
                  className={cx(inputClass, 'w-full h-8 pl-8 text-[13px]')}
                />
              </div>
              <div className="relative">
                <Filter aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
                <select
                  aria-label="Show type"
                  value={selectedTypeFilter}
                  onChange={(e) => setSelectedTypeFilter(e.target.value)}
                  className={cx(inputClass, 'h-8 w-auto pl-8 text-[13px]')}
                >
                  <option value="ALL">All types ({entityGroups.length})</option>
                  {entityTypes.map((t) => (
                    <option key={t} value={t}>
                      {typeLabel(t)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Grouped items */}
            <ul className="space-y-1 p-3" aria-label="Detected items">
              {filteredGroups.length === 0 ? (
                <li className="px-2 py-8 text-center text-sm text-muted">Nothing matches this filter.</li>
              ) : (
                filteredGroups.map((grp) => (
                  <li
                    key={grp.key}
                    className={cx(
                      'flex items-center gap-2.5 rounded-md border px-2.5 py-2',
                      grp.isActive ? 'border-line bg-surface' : 'border-caution-line bg-caution-tint/60'
                    )}
                  >
                    <button
                      type="button"
                      role="switch"
                      aria-checked={grp.isActive}
                      aria-label={`Mask ${grp.text}`}
                      onClick={() => handleToggleGroup(grp)}
                      className={cx(
                        'relative h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer',
                        grp.isActive ? 'bg-seal' : 'bg-line-strong'
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cx(
                          'absolute top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-white shadow-raise transition-transform',
                          grp.isActive ? 'translate-x-[18px]' : 'translate-x-0.5'
                        )}
                      >
                        {grp.isActive && <Check className="h-2.5 w-2.5 text-seal" strokeWidth={3} />}
                      </span>
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5">
                        <span className={cx('truncate text-sm font-medium', grp.isActive ? 'text-ink' : 'text-caution')}>{grp.text}</span>
                        {grp.count > 1 && <span className="shrink-0 text-xs tabular-nums text-muted">×{grp.count}</span>}
                      </p>
                      <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        <span>{typeLabel(grp.type)}</span>
                        {grp.isManual && <Badge tone="manual">Added by you</Badge>}
                        {grp.isActive ? <Token>{grp.placeholder}</Token> : <span className="font-medium text-caution">sent as written</span>}
                        <GdprBadge entity={{ type: grp.type, gdpr_category: grp.gdprCategory }} />
                      </p>
                      {grp.annotation && (
                        <p className="mt-0.5 truncate text-xs italic text-manual" title={grp.annotation}>
                          Note: {grp.annotation}
                        </p>
                      )}
                    </div>
                    <IconButton
                      label={`Remove ${grp.text} from the list`}
                      onClick={() => grp.ids.forEach((id) => onRemoveEntity(id))}
                      className="h-7 w-7 hover:bg-danger-tint hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </IconButton>
                  </li>
                ))
              )}
            </ul>
          </div>
        </section>
      </div>

      {/* Selection popover: mask the selected text without scrolling away */}
      {selectedText && selectionPos && (
        <div
          role="dialog"
          aria-label="Mask selected text"
          style={{
            top: selectionPos.top !== undefined ? `${selectionPos.top}px` : undefined,
            bottom: selectionPos.bottom !== undefined ? `${selectionPos.bottom}px` : undefined,
            left: `${selectionPos.left}px`,
            maxHeight: `min(${POPOVER_MAX_HEIGHT}px, calc(100vh - 24px))`,
          }}
          className="fixed z-50 w-[340px] max-w-[calc(100vw-24px)] space-y-2.5 overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface p-3 shadow-float"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 text-[13px] text-muted">
              Mask <span className="font-medium text-ink">&ldquo;{selectedText.length > 60 ? `${selectedText.slice(0, 60)}…` : selectedText}&rdquo;</span> as:
            </p>
            <IconButton label="Cancel" onClick={clearSelection} className="-m-1 h-7 w-7">
              <X className="h-4 w-4" />
            </IconButton>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {MANUAL_TYPES.map((opt) => (
              <button
                key={opt.type}
                type="button"
                onClick={() => handleManualHighlightClick(opt.type)}
                className="rounded-md border border-line-strong bg-surface px-2 py-1 text-[13px] font-medium text-ink hover:border-brand hover:bg-brand-tint hover:text-brand cursor-pointer"
              >
                {opt.label}
              </button>
            ))}
            {customCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => handleManualHighlightClick(cat.typeKey, cat.gdprCategory)}
                title={`Custom category, ${GDPR_CATEGORY_META[cat.gdprCategory].label}`}
                className="rounded-md border border-manual-line bg-manual-tint px-2 py-1 text-[13px] font-medium text-manual hover:border-manual cursor-pointer"
              >
                {cat.name}
              </button>
            ))}
          </div>
          {renderCategoryCreator(true, 'popover')}
          <input
            type="text"
            aria-label="Optional note about this item"
            value={selectionAnnotation}
            onChange={(e) => setSelectionAnnotation(e.target.value)}
            placeholder="Optional note, e.g. line manager remark"
            className={cx(inputClass, 'w-full h-8 text-[13px]')}
          />
        </div>
      )}

      {/* Quick note */}
      <Dialog
        open={showQuickNoteModal}
        onClose={() => setShowQuickNoteModal(false)}
        title="Add a case note"
        description="Notes are kept in this browser only."
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setShowQuickNoteModal(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!quickNoteText.trim()}
              onClick={() => {
                if (onAddQuickNote && quickNoteText.trim()) {
                  onAddQuickNote(quickNoteTitle.trim() || 'Matter note', quickNoteText.trim());
                  setQuickNoteTitle('');
                  setQuickNoteText('');
                  setShowQuickNoteModal(false);
                  setNoteSavedToast(true);
                  setTimeout(() => setNoteSavedToast(false), 3000);
                }
              }}
            >
              Save note
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Title" htmlFor="qn-title">
            <input
              id="qn-title"
              type="text"
              value={quickNoteTitle}
              onChange={(e) => setQuickNoteTitle(e.target.value)}
              placeholder="e.g. Identity observations"
              className={cx(inputClass, 'w-full h-10')}
            />
          </Field>
          <Field label="Note" htmlFor="qn-body">
            <textarea
              id="qn-body"
              value={quickNoteText}
              onChange={(e) => setQuickNoteText(e.target.value)}
              placeholder="Observations, client instructions or compliance reminders"
              className={cx(inputClass, 'w-full min-h-[120px] py-2 leading-relaxed')}
            />
          </Field>
        </div>
      </Dialog>
    </div>
  );
};
