'use client';

import React from 'react';
import { ShieldX } from 'lucide-react';
import { ParseReport } from '../lib/types';

interface GateBannerProps {
  report: ParseReport;
}

export const GateBanner: React.FC<GateBannerProps> = ({ report }) => {
  if (report.status !== 'BLOCKED') return null;

  return (
    <div role="alert" className="flex gap-3 rounded-lg border border-danger-line bg-danger-tint p-4">
      <ShieldX aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
      <div className="space-y-1">
        <h2 className="text-[15px] font-semibold text-danger">This document can&rsquo;t be sent to AI</h2>
        <p className="text-sm text-ink">{report.summary}</p>
        <p className="text-sm text-muted">
          {report.gate_reason || 'It could not be processed reliably, so AI access is blocked.'} You can still review it
          and download the protected copy.
        </p>
      </div>
    </div>
  );
};
