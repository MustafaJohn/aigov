'use client';

import React from 'react';
import { Check, ShieldAlert, ShieldX } from 'lucide-react';
import { ParseReport } from '../lib/types';
import { Button } from './ui';

interface GateBannerProps {
  report: ParseReport;
  /** True once the lawyer has confirmed they read the intake warnings. Required before AI dispatch. */
  acknowledged?: boolean;
  onAcknowledge?: () => void;
}

export const GateBanner: React.FC<GateBannerProps> = ({ report, acknowledged = false, onAcknowledge }) => {
  // A cleanly ready document needs no banner.
  if (report.status === 'READY') return null;

  if (report.status === 'BLOCKED') {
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
  }

  if (report.status === 'READY_WITH_WARNINGS' && report.warnings.length > 0) {
    return (
      <section
        aria-labelledby="intake-notices"
        className={
          acknowledged
            ? 'rounded-lg border border-line bg-surface p-4'
            : 'rounded-lg border border-caution-line bg-caution-tint p-4'
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex gap-3">
            {acknowledged ? (
              <Check aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-seal" />
            ) : (
              <ShieldAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-caution" />
            )}
            <div>
              <h2 id="intake-notices" className="text-[15px] font-semibold text-ink">
                {acknowledged
                  ? `${report.warnings.length} intake notice${report.warnings.length === 1 ? '' : 's'} confirmed`
                  : `Read ${report.warnings.length} intake notice${report.warnings.length === 1 ? '' : 's'} before using AI`}
              </h2>
              <p className="text-sm text-muted">{report.summary}</p>
            </div>
          </div>
          {!acknowledged && onAcknowledge && (
            <Button size="sm" variant="secondary" icon={<Check className="h-4 w-4 text-seal" />} onClick={onAcknowledge}>
              I&rsquo;ve read these
            </Button>
          )}
        </div>
        <ul className="mt-3 list-disc space-y-1 pl-12 text-sm text-ink marker:text-faint">
          {report.warnings.map((w, idx) => (
            <li key={idx}>{w}</li>
          ))}
        </ul>
      </section>
    );
  }

  return null;
};
