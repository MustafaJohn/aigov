'use client';

import React, { useState, useRef, useEffect } from 'react';
import {
  ShieldAlert,
  ArrowRight,
  Eye,
  EyeOff,
  Check,
  Download,
  Plus,
  Trash2,
  Sparkles,
  Search,
  Filter,
  FileText,
  User,
  Building2,
  CreditCard,
  Shield
} from 'lucide-react';
import { Block, CustomAnnotationCategory, DetectedEntity, GDPRCategory } from '../lib/types';
import {
  generateProtectedBlockText,
  compileProtectedDocument,
  downloadTextFile,
  GDPR_CATEGORY_META,
  getEntityGDPRCategory,
} from '../lib/restore';

interface SideBySideReviewProps {
  blocks: Block[];
  entities: DetectedEntity[];
  onToggleEntity: (entityId: string) => void;
  onAddManualEntity: (
    text: string,
    blockId?: string,
    entityType?: string,
    annotation?: string,
    gdprCategory?: GDPRCategory
  ) => void;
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
  const [customTerm, setCustomTerm] = useState<string>('');
  const [showNewCatCreator, setShowNewCatCreator] = useState<boolean>(false);
  const [newCatName, setNewCatName] = useState<string>('');
  const [newCatGdpr, setNewCatGdpr] = useState<GDPRCategory>('ORDINARY_PERSONAL');
  const [selectedText, setSelectedText] = useState<string>('');
  const [selectionContext, setSelectionContext] = useState<{ blockId?: string; start?: number; end?: number } | null>(null);
  const [selectionPos, setSelectionPos] = useState<{ top: number; left: number } | null>(null);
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
      const topPos = rect.bottom + 8 + 140 > window.innerHeight ? Math.max(12, rect.top - 140) : rect.bottom + 8;
      setSelectionPos({ top: topPos, left: clampedLeft });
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

  const handleCreateCustomCategory = (applyToSelection: boolean = false) => {
    if (!newCatName.trim() || !onAddCustomCategory) return;
    const created = onAddCustomCategory(newCatName.trim(), newCatGdpr);
    setNewCatName('');
    setShowNewCatCreator(false);
    if (created) {
      setCustomTermType(created.typeKey);
      if (applyToSelection && selectedText) {
        handleManualHighlightClick(created.typeKey, created.gdprCategory);
      }
    }
  };

  const handleAddCustomTermSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customTerm.trim()) return;
    onAddManualEntity(customTerm.trim(), undefined, customTermType);
    setCustomTerm('');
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
    for (const grp of entityGroups) {
      counts[grp.gdprCategory] = (counts[grp.gdprCategory] || 0) + 1;
    }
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

  // Render original text with clickable highlight marks
  const renderOriginalText = (block: Block) => {
    const blockEntities = entities
      .filter((e) => e.block_id === block.id)
      .sort((a, b) => a.start - b.start);

    if (blockEntities.length === 0) {
      return <span>{block.text}</span>;
    }

    const elements: React.ReactNode[] = [];
    let lastIdx = 0;

    blockEntities.forEach((ent, i) => {
      // Text before entity
      if (ent.start > lastIdx) {
        elements.push(
          <span key={`txt_${i}`}>{block.text.substring(lastIdx, ent.start)}</span>
        );
      }

      // Entity highlight mark
      elements.push(
        <mark
          key={`ent_${ent.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleEntity(ent.id);
          }}
          title={`Click to ${ent.is_active ? 'unhighlight' : 'highlight'} (${ent.type} -> ${ent.placeholder})`}
          className={`px-1.5 py-0.5 rounded text-xs font-mono font-medium cursor-pointer transition-all select-none ${
            ent.is_active
              ? ent.is_manual
                ? 'bg-purple-200 text-purple-950 border border-purple-300 hover:bg-purple-300'
                : 'bg-amber-200 text-amber-950 border border-amber-300 hover:bg-amber-300'
              : 'bg-slate-200 text-slate-400 line-through hover:bg-slate-300'
          }`}
        >
          {ent.text}
          <span className="ml-1 text-[9px] font-bold opacity-75">
            ({ent.placeholder})
          </span>
        </mark>
      );
      lastIdx = ent.end;
    });

    if (lastIdx < block.text.length) {
      elements.push(
        <span key="txt_end">{block.text.substring(lastIdx)}</span>
      );
    }

    return elements;
  };

  return (
    <div className="space-y-4">
      {/* Action Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 shadow-2xs flex flex-col md:flex-row items-center justify-between gap-4">
        {/* Left: Stats & Status */}
        <div className="flex items-center space-x-3 flex-wrap gap-2">
          <div className="flex items-center space-x-2 text-xs">
            <span className="font-semibold text-slate-800">{activeEntitiesCount}</span>
            <span className="text-slate-500">of {entities.length} items redacted</span>
            <span className="text-slate-300">|</span>
            <span className="text-indigo-600 font-mono text-[11px] font-semibold bg-indigo-50 px-2 py-0.5 rounded">
              Typed Placeholders: [TYPE N]
            </span>
          </div>
        </div>

        {/* Right: Actions */}
        <div className="flex items-center space-x-2">
          {onAddQuickNote && (
            <button
              type="button"
              onClick={() => setShowQuickNoteModal(true)}
              className="flex items-center space-x-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 px-3 py-2 rounded-lg transition-colors shadow-2xs cursor-pointer"
              title="Add a legal observation or note to this document"
            >
              <Plus className="w-3.5 h-3.5 text-slate-500" />
              <span>Add Note</span>
            </button>
          )}

          <button
            type="button"
            onClick={onSaveDocument || handleDownloadRedacted}
            className="flex items-center space-x-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3.5 py-2 rounded-lg transition-colors shadow-2xs cursor-pointer"
            title="Save and download the protected document"
          >
            <Check className="w-3.5 h-3.5 text-emerald-600" />
            <span>Save Document</span>
          </button>

          <button
            type="button"
            onClick={onProceedToRedacted ? onProceedToRedacted : onProceedToAI}
            disabled={unresolvedUncertainCount > 0}
            className={`flex items-center space-x-1.5 text-xs font-semibold px-4 py-2 rounded-lg shadow-sm transition-colors cursor-pointer ${
              unresolvedUncertainCount > 0
                ? 'bg-slate-200 text-slate-400 cursor-not-allowed border border-slate-300'
                : 'bg-indigo-600 hover:bg-indigo-700 text-white'
            }`}
            title={unresolvedUncertainCount > 0 ? `Please confirm or dismiss ${unresolvedUncertainCount} uncertain item(s) before proceeding` : 'Proceed to Redacted Document'}
          >
            {unresolvedUncertainCount > 0 ? (
              <span className="flex items-center space-x-1">
                <span>Gate: Resolve {unresolvedUncertainCount} Uncertain Items</span>
              </span>
            ) : (
              <span>Proceed to Redacted Document</span>
            )}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Quick Note Creation Modal */}
      {showQuickNoteModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-2xs flex items-center justify-center z-50 p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                Add Note to Matter
              </h4>
              <button
                onClick={() => setShowQuickNoteModal(false)}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Note Title
                </label>
                <input
                  type="text"
                  value={quickNoteTitle}
                  onChange={(e) => setQuickNoteTitle(e.target.value)}
                  placeholder="e.g. Identity & Redaction Observations"
                  className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Observations / Content
                </label>
                <textarea
                  value={quickNoteText}
                  onChange={(e) => setQuickNoteText(e.target.value)}
                  placeholder="Add your legal notes, client instructions, or compliance reminders..."
                  className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-1 focus:ring-indigo-500 min-h-[100px]"
                />
              </div>
            </div>

            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowQuickNoteModal(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!quickNoteText.trim()}
                onClick={() => {
                  if (onAddQuickNote && quickNoteText.trim()) {
                    onAddQuickNote(quickNoteTitle.trim() || 'Matter Note', quickNoteText.trim());
                    setQuickNoteTitle('');
                    setQuickNoteText('');
                    setShowQuickNoteModal(false);
                    setNoteSavedToast(true);
                    setTimeout(() => setNoteSavedToast(false), 3000);
                  }
                }}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                Save Note
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Note Saved Toast */}
      {noteSavedToast && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl p-3 flex items-center justify-between shadow-2xs">
          <span>✓ Note saved to matter workspace!</span>
        </div>
      )}

      {/* Floating Popover at Text Selection (No scrolling up required) */}
      {selectedText && selectionPos && (
        <div
          style={{ top: `${selectionPos.top}px`, left: `${selectionPos.left}px` }}
          className="fixed z-50 w-[340px] bg-white border border-indigo-200 rounded-xl p-3 shadow-xl space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-700 truncate">
              Redact: <span className="font-mono text-indigo-700">&quot;{selectedText}&quot;</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedText('');
                setSelectionContext(null);
                setSelectionPos(null);
                setSelectionAnnotation('');
                window.getSelection()?.removeAllRanges();
              }}
              className="text-slate-400 hover:text-slate-700 text-xs font-bold px-1 cursor-pointer"
              title="Cancel selection"
            >
              ✕
            </button>
          </div>

          <input
            type="text"
            value={selectionAnnotation}
            onChange={(e) => setSelectionAnnotation(e.target.value)}
            placeholder="Optional note (e.g. Line manager remark, Health)..."
            className="w-full text-[11px] px-2.5 py-1.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 bg-slate-50"
          />

          <div className="flex flex-wrap gap-1.5">
            {[
              { type: 'PERSON', label: 'Person' },
              { type: 'ORGANISATION', label: 'Org' },
              { type: 'HEALTH_DATA', label: 'Health (Art 9)' },
              { type: 'CRIMINAL_DATA', label: 'Criminal (Art 10)' },
              { type: 'OPINION_ALLEGATION', label: 'Opinion' },
              { type: 'INDIRECT_IDENTIFIER', label: 'Indirect PI' },
              { type: 'COMPANY_VALUATION', label: 'Valuation' },
              { type: 'CUSTOM', label: 'Custom' },
            ].map((opt) => (
              <button
                key={opt.type}
                type="button"
                onClick={() => handleManualHighlightClick(opt.type)}
                className="text-[11px] font-semibold px-2 py-1 rounded-md bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white border border-indigo-200 transition-colors cursor-pointer"
              >
                {opt.label}
              </button>
            ))}
            {customCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => handleManualHighlightClick(cat.typeKey, cat.gdprCategory)}
                className="text-[11px] font-semibold px-2 py-1 rounded-md bg-purple-50 text-purple-800 hover:bg-purple-600 hover:text-white border border-purple-200 transition-colors cursor-pointer"
                title={`Custom category (${GDPR_CATEGORY_META[cat.gdprCategory].shortLabel})`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {onAddCustomCategory && (
            <div className="pt-1.5 border-t border-slate-100">
              {!showNewCatCreator ? (
                <button
                  type="button"
                  onClick={() => setShowNewCatCreator(true)}
                  className="text-[10px] font-semibold text-indigo-600 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Create custom annotation category</span>
                </button>
              ) : (
                <div className="space-y-1.5 bg-slate-50 p-2 rounded-lg border border-slate-200">
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      placeholder="Category name (e.g. Privilege)"
                      className="flex-1 text-[11px] px-2 py-1 rounded border border-slate-300 bg-white focus:outline-none"
                    />
                    <select
                      value={newCatGdpr}
                      onChange={(e) => setNewCatGdpr(e.target.value as GDPRCategory)}
                      className="text-[10px] px-1.5 py-1 rounded border border-slate-300 bg-white"
                    >
                      <option value="ORDINARY_PERSONAL">Personal (Art 4)</option>
                      <option value="SPECIAL_CATEGORY">Special (Art 9)</option>
                      <option value="CRIMINAL_OFFENCE">Criminal (Art 10)</option>
                      <option value="CORPORATE_BUSINESS">Corporate Info</option>
                      <option value="CUSTOM">Custom</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowNewCatCreator(false)}
                      className="text-[10px] text-slate-500 hover:text-slate-800 px-1.5 py-0.5 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!newCatName.trim()}
                      onClick={() => handleCreateCustomCategory(true)}
                      className="text-[10px] font-semibold bg-purple-600 text-white px-2 py-1 rounded hover:bg-purple-700 disabled:opacity-40 cursor-pointer"
                    >
                      Create &amp; Tag
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main Review Grid: Stage 1 (Document Canvas + Redaction Inspector) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Side: Authentic Legal Document Canvas (lg:col-span-8) */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl shadow-2xs flex flex-col h-[740px]">
          <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <span className="w-2.5 h-2.5 rounded-full bg-indigo-600"></span>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Legal Document Canvas
              </h4>
            </div>
            <span className="text-[11px] text-slate-500 hidden sm:inline">
              Select text to redact • Click highlights to toggle
            </span>
          </div>

          <div
            onMouseUp={handleMouseUp}
            className="p-4 sm:p-6 bg-slate-50/70 overflow-y-auto flex-1 select-text flex justify-center"
          >
            <div className="w-full max-w-3xl bg-white shadow-xs border border-slate-200/90 rounded-lg p-6 sm:p-10 min-h-full">
              {displayBlocks.map((block) => (
                <div
                  key={block.id}
                  data-block-id={block.id}
                  className="mb-4 last:mb-0 text-[14.5px] leading-[1.8] text-slate-800 tracking-[-0.01em] transition-colors rounded px-1 -mx-1 hover:bg-slate-50/70"
                >
                  {block.visibility !== 'visible' && (
                    <div className="mb-1">
                      <span className="text-[10px] uppercase font-mono font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                        [{block.type} • {block.visibility}]
                      </span>
                    </div>
                  )}
                  {renderOriginalText(block)}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Side: Redaction Inspector & Manual Term Controller (lg:col-span-4) */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl shadow-2xs flex flex-col h-[740px]">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-indigo-600" />
              Redaction Inspector ({entities.length})
            </h4>
            <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
              {activeEntitiesCount} Active
            </span>
          </div>

          {/* Quick Add Custom Word/Phrase to Redact */}
          <div className="p-2.5 border-b border-slate-100 bg-slate-50/50 space-y-2">
            <form onSubmit={handleAddCustomTermSubmit} className="flex items-center space-x-1.5">
              <input
                type="text"
                value={customTerm}
                onChange={(e) => setCustomTerm(e.target.value)}
                placeholder="Type word/phrase to redact..."
                className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 bg-white"
              />
              <select
                value={customTermType}
                onChange={(e) => setCustomTermType(e.target.value)}
                className="text-xs px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 focus:outline-none cursor-pointer flex-shrink-0 max-w-[120px]"
                title="Select entity or custom category"
              >
                <option value="PERSON">Person</option>
                <option value="ORGANISATION">Org</option>
                <option value="HEALTH_DATA">Health (Art 9)</option>
                <option value="CRIMINAL_DATA">Criminal (Art 10)</option>
                <option value="OPINION_ALLEGATION">Opinion</option>
                <option value="INDIRECT_IDENTIFIER">Indirect PI</option>
                <option value="COMPANY_REG_NUMBER">Company Reg</option>
                <option value="COMPANY_VALUATION">Valuation</option>
                <option value="ACCOUNT_NUMBER">Account</option>
                <option value="CUSTOM">Custom</option>
                {customCategories.map((cat) => (
                  <option key={cat.id} value={cat.typeKey}>
                    {cat.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={!customTerm.trim()}
                className="bg-indigo-600 text-white p-1.5 rounded-lg hover:bg-indigo-700 disabled:opacity-40 cursor-pointer flex-shrink-0"
                title="Add Redaction Term"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </form>

            {onAddCustomCategory && (
              <div className="flex items-center justify-between gap-2">
                {!showNewCatCreator ? (
                  <button
                    type="button"
                    onClick={() => setShowNewCatCreator(true)}
                    className="text-[10px] font-semibold text-indigo-600 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>New Custom Category</span>
                  </button>
                ) : (
                  <div className="w-full flex flex-wrap items-center gap-1 bg-white p-1.5 rounded-lg border border-slate-200">
                    <input
                      type="text"
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      placeholder="Category name..."
                      className="flex-1 min-w-[100px] text-[11px] px-2 py-1 rounded border border-slate-300 focus:outline-none"
                    />
                    <select
                      value={newCatGdpr}
                      onChange={(e) => setNewCatGdpr(e.target.value as GDPRCategory)}
                      className="text-[10px] px-1.5 py-1 rounded border border-slate-300 bg-white"
                    >
                      <option value="ORDINARY_PERSONAL">Personal</option>
                      <option value="SPECIAL_CATEGORY">Art 9 Special</option>
                      <option value="CRIMINAL_OFFENCE">Art 10 Criminal</option>
                      <option value="CORPORATE_BUSINESS">Corporate</option>
                      <option value="CUSTOM">Custom</option>
                    </select>
                    <button
                      type="button"
                      disabled={!newCatName.trim()}
                      onClick={() => handleCreateCustomCategory(false)}
                      className="text-[10px] font-semibold bg-purple-600 text-white px-2 py-1 rounded hover:bg-purple-700 disabled:opacity-40 cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* GDPR Classification Tier Filter & Search */}
          <div className="p-2 border-b border-slate-100 space-y-1.5">
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setSelectedGdprFilter('ALL')}
                className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border cursor-pointer ${
                  selectedGdprFilter === 'ALL'
                    ? 'bg-slate-800 text-white border-slate-800'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                All Tiers ({entityGroups.length})
              </button>
              {(['ORDINARY_PERSONAL', 'SPECIAL_CATEGORY', 'CRIMINAL_OFFENCE', 'CORPORATE_BUSINESS', 'CUSTOM'] as GDPRCategory[])
                .filter((cat) => gdprCounts[cat] > 0)
                .map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedGdprFilter(cat)}
                    className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border cursor-pointer ${
                      selectedGdprFilter === cat
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : `${GDPR_CATEGORY_META[cat].badgeClass} hover:opacity-85`
                    }`}
                  >
                    {GDPR_CATEGORY_META[cat].shortLabel} ({gdprCounts[cat]})
                  </button>
                ))}
            </div>
            <div className="relative">
              <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter entities..."
                className="w-full text-[11px] pl-7 pr-2.5 py-1.5 rounded-md border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              <button
                onClick={() => setSelectedTypeFilter('ALL')}
                className={`text-[10px] px-2 py-0.5 rounded font-medium cursor-pointer ${
                  selectedTypeFilter === 'ALL'
                    ? 'bg-slate-800 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                All ({entities.length})
              </button>
              {entityTypes.map((t) => (
                <button
                  key={t}
                  onClick={() => setSelectedTypeFilter(t)}
                  className={`text-[10px] px-2 py-0.5 rounded font-medium cursor-pointer ${
                    selectedTypeFilter === t
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {/* Deliverable 5: Uncertain Items Resolution Gate */}
          {unresolvedUncertainCount > 0 && (
            <div className="m-2 p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-amber-900">
                <span className="flex items-center space-x-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                  <span>Uncertain Items Gate ({unresolvedUncertainCount} pending)</span>
                </span>
              </div>
              <p className="text-[11px] text-amber-800 leading-normal">
                Confirm or dismiss each uncertain detection below before proceeding to AI dispatch.
              </p>
              <div className="space-y-1.5 pt-1">
                {uncertainGroups.map((grp) => (
                  <div key={`unc_${grp.key}`} className="flex items-center justify-between gap-2 p-2 rounded bg-white border border-amber-200 text-xs">
                    <div className="overflow-hidden">
                      <div className="font-semibold text-slate-900 truncate">{grp.text}</div>
                      <div className="text-[10px] text-slate-500">{grp.type} (Tier: Uncertain)</div>
                    </div>
                    <div className="flex items-center space-x-1 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => handleConfirmUncertain(grp.key, grp.ids)}
                        className="px-2 py-1 rounded text-[10px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer shadow-2xs"
                        title="Confirm redaction for all instances"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDismissUncertain(grp.key, grp.ids)}
                        className="px-2 py-1 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-300 cursor-pointer"
                        title="Dismiss and keep clear"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Deduplicated Entity Cards List (Deliverable 5) */}
          <div className="p-2 overflow-y-auto space-y-1.5 flex-1 text-xs">
            {filteredGroups.length === 0 ? (
              <div className="text-center py-8 text-slate-400 text-xs">
                No matching redacted items found.
              </div>
            ) : (
              filteredGroups.map((grp) => (
                <div
                  key={grp.key}
                  className={`p-2.5 rounded-lg border transition-all flex items-center justify-between gap-2 ${
                    grp.isActive
                      ? grp.isManual
                        ? 'bg-purple-50/80 border-purple-200 text-slate-900'
                        : 'bg-amber-50/70 border-amber-200 text-slate-900'
                      : 'bg-slate-50 border-slate-200 text-slate-400 opacity-60'
                  }`}
                >
                  <div
                    onClick={() => handleToggleGroup(grp)}
                    className="space-y-0.5 overflow-hidden flex-1 cursor-pointer"
                  >
                    <div className="flex items-center space-x-1.5">
                      <span className="font-medium truncate text-xs">{grp.text}</span>
                      {grp.count > 1 && (
                        <span className="text-[9px] font-semibold px-1.5 py-0.2 rounded-full bg-slate-200 text-slate-700">
                          {grp.count}×
                        </span>
                      )}
                    </div>
                    <div className="flex items-center flex-wrap gap-1.5 text-[10px] font-mono">
                      <span className="text-slate-500 font-semibold">{grp.type.replace(/^CUSTOM:/, '')}</span>
                      <span className="text-slate-300">→</span>
                      <span className="text-indigo-600 font-bold bg-indigo-50/60 px-1 rounded">
                        {grp.placeholder}
                      </span>
                      <span
                        className={`font-sans text-[9px] font-semibold px-1.5 py-0.2 rounded border ${
                          GDPR_CATEGORY_META[grp.gdprCategory].badgeClass
                        }`}
                      >
                        {GDPR_CATEGORY_META[grp.gdprCategory].shortLabel}
                      </span>
                    </div>
                    {grp.annotation && (
                      <div className="text-[10px] text-purple-800 italic truncate">
                        Note: {grp.annotation}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center space-x-1 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleGroup(grp)}
                      className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] transition-colors cursor-pointer ${
                        grp.isActive
                          ? 'bg-emerald-500 text-white'
                          : 'bg-slate-200 text-slate-500 hover:bg-slate-300'
                      }`}
                      title={grp.isActive ? 'Click to unhighlight all mentions' : 'Click to highlight all mentions'}
                    >
                      {grp.isActive ? <Check className="w-3 h-3" /> : '×'}
                    </button>

                    <button
                      type="button"
                      onClick={() => grp.ids.forEach((id) => onRemoveEntity(id))}
                      className="w-5 h-5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors cursor-pointer"
                      title="Permanently remove all instances of this highlight"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
