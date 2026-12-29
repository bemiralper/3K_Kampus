'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  IconAlertTriangle,
  IconChevronDown,
  IconClock,
  IconClose,
  IconInbox,
  IconMoreHorizontal,
} from './icons';

/* -------------------------------------------------------------------------
   Page header (title + description + primary actions)
   ------------------------------------------------------------------------- */
export function PageHeader({
  icon,
  title,
  description,
  actions,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="od-head">
      <div>
        <h2 className="od-head-title">
          {icon && <span className="od-head-icon">{icon}</span>}
          {title}
        </h2>
        {description && <p className="od-head-desc">{description}</p>}
      </div>
      {actions && <div className="od-head-actions">{actions}</div>}
    </div>
  );
}

/* -------------------------------------------------------------------------
   Filter bar (toolbar wrapper for date/segmented/search rows)
   ------------------------------------------------------------------------- */
export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="od-toolbar">{children}</div>;
}

export function FilterField({
  label,
  children,
  style,
}: {
  label: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div className="od-filter-field" style={style}>
      <label>{label}</label>
      {children}
    </div>
  );
}

/* -------------------------------------------------------------------------
   Collapsible panel (ör. daraltılabilir ayarlar bölümü)
   ------------------------------------------------------------------------- */
export function Collapsible({
  icon,
  title,
  summary,
  defaultOpen = false,
  children,
}: {
  icon?: ReactNode;
  title: ReactNode;
  summary?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`od-collapsible${open ? ' is-open' : ''}`}>
      <button type="button" className="od-collapsible-head" onClick={() => setOpen((v) => !v)}>
        {icon && <span className="od-collapsible-icon">{icon}</span>}
        <span className="od-collapsible-title">{title}</span>
        {!open && summary && <span className="od-collapsible-summary">{summary}</span>}
        <IconChevronDown size={16} className="od-collapsible-chevron" />
      </button>
      {open && <div className="od-collapsible-body">{children}</div>}
    </div>
  );
}

/* -------------------------------------------------------------------------
   Mini progress (ör. kota/slot doluluk göstergesi)
   ------------------------------------------------------------------------- */
export function MiniProgress({
  value,
  max,
  tone = 'blue',
}: {
  value: number;
  max: number;
  tone?: StatTone;
}) {
  const pct = max > 0 ? Math.min(Math.max((value / max) * 100, 0), 100) : 0;
  return (
    <div className="od-mini-progress">
      <div className="od-mini-progress-track">
        <i className={tone} style={{ width: `${pct}%` }} />
      </div>
      <span className="od-mini-progress-label">
        {value}/{max}
      </span>
    </div>
  );
}

/* -------------------------------------------------------------------------
   Stat cards
   ------------------------------------------------------------------------- */
export type StatTone = 'blue' | 'green' | 'purple' | 'orange' | 'red' | 'teal' | 'pink' | 'slate';

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="od-stats">{children}</div>;
}

export function StatCard({
  icon,
  tone = 'blue',
  value,
  label,
  onClick,
}: {
  icon: ReactNode;
  tone?: StatTone;
  value: ReactNode;
  label: string;
  onClick?: () => void;
}) {
  return (
    <div
      className={`od-stat${onClick ? ' is-clickable' : ''}`}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
    >
      <div className={`od-stat-icon ${tone}`}>{icon}</div>
      <div className="od-stat-info">
        <span className="od-stat-value">{value}</span>
        <span className="od-stat-label">{label}</span>
      </div>
    </div>
  );
}

export function StatSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="od-stats">
      {Array.from({ length: count }).map((_, i) => (
        <div className="od-stat" key={i}>
          <div className="od-skeleton" style={{ width: 40, height: 40, borderRadius: 11 }} />
          <div style={{ flex: 1 }}>
            <div className="od-skeleton od-skeleton-text" style={{ width: '60%', marginBottom: 6 }} />
            <div className="od-skeleton od-skeleton-text" style={{ width: '85%', height: 9 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------
   Empty state
   ------------------------------------------------------------------------- */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="od-empty">
      <div className="od-empty-icon">{icon ?? <IconInbox size={24} />}</div>
      <h4>{title}</h4>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

/* -------------------------------------------------------------------------
   Skeletons
   ------------------------------------------------------------------------- */
export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div>
      {Array.from({ length: rows }).map((_, i) => (
        <div className="od-skeleton-row" key={i}>
          <div className="od-skeleton" style={{ width: 30, height: 30, borderRadius: '50%' }} />
          <div className="od-skeleton od-skeleton-text" style={{ width: 110 }} />
          <div className="od-skeleton od-skeleton-text" style={{ width: 80 }} />
          <div className="od-skeleton od-skeleton-text" style={{ width: 140 }} />
          <div className="od-skeleton od-skeleton-text" style={{ width: 60, marginLeft: 'auto' }} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonCards({ count = 4 }: { count?: number }) {
  return (
    <div className="od-grid-cards">
      {Array.from({ length: count }).map((_, i) => (
        <div className="od-entity-card" key={i} style={{ cursor: 'default' }}>
          <div className="od-entity-card-top">
            <div className="od-skeleton" style={{ width: 34, height: 34, borderRadius: '50%' }} />
            <div style={{ flex: 1 }}>
              <div className="od-skeleton od-skeleton-text" style={{ width: '70%' }} />
              <div className="od-skeleton od-skeleton-text" style={{ width: '45%', height: 9 }} />
            </div>
          </div>
          <div className="od-skeleton od-skeleton-text" style={{ width: '100%', height: 24 }} />
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------
   Drawer
   ------------------------------------------------------------------------- */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

type StackEntry = {
  close: () => void;
  getEl: () => HTMLDivElement | null;
};

let bodyLockCount = 0;
let bodyOverflowBackup = '';
const closeStack: StackEntry[] = [];
let keydownBound = false;

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true' && el.offsetParent !== null,
  );
}

function onDocumentKeydown(e: KeyboardEvent) {
  const top = closeStack[closeStack.length - 1];
  if (!top) return;
  if (e.key === 'Escape') {
    if (document.querySelector('.adp-popover, .ogd-aselect-menu, .aura-select-menu, .od-more-menu, .od-time-popover')) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    top.close();
    return;
  }
  if (e.key !== 'Tab') return;
  const dialog = top.getEl();
  if (!dialog) return;
  const focusables = getFocusableElements(dialog);
  if (focusables.length === 0) {
    e.preventDefault();
    dialog.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (e.shiftKey) {
    if (!active || active === first || !dialog.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else if (!active || active === last || !dialog.contains(active)) {
    e.preventDefault();
    first.focus();
  }
}

function lockBodyScroll(entry: StackEntry) {
  if (typeof document === 'undefined') return;
  if (bodyLockCount === 0) {
    bodyOverflowBackup = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  bodyLockCount += 1;
  closeStack.push(entry);
  if (!keydownBound) {
    document.addEventListener('keydown', onDocumentKeydown);
    keydownBound = true;
  }
}

function unlockBodyScroll(entry: StackEntry) {
  if (typeof document === 'undefined') return;
  const idx = closeStack.lastIndexOf(entry);
  if (idx >= 0) closeStack.splice(idx, 1);
  bodyLockCount = Math.max(0, bodyLockCount - 1);
  if (bodyLockCount === 0) {
    document.body.style.overflow = bodyOverflowBackup;
    bodyOverflowBackup = '';
    if (keydownBound) {
      document.removeEventListener('keydown', onDocumentKeydown);
      keydownBound = false;
    }
  }
}

export function Drawer({
  open,
  onClose,
  title,
  description,
  icon,
  headerBadge,
  wide,
  layer = 0,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  headerBadge?: ReactNode;
  wide?: boolean;
  layer?: number;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const entry: StackEntry = {
      close: () => onCloseRef.current(),
      getEl: () => dialogRef.current,
    };
    lockBodyScroll(entry);
    const focusDialog = () => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (dialog.contains(document.activeElement) && document.activeElement !== dialog) return;
      const auto = dialog.querySelector<HTMLElement>('[data-autofocus], [autofocus]');
      if (auto && !auto.hasAttribute('disabled')) {
        auto.focus();
        return;
      }
      const body = dialog.querySelector<HTMLElement>('.od-drawer-body, .od-modal-body');
      const bodyFocusables = body ? getFocusableElements(body) : [];
      if (bodyFocusables.length > 0) {
        bodyFocusables[0].focus();
        return;
      }
      const focusables = getFocusableElements(dialog);
      (focusables[0] ?? dialog).focus();
    };
    focusDialog();
    const raf = window.requestAnimationFrame(focusDialog);
    return () => {
      window.cancelAnimationFrame(raf);
      unlockBodyScroll(entry);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev !== document.body && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus({ preventScroll: true });
        window.requestAnimationFrame(() => {
          if (prev.isConnected && document.activeElement === document.body) {
            prev.focus({ preventScroll: true });
          }
        });
      }
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="od-drawer-overlay"
      style={layer ? { zIndex: 2400 + layer } : undefined}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`od-drawer${wide ? ' od-drawer-wide' : ''}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="od-drawer-header">
          <div className="od-drawer-head-left">
            {icon && (
              <span className="od-drawer-badge" aria-hidden="true">
                {icon}
              </span>
            )}
            <div className="od-drawer-head-copy">
              <div className="od-drawer-title-row">
                <h3 id={titleId}>{title}</h3>
                {headerBadge}
              </div>
              {description && <p>{description}</p>}
            </div>
          </div>
          <button type="button" className="od-drawer-close" onClick={onClose} aria-label="Paneli kapat">
            <IconClose size={16} />
          </button>
        </div>
        <div className="od-drawer-body">{children}</div>
        {footer && <div className="od-drawer-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* -------------------------------------------------------------------------
   Segmented control (view switcher)
   ------------------------------------------------------------------------- */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; icon?: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="od-segmented">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={value === opt.value ? 'active' : ''}
          onClick={() => onChange(opt.value)}
        >
          {opt.icon}
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------
   Badge
   ------------------------------------------------------------------------- */
export type BadgeTone = 'success' | 'danger' | 'warning' | 'info' | 'primary' | 'purple' | 'secondary';

export function Badge({ tone = 'secondary', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`od-badge ${tone}`}>{children}</span>;
}

/* -------------------------------------------------------------------------
   Domain helpers — durum / hakediş görselleştirme
   (Yalnızca frontend etiketleme; iş kuralı / veri değişmez.)
   ------------------------------------------------------------------------- */
export function oturumDurumTone(durum: string): BadgeTone {
  switch (durum) {
    case 'ISLENDI':
      return 'success';
    case 'ONLINE':
      return 'info';
    case 'IPTAL':
      return 'danger';
    case 'OGRENCI_GELMEDI':
      return 'warning';
    case 'OGRETMEN_GELMEDI':
      return 'danger';
    default:
      return 'secondary';
  }
}

export function telafiDurumTone(telafiDurumu: string): BadgeTone {
  switch (telafiDurumu) {
    case 'BEKLENIYOR':
      return 'warning';
    case 'PLANLANDI':
      return 'info';
    case 'EDILDI':
      return 'success';
    case 'GEREKMIYOR':
    case 'VAZGECILDI':
      return 'secondary';
    default:
      return 'secondary';
  }
}

export function hakedisDurumTone(durum: string): BadgeTone {
  switch (durum) {
    case 'INCELEME':
      return 'warning';
    case 'UCRETSIZ':
      return 'secondary';
    case 'ONAYLANDI':
      return 'success';
    case 'BORDOYA_ISLENDI':
      return 'primary';
    case 'IPTAL':
      return 'danger';
    default:
      return 'info';
  }
}

export function feeStatus(oturum: {
  durum: string;
  telafi_durumu?: string;
  has_hakedis: boolean;
  hakedis_durum?: string | null;
}): { tone: BadgeTone; label: string } {
  if (oturum.hakedis_durum === 'INCELEME') return { tone: 'warning', label: 'Ücret incelemesi gerekli' };
  if (oturum.hakedis_durum === 'UCRETSIZ') return { tone: 'secondary', label: 'Ücretsiz' };
  if (oturum.hakedis_durum === 'IPTAL') return { tone: 'danger', label: 'Hakediş iptal' };
  if (oturum.hakedis_durum === 'BORDOYA_ISLENDI') {
    return { tone: 'primary', label: 'Bordroya İşlendi' };
  }
  if (oturum.hakedis_durum === 'ONAYLANDI') {
    return { tone: 'success', label: 'Hakediş Onaylı' };
  }
  if (['IPTAL', 'OGRENCI_GELMEDI', 'OGRETMEN_GELMEDI'].includes(oturum.durum)) {
    return { tone: 'secondary', label: 'Ücret Oluşmaz' };
  }
  if (oturum.telafi_durumu === 'BEKLENIYOR') {
    return { tone: 'warning', label: 'Telafi Bekliyor' };
  }
  if (oturum.durum === 'PLANLANDI') {
    return { tone: 'secondary', label: 'Planlandı' };
  }
  if (oturum.has_hakedis) {
    return { tone: 'success', label: 'Hakediş Oluştu' };
  }
  return { tone: 'warning', label: 'Hakediş kaydı bulunamadı' };
}

const AVATAR_GRADIENTS = [
  'linear-gradient(135deg, #0061a6, #0284c7)',
  'linear-gradient(135deg, #0369a1, #38bdf8)',
  'linear-gradient(135deg, #047857, #10b981)',
  'linear-gradient(135deg, #b45309, #f59e0b)',
  'linear-gradient(135deg, #1d4ed8, #3b82f6)',
  'linear-gradient(135deg, #0f766e, #14b8a6)',
];

export function initials(name: string | null | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function avatarGradient(seed: number | string): string {
  const n = typeof seed === 'number' ? seed : seed.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  return AVATAR_GRADIENTS[n % AVATAR_GRADIENTS.length];
}

const WEEK_BLOCK_COLORS = [
  '#0061a6',
  '#0284c7',
  '#047857',
  '#b45309',
  '#1d4ed8',
  '#0f766e',
  '#0369a1',
  '#9f1239',
];

export function weekBlockColor(seed: number | string): string {
  const n = typeof seed === 'number' ? seed : seed.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  return WEEK_BLOCK_COLORS[n % WEEK_BLOCK_COLORS.length];
}

export function formatCurrency(value: number): string {
  return `${value.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ₺`;
}

/**
 * Sayı alanı: yazarken serbest, odaktan çıkınca / Enter ile sınırlanıp kaydedilir.
 * Her tuşta sınırlama "120" yazarken "1"i 15'e çevirdiği için kullanılır.
 */
export function DraftNumberInput({
  id,
  ariaLabel,
  value,
  min,
  max,
  step,
  fallback,
  onCommit,
  disabled,
  className = 'od-input',
  style,
}: {
  id?: string;
  ariaLabel?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  fallback: number;
  onCommit: (n: number) => void;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);

  function commit() {
    const raw = text.trim();
    const n = raw === '' ? fallback : Math.round(Number(raw.replace(',', '.')));
    const next = Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    setText(String(next));
    if (next !== value) onCommit(next);
  }

  return (
    <input
      id={id}
      aria-label={ariaLabel}
      type="number"
      className={className}
      min={min}
      max={max}
      step={step}
      value={text}
      disabled={disabled}
      style={style}
      onFocus={() => {
        focused.current = true;
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        focused.current = false;
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

/* -------------------------------------------------------------------------
   Aura Pearl Glass Centered Modal + ConfirmDialog
   ------------------------------------------------------------------------- */
export function AppModal({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  layer = 1,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  layer?: number;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const entry: StackEntry = {
      close: () => onCloseRef.current(),
      getEl: () => dialogRef.current,
    };
    lockBodyScroll(entry);
    const focusModal = () => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (dialog.contains(document.activeElement) && document.activeElement !== dialog) return;
      const auto = dialog.querySelector<HTMLElement>('[data-autofocus], [autofocus]');
      if (auto && !auto.hasAttribute('disabled')) {
        auto.focus();
        return;
      }
      const body = dialog.querySelector<HTMLElement>('.od-modal-body');
      const bodyFocusables = body ? getFocusableElements(body) : [];
      if (bodyFocusables.length > 0) {
        bodyFocusables[0].focus();
        return;
      }
      const focusables = getFocusableElements(dialog);
      (focusables[0] ?? dialog).focus();
    };
    focusModal();
    const raf = window.requestAnimationFrame(focusModal);
    return () => {
      window.cancelAnimationFrame(raf);
      unlockBodyScroll(entry);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev !== document.body && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus({ preventScroll: true });
        window.requestAnimationFrame(() => {
          if (prev.isConnected && document.activeElement === document.body) {
            prev.focus({ preventScroll: true });
          }
        });
      }
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="od-modal-overlay"
      style={{ zIndex: 2500 + layer }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`od-modal od-modal--${size}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="od-modal-header">
          <div className="od-modal-head-text">
            <h3 id={titleId}>{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="od-drawer-close" onClick={onClose} aria-label="Pencereyi kapat">
            <IconClose size={16} />
          </button>
        </div>
        <div className="od-modal-body">{children}</div>
        {footer && <div className="od-modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel = 'Onayla',
  cancelLabel = 'Vazgeç',
  danger = false,
  busy = false,
  disableConfirm = false,
  children,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: ReactNode;
  cancelLabel?: ReactNode;
  danger?: boolean;
  busy?: boolean;
  disableConfirm?: boolean;
  children?: ReactNode;
}) {
  return (
    <AppModal
      open={open}
      onClose={busy ? () => {} : onCancel}
      size="sm"
      layer={2}
      title={
        <span className="od-confirm-title">
          <span className={`od-confirm-icon${danger ? ' is-danger' : ''}`} aria-hidden="true">
            <IconAlertTriangle size={17} />
          </span>
          <span>{title}</span>
        </span>
      }
      footer={
        <>
          <button type="button" className="od-btn od-btn-secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`od-btn ${danger ? 'od-btn-danger-solid' : 'od-btn-primary'}`}
            onClick={onConfirm}
            disabled={busy || disableConfirm}
          >
            {busy ? 'İşleniyor…' : confirmLabel}
          </button>
        </>
      }
    >
      {description && <p className="od-confirm-desc">{description}</p>}
      {children}
    </AppModal>
  );
}

/* -------------------------------------------------------------------------
   QuickTimePicker — Tarayıcı yerel saat kutusu yerine Aura saat seçici
   ------------------------------------------------------------------------- */
const DEFAULT_TIME_PRESETS = [
  '08:30',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
  '19:00',
  '20:00',
];

function normalizeTimeDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

function parseValidTime(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function QuickTimePicker({
  id,
  value,
  onChange,
  ariaLabel,
  disabled = false,
  required = false,
  presets = DEFAULT_TIME_PRESETS,
}: {
  id?: string;
  value: string;
  onChange: (nextTime: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
  required?: boolean;
  presets?: string[];
}) {
  const cleanValue = (value || '').slice(0, 5);
  const [text, setText] = useState(cleanValue);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setText(cleanValue);
  }, [cleanValue]);

  const updatePosition = () => {
    const el = wrapRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const width = 264;
    const estHeight = 252;
    const below = window.innerHeight - rect.bottom;
    const top =
      below >= estHeight || below >= rect.top
        ? Math.min(rect.bottom + 6, window.innerHeight - estHeight - 8)
        : Math.max(8, rect.top - estHeight - 6);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    setPos({ top, left });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onReposition = () => updatePosition();
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open]);

  function commitText(nextRaw: string) {
    const valid = parseValidTime(nextRaw);
    if (valid) {
      setText(valid);
      if (valid !== cleanValue) onChange(valid);
    } else {
      setText(cleanValue);
    }
  }

  return (
    <div ref={wrapRef} className={`od-time-picker${disabled ? ' is-disabled' : ''}`}>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        maxLength={5}
        required={required}
        disabled={disabled}
        aria-label={ariaLabel}
        placeholder="SS:DD"
        value={text}
        onChange={(e) => {
          const next = normalizeTimeDigits(e.target.value);
          setText(next);
          if (next.length === 5) {
            const valid = parseValidTime(next);
            if (valid) onChange(valid);
          }
        }}
        onBlur={() => commitText(text)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commitText(text);
          } else if (e.key === 'ArrowDown' && !open && !disabled) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      />
      <button
        type="button"
        className={`od-time-btn${open ? ' is-active' : ''}`}
        aria-label={ariaLabel ? `${ariaLabel} saat listesi` : 'Saat seç'}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <IconClock size={14} />
      </button>

      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popRef}
            className="od-time-popover"
            role="dialog"
            aria-label={ariaLabel || 'Saat seçici'}
            style={{ top: pos.top, left: pos.left, zIndex: 2950 }}
          >
            <div className="od-time-pop-head">Hızlı Saat Seçimi</div>
            <div className="od-time-grid">
              {presets.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`od-time-chip${cleanValue === t ? ' is-selected' : ''}`}
                  onClick={() => {
                    setText(t);
                    onChange(t);
                    setOpen(false);
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="od-time-minutes">
              {['00', '15', '30', '45'].map((mm) => {
                const hh = parseValidTime(text)?.slice(0, 2) || cleanValue.slice(0, 2) || '14';
                const candidate = `${hh}:${mm}`;
                return (
                  <button
                    key={mm}
                    type="button"
                    className={`od-time-min${cleanValue === candidate ? ' is-selected' : ''}`}
                    onClick={() => {
                      setText(candidate);
                      onChange(candidate);
                      setOpen(false);
                    }}
                  >
                    :{mm}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/* -------------------------------------------------------------------------
   ActionMenu — Sakin '···' taşma menüsü (tablo ve kart kırpmasını önler)
   ------------------------------------------------------------------------- */
export type ActionMenuItem = {
  key: string;
  label: string;
  icon?: ReactNode;
  tone?: 'default' | 'danger' | 'primary';
  disabled?: boolean;
  title?: string;
  onSelect: () => void;
};

export function ActionMenu({
  label,
  items,
  disabled = false,
  buttonText,
  buttonIcon,
  buttonClassName,
}: {
  label: string;
  items: ActionMenuItem[];
  disabled?: boolean;
  buttonText?: string;
  buttonIcon?: ReactNode;
  buttonClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const visibleItems = items.filter(Boolean);
  const itemCount = visibleItems.length;

  useLayoutEffect(() => {
    if (!open || itemCount === 0) return;
    const el = btnRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const estHeight = Math.min(320, itemCount * 40 + 16);
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= estHeight || spaceBelow >= rect.top
        ? rect.bottom + 6
        : Math.max(8, rect.top - estHeight - 6);
    const right = Math.max(12, window.innerWidth - rect.right);
    setPos({ top, right });
  }, [open, itemCount]);

  useEffect(() => {
    if (!open || itemCount === 0) return;
    const onOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const onScroll = () => setOpen(false);
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, itemCount]);

  if (itemCount === 0) return null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={buttonClassName || 'od-more-btn'}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        {buttonText ? (
          <>
            <span>{buttonText}</span>
            {buttonIcon ?? <IconMoreHorizontal size={14} />}
          </>
        ) : (
          <IconMoreHorizontal size={16} />
        )}
      </button>

      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            className="od-more-menu"
            role="menu"
            aria-label={label}
            style={{ top: pos.top, right: pos.right, zIndex: 2940 }}
            onClick={(e) => e.stopPropagation()}
          >
            {visibleItems.map((it) => (
              <button
                key={it.key}
                type="button"
                role="menuitem"
                disabled={it.disabled}
                title={it.title}
                className={`od-more-item${it.tone === 'danger' ? ' is-danger' : it.tone === 'primary' ? ' is-primary' : ''}`}
                onClick={() => {
                  setOpen(false);
                  it.onSelect();
                }}
              >
                {it.icon && <span className="od-more-item-ico">{it.icon}</span>}
                <span>{it.label}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
