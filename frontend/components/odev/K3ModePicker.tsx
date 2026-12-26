'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, X } from 'lucide-react';
import { K3_MODES, K3_MODE_META, type K3Mode } from '@/lib/k3-mode';

interface K3ModePickerProps {
  value?: K3Mode | null;
  targetMinutes?: number | null;
  compact?: boolean;
  onChange: (mode: K3Mode | null, targetMinutes: number | null) => void;
}

export default function K3ModePicker({
  value,
  targetMinutes,
  compact = true,
  onChange,
}: K3ModePickerProps) {
  const meta = value ? K3_MODE_META[value] : null;
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 });

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = 176;
      const estHeight = 236;
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow < estHeight && rect.top > estHeight
          ? Math.max(8, rect.top - estHeight - 6)
          : Math.min(window.innerHeight - estHeight - 8, rect.bottom + 6);
      setMenuPos({
        top,
        left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
      });
    };
    place();
    const closeOnScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const closeOnClick = (e: Event) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', closeOnScroll, true);
    document.addEventListener('mousedown', closeOnClick);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', closeOnScroll, true);
      document.removeEventListener('mousedown', closeOnClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span
      ref={rootRef}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label="3K Modu"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: compact ? '2px 6px' : '4px 8px',
          borderRadius: 6,
          border: `1px solid ${meta?.border || '#dbe3ee'}`,
          background: meta?.bg || '#fff',
          color: meta?.color || '#64748b',
          fontSize: compact ? 10 : 11,
          fontWeight: 700,
          letterSpacing: 0.15,
          cursor: 'pointer',
          lineHeight: 1.2,
        }}
      >
        <span>{meta?.label || '3K Modu'}</span>
        <ChevronDown
          size={11}
          strokeWidth={2.4}
          style={{
            opacity: 0.65,
            transition: 'transform 0.16s ease',
            transform: open ? 'rotate(180deg)' : 'none',
          }}
        />
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          role="listbox"
          aria-label="3K Modu"
          className="k3-mode-menu"
          style={{
            position: 'fixed',
            top: menuPos.top,
            left: menuPos.left,
            width: 176,
            zIndex: 9999,
          }}
        >
          <div className="k3-mode-menu-head">3K Çalışma Modu</div>
          <div className="k3-mode-menu-list">
            {K3_MODES.map((m) => {
              const active = value === m.code;
              return (
                <button
                  key={m.code}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`k3-mode-opt${active ? ' is-active' : ''}`}
                  onClick={() => {
                    onChange(m.code, m.code === 'HIZLAN' ? (targetMinutes ?? null) : null);
                    setOpen(false);
                  }}
                >
                  <span
                    className="k3-mode-dot"
                    style={{ background: m.color, boxShadow: `0 0 0 3px ${m.bg}` }}
                    aria-hidden
                  />
                  <span className="k3-mode-label" style={{ color: active ? m.color : undefined }}>
                    {m.label}
                  </span>
                  {active && <Check size={13} strokeWidth={2.6} style={{ color: m.color, marginLeft: 'auto' }} aria-hidden />}
                </button>
              );
            })}
          </div>
          {value && (
            <button
              type="button"
              role="option"
              aria-selected={false}
              className="k3-mode-opt is-clear"
              onClick={() => {
                onChange(null, null);
                setOpen(false);
              }}
            >
              <X size={12} strokeWidth={2.2} aria-hidden />
              <span>Seçimi temizle</span>
            </button>
          )}
        </div>,
        document.body
      )}
      {value === 'HIZLAN' && (
        <input
          type="number"
          min={1}
          placeholder="dk"
          title="Hedef süre (dakika)"
          value={targetMinutes && targetMinutes > 0 ? targetMinutes : ''}
          onChange={(e) => {
            const n = parseInt(e.target.value, 10);
            onChange('HIZLAN', Number.isFinite(n) && n > 0 ? n : null);
          }}
          style={{
            width: 44,
            padding: compact ? '2px 4px' : '4px 6px',
            borderRadius: 6,
            border: '1px solid #fed7aa',
            background: '#fff7ed',
            fontSize: 10,
            fontWeight: 700,
            color: '#c2410c',
          }}
        />
      )}
    </span>
  );
}

export function K3ModeBadge({
  mode,
  targetMinutes,
}: {
  mode?: string | null;
  targetMinutes?: number | null;
}) {
  const meta = mode ? K3_MODE_META[mode as K3Mode] : null;
  if (!meta) return null;
  return (
    <span
      title={meta.pdfText}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '1px 7px',
        borderRadius: 999,
        fontSize: 10,
        fontWeight: 700,
        color: meta.color,
        background: meta.bg,
        border: `1px solid ${meta.border}`,
        letterSpacing: 0.2,
        whiteSpace: 'nowrap',
      }}
    >
      {meta.label}
      {mode === 'HIZLAN' && targetMinutes ? ` · ${targetMinutes} dk` : ''}
    </span>
  );
}

/** Plan / rapor konu satırı: solda 3K Odak + açıklama, sağda konu ve soru */
export function K3TopicFocusRow({
  mode,
  targetMinutes,
  topicName,
  questionLabel,
  trailing,
}: {
  mode?: string | null;
  targetMinutes?: number | null;
  topicName: string;
  questionLabel?: string | null;
  trailing?: ReactNode;
}) {
  const meta = mode ? K3_MODE_META[mode as K3Mode] : null;
  const duration = mode === 'HIZLAN' && targetMinutes ? ` · ${targetMinutes} dk` : '';

  const topicColor = meta?.color || '#0061a6';
  const printInk = {
    WebkitPrintColorAdjust: 'exact' as const,
    printColorAdjust: 'exact' as const,
  };

  const topicTitle = (
    <div style={{
      display: 'flex',
      alignItems: 'baseline',
      justifyContent: meta ? 'flex-end' : 'flex-start',
      gap: 8,
    }}>
      <div style={{
        fontSize: 11,
        fontWeight: 800,
        color: topicColor,
        wordBreak: 'break-word',
        overflowWrap: 'anywhere',
        lineHeight: 1.3,
        minWidth: 0,
        ...printInk,
      }}>
        {topicName}
      </div>
      {trailing ? <div style={{ flexShrink: 0, lineHeight: 1.3 }}>{trailing}</div> : null}
    </div>
  );

  if (!meta) {
    return (
      <div>
        {topicTitle}
        {questionLabel ? (
          <div style={{ fontSize: 10, fontWeight: 600, color: '#475569', marginTop: 2 }}>
            {questionLabel}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div style={{
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      gap: 12,
    }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontSize: 11,
          fontWeight: 800,
          letterSpacing: 0.2,
          color: meta.color,
          lineHeight: 1.25,
          ...printInk,
        }}>
          3K ODAK : {meta.label}{duration}
        </div>
        <div style={{
          marginTop: 2,
          fontSize: 9,
          fontWeight: 500,
          color: '#475569',
          lineHeight: 1.35,
        }}>
          {meta.pdfText}
        </div>
      </div>
      <div style={{
        textAlign: 'right',
        flexShrink: 0,
        maxWidth: '48%',
      }}>
        {topicTitle}
        {questionLabel ? (
          <div style={{ fontSize: 10, fontWeight: 600, color: '#475569', marginTop: 2 }}>
            {questionLabel}
          </div>
        ) : null}
      </div>
    </div>
  );
}
