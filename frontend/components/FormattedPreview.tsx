'use client';

import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Block, DetectedEntity } from '../lib/types';
import { fetchFormattedPreview } from '../lib/restore';

interface FormattedPreviewProps {
  docId?: string;
  documentName?: string;
  blocks: Block[];
  entities: DetectedEntity[];
  includeHidden?: boolean;
  className?: string;
}

export const FormattedPreview: React.FC<FormattedPreviewProps> = ({
  docId,
  documentName = 'document',
  blocks,
  entities,
  includeHidden = false,
  className = 'h-[72vh] w-full rounded-lg border border-line bg-surface shadow-raise',
}) => {
  const [preview, setPreview] = useState<{ kind: 'pdf'; url: string } | { kind: 'html'; html: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loading = !preview && !error;

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    fetchFormattedPreview({
      docId,
      filename: documentName,
      redactionMode: 'restorable',
      includeHidden,
      blocks,
      entities,
    })
      .then((res) => {
        if (cancelled) return;
        setError(null);
        if (res.kind === 'pdf') {
          objectUrl = URL.createObjectURL(res.blob);
          setPreview({ kind: 'pdf', url: objectUrl });
        } else {
          setPreview({ kind: 'html', html: res.html });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPreview(null);
        setError((err instanceof Error && err.message) || 'Could not load formatted preview.');
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [docId, documentName, blocks, entities, includeHidden]);

  if (loading) {
    return (
      <div className="flex h-[68vh] items-center justify-center gap-2 text-sm text-muted">
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
        Rendering formatted preview…
      </div>
    );
  }

  if (error) {
    return (
      <p role="alert" className="p-4 text-sm text-danger">
        {error}
      </p>
    );
  }

  if (!preview) return null;

  if (preview.kind === 'pdf') {
    return <iframe src={preview.url} title={`Formatted preview of ${documentName}`} className={className} />;
  }

  return <iframe srcDoc={preview.html} sandbox="" title={`Formatted preview of ${documentName}`} className={className} />;
};
