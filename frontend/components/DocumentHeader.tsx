'use client';

import React from 'react';
import { DocumentIR, DetectedEntity } from '../lib/types';
import { View } from './ui';

interface DocumentHeaderProps {
  docIR?: DocumentIR | null;
  entities: DetectedEntity[];
  activeView: View;
  title: string;
  description: string;
}

/** Page heading for every document view: what you're looking at and the document's vital signs. */
export const DocumentHeader: React.FC<DocumentHeaderProps> = ({ docIR, entities, title, description }) => {
  if (!docIR) return null;

  const activeCount = entities.filter((e) => e.is_active).length;
  const formatLabel = docIR.source.format === 'unknown' ? 'File' : docIR.source.format.toUpperCase();

  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
      <div className="min-w-0 max-w-[70ch]">
        <h1 className="font-serif text-2xl font-semibold text-ink sm:text-[1.75rem]">{title}</h1>
        <p className="mt-1 text-[15px] text-muted">{description}</p>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <div className="flex gap-1.5">
          <dt className="text-muted">Format</dt>
          <dd className="font-medium text-ink">{formatLabel}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-muted">Sections</dt>
          <dd className="font-medium tabular-nums text-ink">{docIR.blocks.length}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-muted">Masked</dt>
          <dd className="font-medium tabular-nums text-seal-strong">
            {activeCount} of {entities.length}
          </dd>
        </div>
      </dl>
    </div>
  );
};
