'use client';

import React, { useEffect, useState } from 'react';
import { Calendar, ChevronDown, Loader2, X } from 'lucide-react';
import { extendTailwindMerge } from 'tailwind-merge';
import type { AccountStatus } from '@/lib/types';
import { ACCOUNT_STATUSES, STATUS_LABEL } from '@/lib/format';

// Teaches tailwind-merge the custom tokens from globals.css so later classes override earlier ones.
const twMerge = extendTailwindMerge({
  extend: { theme: { radius: ['card', 'control'], shadow: ['brand'] } },
});

/** Joins class names; when two classes set the same thing (e.g. h-10 and h-[51px]) the later one wins. */
export function cn(...classes: (string | false | null | undefined)[]) {
  return twMerge(classes.filter(Boolean).join(' '));
}

/** Shared layout / typography class bundles — use across all dashboard pages. */
export const ui = {
  pageStack: 'flex flex-col gap-[27px]',
  cardPad: 'p-4 sm:p-[22.5px]',
  cardPadLg: 'p-5 sm:p-[28px]',
  pageHeading: 'text-[22px] leading-7 font-bold text-ink sm:text-[27px] sm:leading-8',
  pageSubheading: 'mt-1 text-[14px] text-muted sm:text-[15.8px]',
  sectionTitle: 'text-[20.25px] font-bold leading-8 text-ink',
  sectionTitleSm: 'text-lg font-bold text-ink',
  sectionLead: 'text-[13.5px] text-muted',
  fieldLabel: 'text-[13.5px] font-medium text-muted',
  body: 'text-[15.8px] font-medium text-ink',
  bodyMuted: 'text-[15.8px] text-muted',
  tableHead: 'text-[13.5px] font-semibold text-muted',
  toolbarControl: 'h-[46px] text-[15.8px] text-muted sm:h-[52px]',
  /** Outlined secondary action on long forms (pair with primary Save). */
  formCancel: 'h-[51px] min-w-[130px] rounded-card px-7 font-semibold',
  /** Sidebar nav rows — same scale as page body, not xl:text-lg. */
  navItem:
    'flex h-[46px] items-center gap-3 rounded-control px-4 text-[15.8px] font-medium transition sm:h-[48px] sm:px-[18px]',
} as const;

/* ---------- Layout ---------- */

export function PageShell({
  children,
  className,
  variant = 'default',
}: {
  children: React.ReactNode;
  className?: string;
  variant?: 'default' | 'detail';
}) {
  return (
    <div className={cn(variant === 'detail' ? 'flex flex-col gap-6 md:gap-[27px]' : ui.pageStack, className)}>{children}</div>
  );
}

export function Card({
  className,
  accent,
  pad = 'none',
  children,
}: {
  className?: string;
  accent?: boolean;
  pad?: 'none' | 'default' | 'lg';
  children: React.ReactNode;
}) {
  const padding = pad === 'default' ? ui.cardPad : pad === 'lg' ? ui.cardPadLg : '';
  return (
    <div className={cn('rounded-card border bg-white', accent ? 'border-brand' : 'border-line', padding, className)}>{children}</div>
  );
}

export function PageTitle({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className={ui.pageHeading}>{title}</h1>
        {subtitle ? <p className={ui.pageSubheading}>{subtitle}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function SectionTitle({
  title,
  subtitle,
  className,
  size = 'md',
}: {
  title: string;
  subtitle?: string;
  className?: string;
  size?: 'md' | 'sm';
}) {
  return (
    <div className={className}>
      <h2 className={size === 'sm' ? ui.sectionTitleSm : ui.sectionTitle}>{title}</h2>
      {subtitle ? <p className={cn('mt-1', ui.sectionLead)}>{subtitle}</p> : null}
    </div>
  );
}

export function DetailPageHeader({
  title,
  subtitle,
  back,
  actions,
}: {
  title: string;
  subtitle?: string;
  back: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-[18px]">
        {back}
        <div className="min-w-0">
          <h1 className={ui.pageHeading}>{title}</h1>
          {subtitle ? <p className={ui.pageSubheading}>{subtitle}</p> : null}
        </div>
      </div>
      {actions}
    </div>
  );
}

export function InfoRow({
  icon: Icon,
  label,
  value,
}: {
  icon?: React.ElementType;
  label: string;
  value?: string | null;
}) {
  return (
    <div className="flex w-full min-w-0 max-w-full items-start gap-[13px]">
      {Icon ? <Icon className="mt-0.5 size-[22px] shrink-0 text-brand" strokeWidth={1.8} /> : null}
      <div className="min-w-0 flex-1">
        <p className={ui.fieldLabel}>{label}</p>
        <p className={cn('mt-0.5 whitespace-normal wrap-anywhere', ui.body)}>{value || '—'}</p>
      </div>
    </div>
  );
}

export function ToolbarSearch({
  value,
  onChange,
  placeholder,
  className,
  icon: Icon,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  className?: string;
  icon: React.ElementType;
}) {
  return (
    <div className={cn('relative w-full min-w-0 shrink-0 basis-full sm:shrink sm:basis-0 sm:flex-1 sm:min-w-[220px]', className)}>
      <Icon className="pointer-events-none absolute top-1/2 left-[18px] size-5 -translate-y-1/2 text-muted" strokeWidth={1.8} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn(
          'w-full rounded-control border border-field bg-white pr-4 pl-[50px] outline-none placeholder:text-[#0a0a0a]/50 focus:border-brand focus:ring-2 focus:ring-brand/15',
          ui.toolbarControl,
        )}
      />
    </div>
  );
}

/* ---------- Buttons ---------- */

type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'danger' | 'success' | 'navy' | 'soft';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-white shadow-brand hover:brightness-105',
  outline: 'border border-field bg-white text-ink shadow-sm hover:bg-page',
  ghost: 'text-muted hover:bg-page',
  danger: 'bg-danger text-white hover:brightness-105',
  success: 'bg-success text-white hover:brightness-110',
  navy: 'bg-navy text-white hover:brightness-125',
  soft: 'bg-brand/10 text-brand hover:bg-brand/15',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}) {
  const sizes = {
    sm: 'h-[31px] rounded-control px-3.5 text-[13.5px] font-medium',
    md: 'h-10 rounded-control px-4 text-[15.8px] font-medium',
    lg: 'h-12 rounded-card px-5 text-base font-semibold sm:h-14 sm:px-7 sm:text-lg',
  };
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-60',
        sizes[size],
        VARIANTS[variant],
        className,
      )}
    >
      {loading ? <Loader2 className="size-[18px] animate-spin" /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cn('grid size-9 place-items-center rounded-control transition hover:bg-page', className)}
    >
      {children}
    </button>
  );
}

/* ---------- Form controls ---------- */

export function Field({
  label,
  required,
  error,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string | null;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn('flex flex-col gap-3', className)}>
      <span className="text-[13.5px] font-medium text-muted">
        {label}
        {required ? ' *' : ''}
      </span>
      {children}
      {error ? <span className="-mt-1.5 text-[13px] text-danger">{error}</span> : null}
    </label>
  );
}

/** Shared text field styles (also used by corporate forms). */
export const control =
  'w-full rounded-control border border-field bg-white px-[18px] text-[15.8px] font-normal text-ink outline-none transition placeholder:text-[#0a0a0a]/50 focus:border-brand focus:ring-2 focus:ring-brand/15';

export const controlHeight = 'h-[52px]';

export function TextInput({ className, invalid, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input {...rest} className={cn(control, controlHeight, invalid && 'border-danger', className)} />;
}

/** Native date picker with the design's orange calendar badge. Value is yyyy-mm-dd. */
export function DateInput({ className, invalid, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & { invalid?: boolean }) {
  return (
    <div className="relative">
      <input
        type="date"
        {...rest}
        className={cn(control, 'relative', controlHeight, 'pr-12', !rest.value && 'text-[#0a0a0a]/50', invalid && 'border-danger', className)}
      />
      <span className="pointer-events-none absolute top-1/2 right-4 grid size-[21px] -translate-y-1/2 place-items-center rounded-[5px] bg-brand">
        <Calendar className="size-3.5 text-white" strokeWidth={2.5} />
      </span>
    </div>
  );
}

export function TextArea({ className, invalid, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return <textarea {...rest} className={cn(control, 'min-h-[100px] resize-none py-3.5', invalid && 'border-danger', className)} />;
}

export function Select({
  options,
  placeholder = 'Select',
  className,
  invalid,
  ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement> & { options: readonly string[]; placeholder?: string; invalid?: boolean }) {
  return (
    <div className="relative">
      <select
        {...rest}
        className={cn(control, controlHeight, 'appearance-none pr-12', !rest.value && 'text-[#0a0a0a]/50', invalid && 'border-danger', className)}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o} value={o} className="text-ink">
            {o}
          </option>
        ))}
      </select>
      <span className="pointer-events-none absolute top-1/2 right-4 grid size-[21px] -translate-y-1/2 place-items-center rounded-[5px] bg-brand">
        <ChevronDown className="size-4 text-white" strokeWidth={2.5} />
      </span>
    </div>
  );
}

/* ---------- Status ---------- */

const BADGE: Record<AccountStatus, string> = {
  incomplete: 'bg-muted/10 text-muted',
  under_review: 'bg-brand/10 text-brand',
  approved: 'bg-success/10 text-success',
  rejected: 'bg-danger/10 text-danger',
  blacklisted: 'bg-navy/10 text-navy',
};

export function StatusBadge({ status, className }: { status: AccountStatus; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-[27px] items-center rounded-full px-[11px] text-[13.5px] font-medium whitespace-nowrap',
        BADGE[status] ?? BADGE.incomplete,
        className,
      )}
    >
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

/** Inline user status control — same pill pattern as job/corporate list tables. */
export function UserStatusPicker({
  value,
  onChange,
  busy,
  className,
}: {
  value: AccountStatus;
  onChange: (s: AccountStatus) => void;
  busy?: boolean;
  className?: string;
}) {
  const minW = value === 'under_review' || value === 'blacklisted' ? 'min-w-[7.75rem]' : 'min-w-[7.25rem]';
  return (
    <label
      className={cn(
        'relative inline-flex h-[34px] shrink-0 items-center whitespace-nowrap rounded-full pr-8 pl-3.5 text-[13.5px] font-medium',
        minW,
        BADGE[value] ?? BADGE.incomplete,
        busy && 'opacity-60',
        className,
      )}
    >
      <span>{STATUS_LABEL[value] ?? value}</span>
      <ChevronDown className="pointer-events-none absolute right-2.5 size-3.5" />
      <select
        aria-label="User status"
        value={value}
        disabled={busy}
        onChange={(e) => onChange(e.target.value as AccountStatus)}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {ACCOUNT_STATUSES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Avatar({ letter, size = 40, rounded = 'full' }: { letter: string; size?: number; rounded?: 'full' | 'card' }) {
  return (
    <span
      className={cn(
        'grid shrink-0 place-items-center bg-linear-to-r from-brand to-brand-light font-semibold text-white',
        rounded === 'full' ? 'rounded-full' : 'rounded-card',
      )}
      style={{ width: size, height: size, fontSize: size >= 45 ? 15.8 : 13.5 }}
    >
      {letter}
    </span>
  );
}

/* ---------- Feedback ---------- */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-6 animate-spin text-brand', className)} />;
}

export function FullPageSpinner() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <Spinner className="size-8" />
    </div>
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  return <div className="rounded-control border border-danger/20 bg-danger/5 px-4 py-3 text-[14px] text-danger">{children}</div>;
}

/* ---------- Modal ---------- */

export function Modal({
  open,
  onClose,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/40" onMouseDown={onClose}>
      <div className="flex min-h-full items-center justify-center p-3 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
        className={cn('relative w-full max-w-[514px] min-w-0 rounded-card bg-white shadow-2xl', className)}
      >
        {children}
      </div>
      </div>
    </div>
  );
}

export function ModalClose({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label="Close"
      className="absolute top-4 right-4 grid size-8 place-items-center rounded-full text-muted hover:bg-page sm:top-5 sm:right-5"
    >
      <X className="size-5" />
    </button>
  );
}

/* ---------- Text ---------- */

/**
 * Long text (names, emails, file names): shown in full on tablets and computers.
 * On phones only the first word shows ("trust…"); a tap shows the whole text, and a mouse hover too.
 */
export function ShortText({ text, className }: { text: string; className?: string }) {
  const [full, setFull] = useState(false);
  const [hover, setHover] = useState(false);
  const first = text.trim().split(/[\s.@_+\-]/)[0] || text;
  const shortened = first.length < text.trim().length;
  return (
    <span title={text} className={cn('break-all', className)}>
      {/* Tablets and computers: always the full text */}
      <span className="hidden md:inline">{text}</span>
      {/* Phones: first word only until tapped */}
      <span
        className="cursor-pointer md:hidden"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onClick={() => setFull((f) => !f)}
      >
        {full || hover || !shortened ? text : `${first}…`}
      </span>
    </span>
  );
}

