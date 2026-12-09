'use client';

import React from 'react';
import { Check, AlertCircle, XCircle } from 'lucide-react';
import { ParseReport } from '../lib/types';

interface GateBannerProps {
  report: ParseReport;
  /** True once the lawyer has confirmed they read the intake warnings. Required before AI dispatch. */
  acknowledged?: boolean;
  onAcknowledge?: () => void;
}

export const GateBanner: React.FC<GateBannerProps> = ({ report, acknowledged = false, onAcknowledge }) => {
  // If the document is cleanly ready with no warnings, do not render any redundant banners.
  if (report.status === 'READY') {
    return null;
  }

  // Handle Blocked documents
  if (report.status === 'BLOCKED') {
    return (
      <div className="bg-rose-50/90 border border-rose-200 rounded-xl p-4 text-rose-950 shadow-2xs space-y-1.5 my-2">
        <div className="flex items-center space-x-2.5">
          <XCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <h3 className="text-xs font-semibold text-rose-950 tracking-tight">
            Document Ingestion Blocked: {report.summary}
          </h3>
        </div>
        <p className="text-xs text-rose-800 pl-6 leading-relaxed">
          {report.gate_reason || 'This document could not be processed due to formatting or structural restrictions.'}
        </p>
      </div>
    );
  }

  // Handle Ready with Warnings (scanned pages, metadata entries, interactive form fields)
  if (report.status === 'READY_WITH_WARNINGS' && report.warnings.length > 0) {
    return (
      <div
        className={`rounded-xl p-4 shadow-sm space-y-2.5 my-3 transition-all ${
          acknowledged
            ? 'bg-emerald-50/60 border border-emerald-200'
            : 'bg-amber-50 border-2 border-amber-400'
        }`}
      >
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center space-x-2">
            <AlertCircle
              className={`w-4 h-4 flex-shrink-0 ${
                acknowledged ? 'text-emerald-600' : 'text-amber-700'
              }`}
            />
            <span
              className={`text-xs font-bold ${
                acknowledged ? 'text-emerald-950' : 'text-amber-950'
              }`}
            >
              Intake Observations ({report.warnings.length})
            </span>
            <span className="text-[11px] text-slate-400 hidden sm:inline">•</span>
            <span
              className={`text-[11px] ${
                acknowledged ? 'text-emerald-800' : 'text-amber-900'
              }`}
            >
              {report.summary}
            </span>
          </div>

          <div>
            {acknowledged ? (
              <span className="inline-flex items-center space-x-1 text-[11px] font-medium text-emerald-700 bg-white border border-emerald-200 px-2.5 py-0.5 rounded-md">
                <Check className="w-3 h-3 text-emerald-600" />
                <span>Acknowledged</span>
              </span>
            ) : (
              <span className="inline-flex items-center text-[11px] font-bold text-amber-950 bg-amber-200/80 border border-amber-400 px-2.5 py-0.5 rounded-full">
                Action Required · AI Locked
              </span>
            )}
          </div>
        </div>

        <div
          className={`text-xs pl-6 space-y-1 ${
            acknowledged ? 'text-emerald-900' : 'text-amber-950'
          }`}
        >
          {report.warnings.map((w, idx) => (
            <div key={idx} className="flex items-start space-x-1.5">
              <span className="opacity-60 select-none">•</span>
              <span>{w}</span>
            </div>
          ))}
        </div>

        {!acknowledged && onAcknowledge && (
          <div className="pl-6 pt-1.5 flex flex-wrap items-center justify-between gap-3 border-t border-amber-200/80">
            <p className="text-[11px] font-medium text-amber-900">
              Please review the observations above and acknowledge to unlock AI Legal Studio.
            </p>
            <button
              type="button"
              onClick={onAcknowledge}
              className="text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 border border-amber-700 px-4 py-2 rounded-lg transition-colors cursor-pointer shadow-xs inline-flex items-center space-x-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              <span>I Have Reviewed &amp; Acknowledge Observations</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  return null;
};
