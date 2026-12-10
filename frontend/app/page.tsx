'use client';

import React, { useState, useEffect } from 'react';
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
import { CustomAnnotationCategory, DocumentIR, DetectedEntity, GDPRCategory, LegalNote, PracticeArea } from '../lib/types';
import { compileProtectedDocument, generateTypedPlaceholder, inferGDPRCategory, downloadTextFile } from '../lib/restore';
import { detectPracticeArea } from '../lib/prompts';

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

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
  const [isCopilotOpen, setIsCopilotOpen] = useState<boolean>(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);

  const [docIR, setDocIR] = useState<DocumentIR | null>(null);
  const [entities, setEntities] = useState<DetectedEntity[]>([]);
  const [notes, setNotes] = useState<LegalNote[]>(DEFAULT_NOTES);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(DEFAULT_NOTES[0].id);

  const [includeHidden, setIncludeHidden] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [currentProvider, setCurrentProvider] = useState<string>('demo');
  const [practiceArea, setPracticeArea] = useState<PracticeArea>('general');
  const [detectedPracticeArea, setDetectedPracticeArea] = useState<PracticeArea>('general');
  const [customCategories, setCustomCategories] = useState<CustomAnnotationCategory[]>([]);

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

  useEffect(() => {
    if (!docIR?.blocks?.length) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- resets once per document load, not on every render
      setDetectedPracticeArea('general');
      setPracticeArea('general');
      return;
    }
    const text = docIR.blocks.map((b) => b.text).join('\n');
    const detected = detectPracticeArea(text);
    setDetectedPracticeArea(detected.practiceArea);
    setPracticeArea(detected.practiceArea);
  }, [docIR]);

  // Fail-safe gate state. AI dispatch is only possible when gatePassed is true.
  const [gateAcknowledged, setGateAcknowledged] = useState<boolean>(false);
  const [unresolvedUncertain, setUnresolvedUncertain] = useState<number>(0);
  const [resolvedUncertainKeys, setResolvedUncertainKeys] = useState<Set<string>>(new Set());

  const gateStatus = docIR?.report.status;
  const gateBlocked = !docIR || gateStatus === 'BLOCKED';
  const gateNeedsAck = gateStatus === 'READY_WITH_WARNINGS' && !gateAcknowledged;
  const gatePassed = !gateBlocked && !gateNeedsAck && unresolvedUncertain === 0;
  const gateReason = gateBlocked
    ? 'This document is blocked at intake and cannot be sent to an AI provider.'
    : gateNeedsAck
      ? 'Review the intake notices and confirm them before AI dispatch.'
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

  // Load notes from localStorage on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem('project_legal_notes');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration from localStorage on mount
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
    setGateAcknowledged(false);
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
      setGateAcknowledged(false);
      setUnresolvedUncertain(0);
      setResolvedUncertainKeys(new Set());
      setActiveView('review');
    } catch (err: unknown) {
      setErrorMessage(`Failed to intake document: ${(err instanceof Error ? err.message : String(err))}. Ensure backend is running on ${BACKEND_URL}.`);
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
    const resolvedGdprCategory =
      gdprCategoryOverride || matchedCustom?.gdprCategory || inferGDPRCategory(entityType);

    const blocksToSearch = targetBlockId
      ? docIR.blocks.filter((b) => b.id === targetBlockId)
      : docIR.blocks;

    blocksToSearch.forEach((block) => {
      const text = block.text;
      let startIdx = text.toLowerCase().indexOf(cleanTerm.toLowerCase());

      while (startIdx !== -1) {
        const endIdx = startIdx + cleanTerm.length;
        const matchedSubstring = text.substring(startIdx, endIdx);

        const alreadyExists = entities.some(
          (e) => e.block_id === block.id && e.start === startIdx && e.end === endIdx
        );

        if (!alreadyExists) {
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
    practiceAreaOverride?: PracticeArea
  ): Promise<{ summary: string; inbound_warnings: string[]; display_location?: string }> => {
    if (!docIR) throw new Error('No document loaded.');
    if (!gatePassed) throw new Error(gateReason || 'Complete the review before using AI.');
    setCurrentProvider(backendName || tier);
    setIsLoading(true);
    const activeArea = practiceAreaOverride ?? practiceArea;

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

  // 1-Click Save / Download Protected Document
  const handleSaveDocument = () => {
    if (!docIR) return;
    const compiled = compileProtectedDocument(docIR.blocks, entities, includeHidden);
    downloadTextFile(compiled, `protected-${docIR.source.filename || 'document'}.txt`);
    try {
      localStorage.setItem('project_legal_saved_doc', JSON.stringify({
        doc_id: docIR.doc_id,
        filename: docIR.source.filename,
        entitiesCount: entities.length,
        saved_at: new Date().toISOString()
      }));
    } catch {
      // Ignore
    }
    setToastMessage(`Document "${docIR.source.filename}" and its protection settings have been saved!`);
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Quick In-Line Note Creation (without navigating away)
  const handleQuickAddNote = (title: string, content: string) => {
    handleAddNote({ title, content, category: 'General' });
    setToastMessage(`Note "${title}" added to matter workspace!`);
    setTimeout(() => setToastMessage(null), 3000);
  };

  return (
    <div className="flex h-screen bg-white text-[#37352f] overflow-hidden font-sans">
      {/* 1. Left Collapsible Sidebar */}
      <Sidebar
        activeView={activeView}
        onSelectView={selectView}
        hasDocument={!!docIR}
        aiLocked={!gatePassed}
        documentName={docIR?.source.filename}
        notes={notes}
        activeNoteId={activeNoteId}
        onSelectNote={(noteId) => {
          setActiveNoteId(noteId);
          setActiveView('notes');
        }}
        onNewNote={() => {
          handleAddNote({ title: 'Untitled Page', content: '', category: 'General' });
          setActiveView('notes');
        }}
        onNewIntake={handleReset}
        isOpen={isSidebarOpen}
        onToggleOpen={() => setIsSidebarOpen(!isSidebarOpen)}
        entitiesCount={entities.length}
        activeEntitiesCount={entities.filter((e) => e.is_active).length}
        provider={currentProvider}
      />

      {/* 2. Main Workspace Canvas Area */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* Top Breadcrumb & Actions Bar */}
        <TopBar
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
          documentName={docIR?.source.filename}
          activeView={activeView}
          onOpenAICopilot={() => setIsCopilotOpen(!isCopilotOpen)}
          isCopilotOpen={isCopilotOpen}
          onOpenExportModal={() => setIsExportModalOpen(true)}
          onSaveDocument={handleSaveDocument}
          onNewIntake={handleReset}
          hasDocument={!!docIR}
        />

        {/* Scrollable Document Canvas */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-8 lg:px-12 py-6 bg-white">
          <div className="max-w-6xl mx-auto w-full space-y-4">
            {toastMessage && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl p-3 flex items-center justify-between shadow-2xs animate-in fade-in duration-150">
                <span className="font-medium">✓ {toastMessage}</span>
                <button
                  onClick={() => setToastMessage(null)}
                  className="text-emerald-700 font-bold hover:underline cursor-pointer ml-4"
                >
                  Dismiss
                </button>
              </div>
            )}

            {errorMessage && (
              <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl p-3 flex items-center justify-between shadow-2xs">
                <span>{errorMessage}</span>
                <button
                  onClick={() => setErrorMessage(null)}
                  className="text-rose-600 font-bold hover:underline cursor-pointer ml-4"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Document Intake View */}
            {(!docIR || activeView === 'intake') && (
              <IntakeScreen
                onFileUpload={handleFileUpload}
                onSyntheticLoad={handleSyntheticLoad}
                isLoading={isLoading}
              />
            )}

            {/* If Document Loaded: Render Document Properties Header */}
            {docIR && activeView !== 'intake' && (
              <>
                <DocumentHeader
                  docIR={docIR}
                  entities={entities}
                  activeView={activeView}
                  onSelectView={selectView}
                  aiLocked={!gatePassed}
                  notesCount={notes.length}
                />

                {docIR.report.status === 'BLOCKED' && (
                  <GateBanner
                    report={docIR.report}
                    acknowledged={gateAcknowledged}
                    onAcknowledge={() => setGateAcknowledged(true)}
                  />
                )}

                {/* View 1: Review & Redact Studio */}
                {activeView === 'review' && (
                  <SideBySideReview
                    blocks={docIR.blocks}
                    entities={entities}
                    onToggleEntity={handleToggleEntity}
                    onAddManualEntity={handleAddManualEntity}
                    onRemoveEntity={handleRemoveEntity}
                    customCategories={customCategories}
                    onAddCustomCategory={handleAddCustomCategory}
                    includeHidden={includeHidden}
                    onToggleIncludeHidden={() => setIncludeHidden(!includeHidden)}
                    onProceedToRedacted={() => selectView('redacted_only')}
                    onProceedToAI={() => selectView('ai')}
                    onUnresolvedUncertainChange={setUnresolvedUncertain}
                    resolvedUncertainKeys={resolvedUncertainKeys}
                    onResolveUncertainKey={(key) =>
                      setResolvedUncertainKeys((prev) => new Set([...prev, key]))
                    }
                    onSaveDocument={handleSaveDocument}
                    onAddQuickNote={handleQuickAddNote}
                  />
                )}

                {/* View 2: Redacted Document Inspection */}
                {activeView === 'redacted_only' && (
                  <RedactedOnlyView
                    blocks={docIR.blocks}
                    entities={entities}
                    notes={notes}
                    includeHidden={includeHidden}
                    documentName={docIR.source.filename}
                    onProceedToAI={() => selectView('ai')}
                    onBackToReview={() => selectView('review')}
                    aiLocked={!gatePassed}
                    gateReason={gateReason}
                  />
                )}

                {/* View 3: Full-Page AI Legal Studio */}
                {activeView === 'ai' && (
                  <AILegalStudio
                    blocks={docIR.blocks}
                    entities={entities}
                    includeHidden={includeHidden}
                    practiceArea={practiceArea}
                    detectedPracticeArea={detectedPracticeArea}
                    onPracticeAreaChange={setPracticeArea}
                    onExecutePrompt={handleExecutePrompt}
                    onAddToNotes={(title, content, category) => {
                      handleAddNote({ title, content, category });
                      setActiveView('notes');
                    }}
                    isLoading={isLoading}
                  />
                )}

                {/* View 4: Entity Database Table */}
                {activeView === 'database' && (
                  <EntityDatabaseTable
                    entities={entities}
                    customCategories={customCategories}
                    onToggleEntity={handleToggleEntity}
                    onRemoveEntity={handleRemoveEntity}
                    onAddManualEntity={handleAddManualEntity}
                  />
                )}

                {/* View 5: Notion Case Notes */}
                {activeView === 'notes' && (
                  <NotesPanel
                    notes={notes}
                    onAddNote={handleAddNote}
                    onUpdateNote={handleUpdateNote}
                    onDeleteNote={handleDeleteNote}
                  />
                )}

                {docIR.report.status !== 'BLOCKED' && (
                  <GateBanner
                    report={docIR.report}
                    acknowledged={gateAcknowledged}
                    onAcknowledge={() => setGateAcknowledged(true)}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* 3. Notion AI Copilot Slide-Over Drawer (Right Side) */}
      <AICopilotDrawer
        isOpen={isCopilotOpen}
        onClose={() => setIsCopilotOpen(false)}
        practiceArea={practiceArea}
        detectedPracticeArea={detectedPracticeArea}
        onPracticeAreaChange={setPracticeArea}
        onExecutePrompt={handleExecutePrompt}
        onAddToNotes={(title, content, category) => {
          handleAddNote({ title, content, category });
          setIsCopilotOpen(false);
          setActiveView('notes');
        }}
        isLoading={isLoading}
      />

      {/* 4. Export & Download Hub Modal */}
      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        documentName={docIR?.source.filename}
        blocks={docIR?.blocks || []}
        entities={entities}
        notes={notes}
        includeHidden={includeHidden}
      />
    </div>
  );
}
