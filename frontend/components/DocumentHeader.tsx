'use client';

import React from 'react';

interface DocumentHeaderProps {
  title: string;
  description: string;
}

/** Page heading for every document view. */
export const DocumentHeader: React.FC<DocumentHeaderProps> = ({ title, description }) => {
  return (
    <div className="min-w-0 max-w-[72ch]">
      <h1 className="font-serif text-2xl font-semibold tracking-tight text-ink sm:text-[1.625rem]">{title}</h1>
      {description && <p className="mt-1 text-sm text-muted">{description}</p>}
    </div>
  );
};
