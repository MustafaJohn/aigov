'use client';

import React from 'react';
import { Download, FilePlus2, MessageSquareText, PanelLeft, Save } from 'lucide-react';
import { Button, IconButton } from './ui';

interface TopBarProps {
  isSidebarOpen: boolean;
  onToggleSidebar: () => void;
  documentName?: string;
  activeView: string;
  onOpenAICopilot: () => void;
  isCopilotOpen: boolean;
  onOpenExportModal: () => void;
  onSaveDocument?: () => void;
  onNewIntake: () => void;
  hasDocument: boolean;
}

const VIEW_LABEL: Record<string, string> = {
  intake: 'Upload',
  review: 'Review detections',
  redacted_only: 'Protected copy',
  ai: 'Ask AI',
  database: 'Detected items',
  notes: 'Case notes',
};

export const TopBar: React.FC<TopBarProps> = ({
  isSidebarOpen,
  onToggleSidebar,
  documentName,
  activeView,
  onOpenAICopilot,
  isCopilotOpen,
  onOpenExportModal,
  onSaveDocument,
  onNewIntake,
  hasDocument,
}) => {
  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-3 sm:px-5">
      <div className="flex min-w-0 items-center gap-2">
        <IconButton
          label="Show sidebar"
          onClick={onToggleSidebar}
          aria-controls="app-sidebar"
          className={isSidebarOpen ? 'lg:hidden' : undefined}
        >
          <PanelLeft className="h-4 w-4" />
        </IconButton>
        <nav aria-label="Breadcrumb" className="min-w-0">
          <ol className="flex min-w-0 items-center gap-1.5 text-sm">
            {documentName && (
              <li className="hidden min-w-0 items-center gap-1.5 sm:flex">
                <span className="max-w-[260px] truncate text-muted" title={documentName}>
                  {documentName}
                </span>
                <span aria-hidden="true" className="text-faint">
                  /
                </span>
              </li>
            )}
            <li aria-current="page" className="truncate font-semibold text-ink">
              {VIEW_LABEL[activeView] ?? 'Workspace'}
            </li>
          </ol>
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {hasDocument && (
          <>
            {onSaveDocument && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Save className="h-4 w-4" />}
                onClick={onSaveDocument}
                title="Download the protected copy (.txt)"
                className="max-md:hidden"
              >
                Save protected copy
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              icon={<Download className="h-4 w-4" />}
              onClick={onOpenExportModal}
              aria-haspopup="dialog"
            >
              <span className="hidden sm:inline">Export</span>
              <span className="sr-only sm:hidden">Export</span>
            </Button>
            <Button
              size="sm"
              variant={isCopilotOpen ? 'primary' : 'secondary'}
              icon={<MessageSquareText className="h-4 w-4" />}
              onClick={onOpenAICopilot}
              aria-expanded={isCopilotOpen}
              aria-controls="ai-drawer"
            >
              <span className="hidden sm:inline">Quick ask</span>
              <span className="sr-only sm:hidden">Quick ask</span>
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" icon={<FilePlus2 className="h-4 w-4" />} onClick={onNewIntake} title="Close this document and upload another">
          <span className="hidden lg:inline">New document</span>
          <span className="sr-only lg:hidden">New document</span>
        </Button>
      </div>
    </header>
  );
};
