'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { Sidebar } from '../components/Sidebar';
import { TopBar } from '../components/TopBar';
import { DocumentHeader } from '../components/DocumentHeader';
import { IntakeScreen } from '../components/IntakeScreen';
import { GateBanner } from '../components/GateBanner';
import { SideBySideReview } from '../components/SideBySideReview';
import { RedactedOnlyView } from '../components/RedactedOnlyView';
import { AILegalStudio } from '../components/AILegalStudio';
import { AICopilotDrawer } from '../components/AICopilotDrawer';
import { EntityDatabaseTable } from '../components/EntityDatabaseTable';
import { NotesPanel } from '../components/NotesPanel';
import { ExportModal } from '../components/ExportModal';
import { GateState } from '../components/CustodyRail';
import { CustomAnnotationCategory, DocumentIR, DetectedEntity, GDPRCategory, LegalNote, PracticeArea } from '../lib/types';
import { compileProtectedDocument, generateTypedPlaceholder, inferGDPRCategory } from '../lib/restore';
import { detectPracticeArea } from '../lib/prompts';

const BACKEND_URL = process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

const DEFAULT_NOTES: LegalNote[] = [
  {
    id: 'note_init_1',
    title: 'Dispute Summary & Escrow Terms',
    content: 'Review ongoing commercial dispute and escrow settlement terms. Ensure SRA compliance undertakings are verified by the senior managing partner prior to any disbursement.',
    created_at: new Date().toLocaleDateString(),
    category: 'Strategy'
  },
  {
    id: 'note_init_2',
    title: 'Bank Facilities Verification',
    content: 'Verify sort code and client account details under UK MLR 2017 before executing settlement transfer.',
    created_at: new Date().toLocaleDateString(),
    category: 'Risk'
  }
];

export default function Home() {
  const [activeView, setActiveView] = useState<'intake' | 'review' | 'redacted_only' | 'ai' | 'notes' | 'database'>('intake');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState<boolean>(false);
  const [isCopilotOpen, setIsCopilotOpen] = useState<boolean>(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);

  const [docIR, setDocIR] = useState<DocumentIR | null>(null);
  const [entities, setEntities] = useState<DetectedEntity[]>([]);
  const [notes, setNotes] = useState<LegalNote[]>(DEFAULT_NOTES);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(DEFAULT_NOTES[0].id);

  const includeHidden = false;
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [currentProvider, setCurrentProvider] = useState<string>('demo');
  const [customCategories, setCustomCategories] = useState<CustomAnnotationCategory[]>([]);

  // Practice area: detected from the document; the lawyer can override it for this document only.
  const detectedPracticeArea = useMemo<PracticeArea>(
    () => (docIR?.blocks?.length ? detectPracticeArea(docIR.blocks.map((b) => b.text).join('\n')).practiceArea : 'general'),
    [docIR]
  );
  const [practiceAreaOverride, setPracticeAreaOverride] = useState<{ docId: string; area: PracticeArea } | null>(null);
  const practiceArea: PracticeArea =
    docIR && practiceAreaOverride?.docId === docIR.doc_id ? practiceAreaOverride.area : detectedPracticeArea;
  const handlePracticeAreaChange = (area: PracticeArea) => {
    if (docIR) setPracticeAreaOverride({ docId: docIR.doc_id, area });
  };

  const handleAddCustomCategory = (name: string, gdprCategory: GDPRCategory): CustomAnnotationCategory | null => {
    const clean = name.trim();
    if (!clean) return null;
    const typeKey = `CUSTOM:${clean.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'TAG'}`;
    const existing = customCategories.find((c) => c.typeKey === typeKey || c.name.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;
    const created: CustomAnnotationCategory = {
      id: `cat_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name: clean,
      typeKey,
      gdprCategory,
    };
    setCustomCategories((prev) => [...prev, created]);
    return created;
  };

  // Fail-safe gate state. AI dispatch is only possible when gatePassed is true.
  const [unresolvedUncertain, setUnresolvedUncertain] = useState<number>(0);
  const [resolvedUncertainKeys, setResolvedUncertainKeys] = useState<Set<string>>(new Set());

  const gateStatus = docIR?.report.status;
  const gateBlocked = !docIR || gateStatus === 'BLOCKED';
  const gatePassed = !gateBlocked && unresolvedUncertain === 0;
  const gateReason = gateBlocked
    ? 'This document is blocked at intake and cannot be sent to an AI provider.'
    : unresolvedUncertain > 0
      ? `Confirm or dismiss ${unresolvedUncertain} uncertain item(s) in the review screen first.`
      : null;

  // Single entry point for navigation: the AI view is only reachable once the gate has passed.
  const selectView = (v: typeof activeView) => {
    if (v === 'ai' && !gatePassed) {
      setErrorMessage(gateReason || 'Complete the review before using AI.');
      setActiveView(docIR ? 'review' : 'intake');
      return;
    }
    setActiveView(v);
  };

  // Load notes from localStorage on mount. This must run after hydration (localStorage is browser-only),
  // so the one-off setState here is intended.
  useEffect(() => {
    try {
      const saved = localStorage.getItem('project_legal_notes');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate from browser storage once
          setNotes(parsed);
          setActiveNoteId(parsed[0].id);
        }
      }
    } catch {
      // Ignore localStorage errors
    }
  }, []);

  // Sync notes to localStorage
  const saveNotes = (updated: LegalNote[]) => {
    setNotes(updated);
    try {
      localStorage.setItem('project_legal_notes', JSON.stringify(updated));
    } catch {
      // Ignore
    }
  };

  // Reset to Intake
  const handleReset = () => {
    setActiveView('intake');
    setDocIR(null);
    setEntities([]);
    setUnresolvedUncertain(0);
    setErrorMessage(null);
  };

  // File Upload Handler
  const handleFileUpload = async (file: File) => {
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const res = await fetch(`${BACKEND_URL}/api/documents/upload`, {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.detail || `Server error (${res.status})`);
      }

      const data = await res.json();
      setDocIR(data.ir);
      setEntities(data.detection.entities || []);
      setUnresolvedUncertain(0);
      setResolvedUncertainKeys(new Set());
      setActiveView('review');
    } catch (caught: unknown) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      setErrorMessage(`The document couldn't be scanned: ${err.message}. Check the gateway server is running at ${BACKEND_URL}, then try again.`);
    } finally {
      setIsLoading(false);
    }
  };

  // 1-Click Synthetic Case Load
  const handleSyntheticLoad = async (content: string) => {
    const syntheticFile = new File([content], 'Commercial_Dispute_Memo.txt', {
      type: 'text/plain',
    });
    await handleFileUpload(syntheticFile);
  };

  // Toggle Highlight / Unhighlight
  const handleToggleEntity = (entityId: string) => {
    setEntities((prev) =>
      prev.map((e) => (e.id === entityId ? { ...e, is_active: !e.is_active } : e))
    );
  };

  // Permanently Remove an Entity
  const handleRemoveEntity = (entityId: string) => {
    setEntities((prev) => prev.filter((e) => e.id !== entityId));
  };

  // Reclassify existing entity/group to a different type & GDPR category
  const handleUpdateEntityCategory = (
    entityIds: string[],
    entityType: string,
    gdprCategoryOverride?: GDPRCategory
  ) => {
    if (entityIds.length === 0) return;
    const idSet = new Set(entityIds);
    const matchedCustom = customCategories.find((c) => c.typeKey === entityType);
    const resolvedGdprCategory =
      gdprCategoryOverride || matchedCustom?.gdprCategory || inferGDPRCategory(entityType);

    setEntities((prev) => {
      const remaining = prev.filter((e) => !idSet.has(e.id));
      const nextPlaceholder = generateTypedPlaceholder(entityType, remaining);
      return prev.map((e) =>
        idSet.has(e.id)
          ? {
              ...e,
              type: entityType,
              placeholder: nextPlaceholder,
              gdpr_category: resolvedGdprCategory,
              is_active: true,
              tier: 'manual',
            }
          : e
      );
    });
  };

  // Manual Highlighting (Text selection or custom term input)
  const handleAddManualEntity = (
    term: string,
    targetBlockId?: string,
    entityType: string = 'PERSON',
    annotation?: string,
    gdprCategoryOverride?: GDPRCategory
  ) => {
    if (!docIR || !term.trim()) return;

    const cleanTerm = term.trim();
    const newEntities: DetectedEntity[] = [];
    const nextPlaceholder = generateTypedPlaceholder(entityType, entities);
    const matchedCustom = customCategories.find((c) => c.typeKey === entityType);
    const resolvedGdprCategory = gdprCategoryOverride || matchedCustom?.gdprCategory || inferGDPRCategory(entityType);

    const blocksToSearch = targetBlockId
      ? docIR.blocks.filter((b) => b.id === targetBlockId)
      : docIR.blocks;

    blocksToSearch.forEach((block) => {
      const text = block.text;
      let startIdx = text.toLowerCase().indexOf(cleanTerm.toLowerCase());

      const updatedIds: string[] = [];

      while (startIdx !== -1) {
        const endIdx = startIdx + cleanTerm.length;
        const matchedSubstring = text.substring(startIdx, endIdx);

        const existing = entities.find(
          (e) => e.block_id === block.id && e.start === startIdx && e.end === endIdx
        );

        if (existing) {
          updatedIds.push(existing.id);
        } else {
          newEntities.push({
            id: `ent_manual_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            block_id: block.id,
            start: startIdx,
            end: endIdx,
            text: matchedSubstring,
            type: entityType,
            placeholder: nextPlaceholder,
            confidence: 1.0,
            is_active: true,
            is_manual: true,
            tier: 'manual',
            gdpr_category: resolvedGdprCategory,
            surface_forms: [matchedSubstring],
            ...(annotation?.trim() ? { annotation: annotation.trim() } : {}),
          });
        }

        startIdx = text.toLowerCase().indexOf(cleanTerm.toLowerCase(), endIdx);
      }

      if (updatedIds.length > 0) {
        const idSet = new Set(updatedIds);
        setEntities((prev) =>
          prev.map((e) =>
            idSet.has(e.id)
              ? {
                  ...e,
                  type: entityType,
                  placeholder: nextPlaceholder,
                  gdpr_category: resolvedGdprCategory,
                  is_active: true,
                  tier: 'manual',
                  ...(annotation?.trim() ? { annotation: annotation.trim() } : {}),
                }
              : e
          )
        );
      }
    });

    if (newEntities.length > 0) {
      setEntities((prev) => [...prev, ...newEntities]);
    }
  };

  // AI Prompt Execution
  const handleExecutePrompt = async (
    tier: 'demo' | 'standard' | 'private',
    prompt: string,
    backendName?: string,
    practiceAreaOverrideForRequest?: PracticeArea
  ): Promise<{ summary: string; inbound_warnings: string[]; display_location?: string }> => {
    if (!docIR) throw new Error('No document loaded.');
    if (!gatePassed) throw new Error(gateReason || 'Complete the review before using AI.');
    setCurrentProvider(backendName || tier);
    setIsLoading(true);
    const activeArea = practiceAreaOverrideForRequest ?? practiceArea;

    try {
      const compiledProtectedText = compileProtectedDocument(
        docIR.blocks,
        entities,
        includeHidden
      );

      const res = await fetch(`${BACKEND_URL}/api/llm/summarize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tier,
          backend_name: backendName,
          protected_text: compiledProtectedText,
          instructions: prompt,
          practice_area: activeArea !== 'general' ? activeArea : undefined,
          active_entities: entities.filter((e) => e.is_active),
        }),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.detail || `AI Inference error (${res.status})`);
      }

      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error || 'AI execution failed');
      }

      return {
        summary: data.summary,
        inbound_warnings: data.inbound_warnings || [],
        display_location: data.display_location,
      };
    } finally {
      setIsLoading(false);
    }
  };

  // Notes Handlers
  const handleAddNote = (newNoteData: Omit<LegalNote, 'id' | 'created_at'>) => {
    const newNote: LegalNote = {
      id: `note_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      title: newNoteData.title,
      content: newNoteData.content,
      category: newNoteData.category || 'General',
      created_at: new Date().toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }),
    };
    saveNotes([newNote, ...notes]);
    setActiveNoteId(newNote.id);
  };

  const handleUpdateNote = (id: string, updated: Partial<LegalNote>) => {
    saveNotes(notes.map((n) => (n.id === id ? { ...n, ...updated } : n)));
  };

  const handleDeleteNote = (id: string) => {
    const remaining = notes.filter((n) => n.id !== id);
    saveNotes(remaining);
    if (activeNoteId === id) {
      setActiveNoteId(remaining.length > 0 ? remaining[0].id : null);
    }
  };

  // Open unified Export / Save Protected Copy modal (Word, PDF, TXT)
  const handleSaveDocument = () => {
    if (!docIR) return;
    setIsExportModalOpen(true);
  };

  // Quick In-Line Note Creation (without navigating away)
  const handleQuickAddNote = (title: string, content: string) => {
    handleAddNote({ title, content, category: 'General' });
    setToastMessage(`Note "${title}" saved to case notes.`);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Privacy state shown on the custody rail, sidebar and drawer. Derived from the same gate as gatePassed.
  const gateState: GateState = gateBlocked ? 'blocked' : gatePassed ? 'clear' : 'review';

  // Below the lg breakpoint the sidebar is an overlay with its own open state (closed by default).
  const isSmallScreen = () => window.matchMedia('(max-width: 1023px)').matches;
  const toggleSidebar = () => (isSmallScreen() ? setIsMobileNavOpen((o) => !o) : setIsSidebarOpen((o) => !o));
  const navigate = (v: typeof activeView) => {
    selectView(v);
    setIsMobileNavOpen(false);
  };

  const showIntake = activeView === 'intake' || (!docIR && activeView !== 'notes');
  const VIEW_COPY: Record<string, { title: string; description: string }> = {
    review: {
      title: 'Review detections',
      description: 'Check what the scan found. Everything highlighted is masked before the document can leave the firm.',
    },
    redacted_only: {
      title: 'Check the protected copy',
      description: 'Read the masked version end to end. This is the only text an AI provider will see.',
    },
    ai: {
      title: 'Ask AI',
      description: 'Questions and answers use placeholders. Names are restored in this browser and nowhere else.',
    },
    database: {
      title: 'Detected items',
      description: 'Every item found or added, the placeholder it becomes, and whether it is masked.',
    },
  };

  return (
    <div className="flex h-dvh overflow-hidden bg-vellum text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-brand focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      <Sidebar
        activeView={activeView}
        onSelectView={navigate}
        hasDocument={!!docIR}
        aiLocked={!gatePassed}
        documentName={docIR?.source.filename}
        notes={notes}
        activeNoteId={activeNoteId}
        onSelectNote={(noteId) => {
          setActiveNoteId(noteId);
          navigate('notes');
        }}
        onNewNote={() => {
          handleAddNote({ title: 'Untitled note', content: '', category: 'General' });
          navigate('notes');
        }}
        onNewIntake={handleReset}
        isOpen={isSidebarOpen}
        isMobileOpen={isMobileNavOpen}
        onToggleOpen={toggleSidebar}
        entitiesCount={entities.length}
        activeEntitiesCount={entities.filter((e) => e.is_active).length}
        provider={currentProvider}
        gateState={gateState}
      />

      <div className="flex h-dvh min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={toggleSidebar}
          documentName={docIR?.source.filename}
          activeView={showIntake ? 'intake' : activeView}
          onOpenAICopilot={() => setIsCopilotOpen(!isCopilotOpen)}
          isCopilotOpen={isCopilotOpen}
          onOpenExportModal={() => setIsExportModalOpen(true)}
          onSaveDocument={handleSaveDocument}
          onNewIntake={handleReset}
          hasDocument={!!docIR}
        />

        <main id="main" tabIndex={-1} className="flex-1 overflow-y-auto focus:outline-none">
          <div className="mx-auto w-full max-w-[1400px] space-y-5 px-4 py-6 sm:px-6 lg:py-8">
            {toastMessage && (
              <div role="status" className="flex items-center justify-between gap-4 rounded-md border border-seal-line bg-seal-tint px-4 py-2.5 text-sm text-seal-strong">
                <span>{toastMessage}</span>
                <button type="button" onClick={() => setToastMessage(null)} className="font-medium underline underline-offset-2 cursor-pointer">
                  Dismiss
                </button>
              </div>
            )}

            {errorMessage && (
              <div role="alert" className="flex items-start justify-between gap-4 rounded-md border border-danger-line bg-danger-tint px-4 py-3 text-sm text-danger">
                <span>{errorMessage}</span>
                <button type="button" onClick={() => setErrorMessage(null)} className="shrink-0 font-medium underline underline-offset-2 cursor-pointer">
                  Dismiss
                </button>
              </div>
            )}

            {showIntake && (
              <IntakeScreen onFileUpload={handleFileUpload} onSyntheticLoad={handleSyntheticLoad} isLoading={isLoading} />
            )}

            {activeView === 'notes' && (
              <>
                <div className="max-w-[70ch]">
                  <h1 className="font-serif text-2xl font-semibold text-ink sm:text-[1.75rem]">Case notes</h1>
                  <p className="mt-1 text-[15px] text-muted">Kept in this browser only. Nothing here is sent to the server.</p>
                </div>
                <NotesPanel
                  notes={notes}
                  onAddNote={handleAddNote}
                  onUpdateNote={handleUpdateNote}
                  onDeleteNote={handleDeleteNote}
                  activeNoteId={activeNoteId}
                  onSelectNote={setActiveNoteId}
                />
              </>
            )}

            {docIR && !showIntake && activeView !== 'notes' && (
              <>
                <DocumentHeader
                  docIR={docIR}
                  entities={entities}
                  activeView={activeView}
                  title={VIEW_COPY[activeView]?.title ?? docIR.source.filename}
                  description={VIEW_COPY[activeView]?.description ?? ''}
                />

                {/* Intake gate notice sits above the workspace */}
                <GateBanner report={docIR.report} />

                {activeView === 'review' && (
                  <SideBySideReview
                    blocks={docIR.blocks}
                    entities={entities}
                    onToggleEntity={handleToggleEntity}
                    onAddManualEntity={handleAddManualEntity}
                    onUpdateEntityCategory={handleUpdateEntityCategory}
                    onRemoveEntity={handleRemoveEntity}
                    customCategories={customCategories}
                    onAddCustomCategory={handleAddCustomCategory}
                    includeHidden={includeHidden}
                    onProceedToRedacted={() => selectView('redacted_only')}
                    onProceedToAI={() => selectView('ai')}
                    onUnresolvedUncertainChange={setUnresolvedUncertain}
                    resolvedUncertainKeys={resolvedUncertainKeys}
                    onResolveUncertainKey={(key) => setResolvedUncertainKeys((prev) => new Set([...prev, key]))}
                    onSaveDocument={handleSaveDocument}
                    onAddQuickNote={handleQuickAddNote}
                  />
                )}

                {activeView === 'redacted_only' && (
                  <RedactedOnlyView
                    docId={docIR.doc_id}
                    blocks={docIR.blocks}
                    entities={entities}
                    notes={notes}
                    includeHidden={includeHidden}
                    documentName={docIR.source.filename}
                    onProceedToAI={() => selectView('ai')}
                    onBackToReview={() => selectView('review')}
                    onSaveDocument={handleSaveDocument}
                    aiLocked={!gatePassed}
                    gateReason={gateReason}
                  />
                )}

                {activeView === 'ai' && (
                  <AILegalStudio
                    blocks={docIR.blocks}
                    entities={entities}
                    includeHidden={includeHidden}
                    practiceArea={practiceArea}
                    detectedPracticeArea={detectedPracticeArea}
                    onPracticeAreaChange={handlePracticeAreaChange}
                    onExecutePrompt={handleExecutePrompt}
                    onAddToNotes={(title, content, category) => {
                      handleAddNote({ title, content, category });
                      setActiveView('notes');
                    }}
                    isLoading={isLoading}
                  />
                )}

                {activeView === 'database' && (
                  <EntityDatabaseTable
                    entities={entities}
                    customCategories={customCategories}
                    onToggleEntity={handleToggleEntity}
                    onRemoveEntity={handleRemoveEntity}
                    onAddManualEntity={handleAddManualEntity}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>

      <AICopilotDrawer
        isOpen={isCopilotOpen}
        onClose={() => setIsCopilotOpen(false)}
        practiceArea={practiceArea}
        detectedPracticeArea={detectedPracticeArea}
        onPracticeAreaChange={handlePracticeAreaChange}
        onExecutePrompt={handleExecutePrompt}
        onAddToNotes={(title, content, category) => {
          handleAddNote({ title, content, category });
          setIsCopilotOpen(false);
          setActiveView('notes');
        }}
        isLoading={isLoading}
        entities={entities}
        aiLocked={!gatePassed}
        lockedReason={gateReason}
      />

      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        docId={docIR?.doc_id}
        documentName={docIR?.source.filename}
        blocks={docIR?.blocks || []}
        entities={entities}
        notes={notes}
        includeHidden={includeHidden}
      />
    </div>
  );
}
