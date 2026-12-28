'use client';

/**
 * Shared UI primitives for the Project Legal workspace.
 * Colours come from the privacy-state tokens in app/globals.css; see the comment there.
 */

import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { DetectedEntity, GDPRCategory } from '../lib/types';
import { GDPR_CATEGORY_META, getEntityGDPRCategory } from '../lib/restore';

export type View = 'intake' | 'review' | 'redacted_only' | 'ai' | 'notes' | 'database';
export type GateState = 'blocked' | 'review' | 'clear';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------ Buttons */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'seal' | 'danger';
type ButtonSize = 'sm' | 'md';

const VARIANT: Record<ButtonVariant, string> = {
  primary:
    'bg-brand text-white hover:bg-brand-hover border border-brand disabled:bg-line disabled:border-line disabled:text-muted',
  secondary:
    'bg-surface text-ink border border-line-strong hover:bg-vellum disabled:text-faint disabled:bg-surface',
  ghost: 'bg-transparent text-muted border border-transparent hover:bg-vellum hover:text-ink disabled:text-faint',
  seal: 'bg-seal text-white border border-seal hover:bg-seal-strong disabled:bg-line disabled:border-line disabled:text-muted',
  danger: 'bg-surface text-danger border border-danger-line hover:bg-danger-tint',
};

const SIZE: Record<ButtonSize, string> = {
  sm: 'h-8 px-2.5 text-[13px] gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, className, children, type = 'button', ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        'inline-flex items-center justify-center whitespace-nowrap rounded-md font-medium transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed',
        VARIANT[variant],
        SIZE[size],
        className
      )}
      {...rest}
    >
      {icon && <span aria-hidden="true" className="inline-flex shrink-0">{icon}</span>}
      {children}
    </button>
  );
});

/** Icon-only button. `label` is required so every icon control has an accessible name. */
export function IconButton({
  label,
  children,
  className,
  pressed,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; pressed?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={cx(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-vellum hover:text-ink cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ Status */

export type Tone = 'neutral' | 'seal' | 'exposed' | 'manual' | 'caution' | 'danger' | 'brand';

const TONE: Record<Tone, string> = {
  neutral: 'bg-vellum text-muted border-line',
  seal: 'bg-seal-tint text-seal-strong border-seal-line',
  exposed: 'bg-exposed-tint text-exposed border-exposed-line',
  manual: 'bg-manual-tint text-manual border-manual-line',
  caution: 'bg-caution-tint text-caution border-caution-line',
  danger: 'bg-danger-tint text-danger border-danger-line',
  brand: 'bg-brand-tint text-brand border-[#c5d3e6]',
};

export function Badge({
  tone = 'neutral',
  icon,
  children,
  className,
}: {
  tone?: Tone;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-sm border px-1.5 py-px text-xs font-medium leading-5 whitespace-nowrap',
        TONE[tone],
        className
      )}
    >
      {icon && <span aria-hidden="true" className="inline-flex">{icon}</span>}
      {children}
    </span>
  );
}

/** A masked placeholder such as [PERSON 1]: the visual unit of "safe to leave the firm". */
export function Token({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        'inline-block rounded-sm border border-seal-line bg-seal-tint px-1 font-mono text-[0.82em] font-medium leading-[1.55] text-seal-strong whitespace-nowrap',
        className
      )}
    >
      {children}
    </span>
  );
}

/** Matches every typed placeholder the detector emits, including multi-word types like [NI NUMBER 1]. */
export const PLACEHOLDER_PATTERN = /(\[[A-Z][A-Z_ ]*[A-Z](?:\s+\d+)?\])/g;

/** Renders protected text with each placeholder shown as a Token. Display only. */
export function ProtectedText({ text }: { text: string }) {
  const parts = text.split(PLACEHOLDER_PATTERN);
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? <Token key={idx}>{part}</Token> : <React.Fragment key={idx}>{part}</React.Fragment>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ Surfaces */

export function Panel({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  as: Tag = 'section',
  titleId,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  as?: 'section' | 'div' | 'aside';
  titleId?: string;
}) {
  return (
    <Tag
      aria-labelledby={title && titleId ? titleId : undefined}
      className={cx('flex flex-col rounded-lg border border-line bg-surface shadow-raise', className)}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {title && (
              <h2 id={titleId} className="text-[15px] font-semibold text-ink">
                {title}
              </h2>
            )}
            {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx('min-h-0 flex-1', bodyClassName)}>{children}</div>
    </Tag>
  );
}

/** Two-option or three-option segmented switch with proper radio-group semantics. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  size = 'sm',
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; icon?: React.ReactNode }>;
  onChange: (v: T) => void;
  size?: 'sm' | 'xs';
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-line bg-vellum p-0.5">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={cx(
              'inline-flex items-center gap-1.5 rounded-[5px] font-medium transition-colors cursor-pointer',
              size === 'sm' ? 'h-7 px-2.5 text-[13px]' : 'h-6 px-2 text-xs',
              active ? 'bg-surface text-ink shadow-raise' : 'text-muted hover:text-ink'
            )}
          >
            {opt.icon && <span aria-hidden="true">{opt.icon}</span>}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ Dialog */

/**
 * Modal dialog: focus moves in on open, Tab stays inside, Escape closes, focus returns to the opener.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'md' | 'lg';
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = React.useId();
  const descId = React.useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const focusables = () =>
      Array.from(
        node?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      );
    (focusables()[1] ?? focusables()[0])?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/45 p-0 sm:items-center sm:p-4" onMouseDown={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        onMouseDown={(e) => e.stopPropagation()}
        className={cx(
          'flex max-h-[92dvh] w-full flex-col rounded-t-lg border border-line bg-surface shadow-float sm:rounded-lg',
          size === 'md' ? 'sm:max-w-md' : 'sm:max-w-xl'
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 id={titleId} className="text-base font-semibold text-ink">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-0.5 text-[13px] text-muted">
                {description}
              </p>
            )}
          </div>
          <IconButton label="Close" onClick={onClose} className="-mr-1.5 -mt-1">
            <X className="h-4 w-4" />
          </IconButton>
        </header>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Form bits */

export const inputClass =
  'rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-faint transition-colors hover:border-faint focus-visible:border-brand disabled:bg-vellum disabled:text-muted';

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-ink">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** Human-readable label for a detector entity type such as UK_POSTCODE. */
export function typeLabel(type: string): string {
  const special: Record<string, string> = {
    ORGANISATION: 'Organisation',
    ORG: 'Organisation',
    NI_NUMBER: 'NI number',
    UK_POSTCODE: 'Postcode',
    MATTER_REF: 'Matter ref',
    SORT_CODE: 'Sort code',
    ACCOUNT_NUMBER: 'Account no.',
    IBAN: 'IBAN',
    SWIFT_BIC: 'SWIFT / BIC',
    ROUTING_CODE: 'Routing / IFSC / BSB',
    MRZ: 'Machine readable zone',
    DATE_OF_BIRTH: 'Date of birth',
    DOCUMENT_DATE: 'Document date',
    PASSPORT: 'Passport no.',
    DRIVING_LICENCE: 'Driving licence',
    CREDIT_CARD: 'Card number',
    VEHICLE_REG: 'Vehicle reg',
    ONLINE_ID: 'Online ID',
    LOCATION_COORDS: 'Coordinates',
    REFERENCE: 'ID / Reference',
    PHYSICAL_ADDRESS: 'Address',
    MONEY: 'Amount',
    MONETARY_AMOUNT: 'Amount',
    HEALTH_DATA: 'Health',
    OPINION_ALLEGATION: 'Opinion',
    PERSONAL_ATTRIBUTE: 'Personal attribute',
    INDIRECT_IDENTIFIER: 'Indirect identifier',
    COMPANY_REG_NUMBER: 'Company no.',
    COMPANY_VALUATION: 'Valuation',
    BUSINESS_INFO: 'Business info',
    SPECIAL_CATEGORY: 'Special category',
    CRIMINAL_DATA: 'Criminal record',
    BIOMETRIC_GENETIC: 'Biometric',
    CUSTOM: 'Custom',
  };
  if (special[type]) return special[type];
  if (/^CUSTOM:/i.test(type)) {
    const name = type.replace(/^CUSTOM:/i, '').replace(/_/g, ' ').trim().toLowerCase();
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Custom';
  }
  const words = type.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Types a solicitor can assign when adding an item by hand. */
export const MANUAL_TYPES: Array<{ type: string; label: string }> = [
  { type: 'PERSON', label: 'Person' },
  { type: 'ORGANISATION', label: 'Organisation' },
  { type: 'DATE_OF_BIRTH', label: 'Date of birth' },
  { type: 'REFERENCE', label: 'ID / Reference' },
  { type: 'ACCOUNT_NUMBER', label: 'Account no.' },
  { type: 'IBAN', label: 'IBAN' },
  { type: 'SWIFT_BIC', label: 'SWIFT / BIC' },
  { type: 'SORT_CODE', label: 'Sort code' },
  { type: 'PASSPORT', label: 'Passport no.' },
  { type: 'DRIVING_LICENCE', label: 'Driving licence' },
  { type: 'NI_NUMBER', label: 'NI number' },
  { type: 'HEALTH_DATA', label: 'Health records' },
  { type: 'CRIMINAL_DATA', label: 'Criminal background' },
  { type: 'OPINION_ALLEGATION', label: 'Opinion' },
  { type: 'INDIRECT_IDENTIFIER', label: 'Indirect identifier' },
  { type: 'PERSONAL_ATTRIBUTE', label: 'Profession & attributes' },
  { type: 'COMPANY_REG_NUMBER', label: 'Company no.' },
  { type: 'COMPANY_VALUATION', label: 'Valuation' },
  { type: 'CUSTOM', label: 'Custom' },
];

/**
 * UK GDPR tier of a detected item. Article 9 and 10 data use the danger tone because a leak of
 * either carries the heaviest consequences; corporate information is not personal data.
 */
const GDPR_TONE: Record<GDPRCategory, Tone> = {
  ORDINARY_PERSONAL: 'exposed',
  SPECIAL_CATEGORY: 'danger',
  CRIMINAL_OFFENCE: 'danger',
  CORPORATE_BUSINESS: 'brand',
  CUSTOM: 'manual',
};

export function GdprBadge({
  entity,
  quietDefault = false,
}: {
  entity: Pick<DetectedEntity, 'type' | 'gdpr_category'>;
  quietDefault?: boolean;
}) {
  const category = getEntityGDPRCategory(entity);
  const meta = GDPR_CATEGORY_META[category];
  if (quietDefault && (category === 'ORDINARY_PERSONAL' || category === 'CORPORATE_BUSINESS')) {
    return (
      <span className="text-xs text-muted whitespace-nowrap" title={meta.label}>
        {meta.shortLabel}
      </span>
    );
  }
  return (
    <Badge tone={GDPR_TONE[category]}>
      <span title={meta.label}>{meta.shortLabel}</span>
      <span className="sr-only"> ({meta.label})</span>
    </Badge>
  );
}

/** Options for a category filter, in order of sensitivity. */
export const GDPR_FILTER_OPTIONS: Array<{ value: 'ALL' | GDPRCategory; label: string }> = [
  { value: 'ALL', label: 'All categories' },
  { value: 'SPECIAL_CATEGORY', label: 'Special category' },
  { value: 'CRIMINAL_OFFENCE', label: 'Criminal background' },
  { value: 'ORDINARY_PERSONAL', label: 'Personal data' },
  { value: 'CORPORATE_BUSINESS', label: 'Corporate / business' },
  { value: 'CUSTOM', label: 'Custom' },
];
