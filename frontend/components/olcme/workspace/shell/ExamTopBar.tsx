'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  Copy,
  Layers,
  Lock,
  MoreHorizontal,
  Trash2,
  Unlock,
} from 'lucide-react';
import { EXAM_STATUS, EXAM_TYPES } from '../../types';
import type { ExamDetail, ExamStatusValue } from '../../types';
import { optionalQuestionCount } from '../../section-ranges';
import { useOlcmePermissions } from '../../useOlcmePath';
import w from '../theme.module.css';

const labelOf = (list: readonly { readonly value: string; readonly label: string }[], v: string) =>
  list.find(x => x.value === v)?.label ?? v;

const fmtShort = (d: string | null) =>
  d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }) : null;

function dateSummary(exam: ExamDetail): string | null {
  const fromSessions = (exam.exam_sessions ?? [])
    .map(ss => ss.session_date)
    .filter((d): d is string => !!d)
    .sort();
  if (fromSessions.length > 0) {
    const uniq = [...new Set(fromSessions.map(d => fmtShort(d)!))];
    return uniq.length > 2 ? `${uniq[0]} +${uniq.length - 1}` : uniq.join(' – ');
  }
  return fmtShort(exam.exam_date);
}

export default function ExamTopBar({
  exam,
  busy = false,
  statusBusy = false,
  onBack,
  onSelectStage,
  onStatusChange,
  onToggleLock,
  onCopy,
  onDelete,
}: {
  exam: ExamDetail;
  busy?: boolean;
  statusBusy?: boolean;
  onBack: () => void;
  onSelectStage?: (stage: 'sonuc') => void;
  onStatusChange: (status: ExamStatusValue) => void;
  onToggleLock: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const { canWrite } = useOlcmePermissions();
  const [statusOpen, setStatusOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!statusOpen && !moreOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (statusRef.current && !statusRef.current.contains(e.target as Node)) setStatusOpen(false);
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStatusOpen(false);
        setMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [statusOpen, moreOpen]);

  const currentIdx = Math.max(0, EXAM_STATUS.findIndex(st => st.value === exam.status));
  const currentStatus = EXAM_STATUS[currentIdx] ?? EXAM_STATUS[0];
  const dates = dateSummary(exam);
  const totalQ = exam.total_questions ?? 0;
  const optQ = optionalQuestionCount(exam.sections);

  return (
    <header className={w.top}>
      <div className={w.topLeft}>
        <button type="button" className={w.backLink} onClick={onBack}>
          <ChevronLeft size={14} />
          Sınav Listesi
        </button>

        <div className={w.titleRow}>
          <h1 className={w.title}>{exam.name}</h1>

          <div ref={statusRef} className={w.statusWrap}>
            <button
              type="button"
              className={`${w.statusPill} ${w[`status${currentIdx}`] ?? ''}`}
              disabled={statusBusy || exam.is_locked || !canWrite}
              title={!canWrite ? 'Salt okunur yetki — durum değiştirilemez.' : exam.is_locked ? 'Kilitli sınavın durumu değiştirilemez.' : 'Sınav durumunu değiştir'}
              onClick={() => setStatusOpen(v => !v)}
            >
              <span className={w.statusDot} />
              <span>{statusBusy ? 'Kaydediliyor…' : currentStatus.label}</span>
              {!exam.is_locked && canWrite && <ChevronDown size={12} />}
            </button>

            {statusOpen && (
              <div className={w.menu} role="menu" aria-label="Sınav durumu seç">
                {EXAM_STATUS.map((st, idx) => {
                  const active = st.value === exam.status;
                  return (
                    <button
                      key={st.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`${w.menuItem} ${active ? w.menuItemActive : ''}`}
                      onClick={() => {
                        setStatusOpen(false);
                        if (!active) onStatusChange(st.value);
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <span
                          className={w.statusDot}
                          style={{
                            color: idx === 0 ? '#6b7a90' : idx === 1 ? '#0262a7' : idx === 2 ? '#d99100' : '#16a36a',
                          }}
                        />
                        {st.label}
                      </span>
                      {active && <Check size={14} />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {exam.is_locked && (
            <span className={w.lockPill}>
              <Lock size={11} />
              Kilitli
            </span>
          )}

          {(exam.unmatched_count ?? 0) > 0 && (
            <button
              type="button"
              className={w.lockPill}
              style={{
                background: 'var(--ws-bad-soft)',
                borderColor: 'var(--ws-bad-border)',
                color: 'var(--ws-bad-text)',
                cursor: 'pointer',
              }}
              onClick={() => onSelectStage?.('sonuc')}
              title="Eşleşmeyen sonuçları görüntüle"
            >
              {exam.unmatched_count} eşleşmedi
            </button>
          )}
        </div>

        <p className={w.sub}>
          <span className={w.subItem}>{labelOf(EXAM_TYPES, exam.exam_type)}</span>
          {dates && (
            <>
              <span className={w.subDot}>·</span>
              <span className={w.subItem}>
                <Calendar size={13} />
                {dates}
              </span>
            </>
          )}
          {exam.duration_minutes ? (
            <>
              <span className={w.subDot}>·</span>
              <span className={w.subItem}>
                <Clock size={13} />
                {exam.duration_minutes} dk
              </span>
            </>
          ) : null}
          <span className={w.subDot}>·</span>
          <span className={w.subItem}>
            <Layers size={13} />
            {totalQ} soru{optQ > 0 ? ` + ${optQ} seçmeli` : ''}
          </span>
        </p>
      </div>

      <div className={w.topActions}>
        {confirmDel ? (
          <div className={w.confirmBar} role="alertdialog" aria-label="Sınavı kaldırma onayı">
            <button
              type="button"
              className={w.confirmYes}
              disabled={busy}
              onClick={() => {
                setConfirmDel(false);
                onDelete();
              }}
            >
              Listeden Kaldır
            </button>
            <button
              type="button"
              className={w.confirmNo}
              disabled={busy}
              onClick={() => setConfirmDel(false)}
            >
              İptal
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className={w.btn}
              disabled={busy || !canWrite}
              onClick={onToggleLock}
              title={!canWrite ? 'Salt okunur yetki — işlem yapılamaz.' : exam.is_locked ? 'Kilidi aç' : 'Sınavı kilitle'}
            >
              {exam.is_locked ? <Unlock size={15} /> : <Lock size={15} />}
              <span>{exam.is_locked ? 'Kilidi Aç' : 'Kilitle'}</span>
            </button>

            <button
              type="button"
              className={w.btn}
              disabled={busy || !canWrite}
              onClick={onCopy}
              title={!canWrite ? 'Salt okunur yetki — kopyalanamaz.' : 'Sınavı kopyala'}
            >
              <Copy size={15} />
              <span>Kopyala</span>
            </button>

            <div ref={moreRef} className={w.statusWrap}>
              <button
                type="button"
                className={w.btn}
                disabled={busy || !canWrite}
                aria-label="Diğer sınav işlemleri"
                onClick={() => setMoreOpen(v => !v)}
                style={{ padding: '0 10px' }}
              >
                <MoreHorizontal size={17} />
              </button>
              {moreOpen && (
                <div className={`${w.menu} ${w.menuRight}`} role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={exam.is_locked || !canWrite}
                    title={exam.is_locked ? 'Kilitli sınav listeden kaldırılamaz.' : undefined}
                    className={`${w.menuItem} ${w.menuItemDanger}`}
                    onClick={() => {
                      setMoreOpen(false);
                      setConfirmDel(true);
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Trash2 size={14} />
                      Sınavı listeden kaldır
                    </span>
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </header>
  );
}
