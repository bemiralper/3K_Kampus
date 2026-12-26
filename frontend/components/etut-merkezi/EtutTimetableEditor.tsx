'use client';

/**
 * Haftalık Etüt Ders Programı Tablosu (Eski Kütüphane `ders-programi` mantığıyla).
 * Satırlar: Sabah / Öğle / Akşam etüt saatleri (+ otomatik Öğle/Akşam Arası).
 * Sütunlar: Pazartesi .. Pazar.
 * Düzenleme modunda her hücre satır içi tıklanarak düzenlenir ("930" → "09:30").
 */
import { useMemo, useState } from 'react';
import { Copy, Plus, X } from 'lucide-react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import type { EtutScheduleSlot } from '@/lib/etut-merkezi-api';

const DAYS = [
  { idx: 0, short: 'Pzt', full: 'Pazartesi' },
  { idx: 1, short: 'Sal', full: 'Salı' },
  { idx: 2, short: 'Çar', full: 'Çarşamba' },
  { idx: 3, short: 'Per', full: 'Perşembe' },
  { idx: 4, short: 'Cum', full: 'Cuma' },
  { idx: 5, short: 'Cmt', full: 'Cumartesi' },
  { idx: 6, short: 'Paz', full: 'Pazar' },
] as const;

const PERIODS = [
  { kod: 'MORNING', label: 'Sabah', accent: 'var(--ett-morning)', soft: 'var(--ett-morning-soft)' },
  { kod: 'AFTERNOON', label: 'Öğle', accent: 'var(--ett-afternoon)', soft: 'var(--ett-afternoon-soft)' },
  { kod: 'EVENING', label: 'Akşam', accent: 'var(--ett-evening)', soft: 'var(--ett-evening-soft)' },
] as const;

const BREAKS = [
  { after: 'MORNING', before: 'AFTERNOON', label: 'Öğle Arası' },
  { after: 'AFTERNOON', before: 'EVENING', label: 'Akşam Arası' },
] as const;

type LessonTime = { ders_no: number; baslangic: string; bitis: string };
type WeeklyPlan = Record<string, EtutScheduleSlot[]>;

function parseTimeStr(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  let h = -1;
  let m = -1;
  if (raw.includes(':')) {
    const [hh, mm] = raw.split(':');
    h = Number.parseInt(hh, 10);
    m = Number.parseInt(mm, 10);
  } else if (digits.length === 4) {
    h = Number.parseInt(digits.slice(0, 2), 10);
    m = Number.parseInt(digits.slice(2, 4), 10);
  } else if (digits.length === 3) {
    h = Number.parseInt(digits.slice(0, 1), 10);
    m = Number.parseInt(digits.slice(1, 3), 10);
  }
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function toMinutes(hhmm?: string): number | null {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map((x) => Number.parseInt(x, 10));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

function addMinutes(hhmm: string, delta: number): string {
  const total = Math.max(0, Math.min(23 * 60 + 59, (toMinutes(hhmm) ?? 9 * 60) + delta));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function getSlotFor(plan: WeeklyPlan, dayIdx: number, kod: string): EtutScheduleSlot | null {
  const list = plan[String(dayIdx)] || [];
  return list.find((s) => s.kod === kod) || null;
}

function getLessons(plan: WeeklyPlan, dayIdx: number, kod: string): LessonTime[] {
  const slot = getSlotFor(plan, dayIdx, kod);
  if (!slot) return [];
  if (slot.dersler && slot.dersler.length > 0) {
    return slot.dersler.map((d, idx) => ({
      ders_no: d.ders_no || idx + 1,
      baslangic: (d.baslangic || '').slice(0, 5),
      bitis: (d.bitis || '').slice(0, 5),
    }));
  }
  if (slot.baslangic && slot.bitis) {
    return [{ ders_no: 1, baslangic: slot.baslangic.slice(0, 5), bitis: slot.bitis.slice(0, 5) }];
  }
  return [];
}

function setLessons(plan: WeeklyPlan, dayIdx: number, kod: string, label: string, lessons: LessonTime[]): WeeklyPlan {
  const next: WeeklyPlan = { ...plan };
  const list = (next[String(dayIdx)] || []).filter((s) => s.kod !== kod);
  if (lessons.length > 0) {
    const cleaned = lessons.map((d, i) => ({
      ders_no: i + 1,
      baslangic: d.baslangic,
      bitis: d.bitis,
    }));
    const sorted = [...cleaned].sort((a, b) => (toMinutes(a.baslangic) ?? 0) - (toMinutes(b.baslangic) ?? 0));
    list.push({
      kod,
      ad: label,
      baslangic: sorted[0].baslangic,
      bitis: sorted[sorted.length - 1].bitis,
      dersler: cleaned,
    });
  }
  const order: Record<string, number> = { MORNING: 0, AFTERNOON: 1, EVENING: 2 };
  list.sort((a, b) => (order[a.kod] ?? 9) - (order[b.kod] ?? 9));
  next[String(dayIdx)] = list;
  return next;
}

function InlineTimeEditor({
  value,
  label,
  onCommit,
  onRemove,
  onClose,
}: {
  value: { baslangic: string; bitis: string };
  label: string;
  onCommit: (next: { baslangic: string; bitis: string }) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [start, setStart] = useState(value.baslangic);
  const [end, setEnd] = useState(value.bitis);

  const commit = (sRaw = start, eRaw = end) => {
    const s = parseTimeStr(sRaw) || value.baslangic;
    const e = parseTimeStr(eRaw) || value.bitis;
    onCommit({ baslangic: s, bitis: e });
    onClose();
  };

  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      commit();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      onClose();
    }
  };

  return (
    <div className="ett-editor" onClick={(ev) => ev.stopPropagation()}>
      <input
        className="ett-time-in"
        value={start}
        autoFocus
        inputMode="numeric"
        maxLength={5}
        aria-label={`${label} başlangıç`}
        onChange={(ev) => setStart(ev.target.value)}
        onKeyDown={onKey}
      />
      <span>–</span>
      <input
        className="ett-time-in"
        value={end}
        inputMode="numeric"
        maxLength={5}
        aria-label={`${label} bitiş`}
        onChange={(ev) => setEnd(ev.target.value)}
        onKeyDown={onKey}
      />
      <button type="button" className="ett-mini-ok" title="Uygula" onClick={() => commit()}>✓</button>
      <button type="button" className="ett-mini-del" title="Bu etütü kaldır" onClick={onRemove}>
        <X size={11} />
      </button>
    </div>
  );
}

export function EtutTimetableEditor({
  plan,
  editMode,
  exemptionCountByDay,
  onChange,
  onNotify,
}: {
  plan: WeeklyPlan;
  editMode: boolean;
  exemptionCountByDay?: Record<number, number>;
  onChange: (next: WeeklyPlan) => void;
  onNotify?: (type: 'success' | 'error', msg: string) => void;
}) {
  const [editing, setEditing] = useState<{ dayIdx: number; kod: string; slotIdx: number } | null>(null);
  const [copyFrom, setCopyFrom] = useState<number>(0);

  const visibleDays = useMemo(() => {
    if (editMode) return [...DAYS];
    const active = DAYS.filter((d) => (plan[String(d.idx)] || []).length > 0);
    return active.length > 0 ? active : [...DAYS];
  }, [plan, editMode]);

  const maxRowsByPeriod = useMemo(() => {
    const out: Record<string, number> = {};
    PERIODS.forEach((p) => {
      let max = 0;
      DAYS.forEach((d) => {
        max = Math.max(max, getLessons(plan, d.idx, p.kod).length);
      });
      out[p.kod] = editMode ? Math.max(max, 1) : max;
    });
    return out;
  }, [plan, editMode]);

  const handleCellCommit = (dayIdx: number, kod: string, label: string, slotIdx: number, nextTime: { baslangic: string; bitis: string }) => {
    const lessons = [...getLessons(plan, dayIdx, kod)];
    while (lessons.length <= slotIdx) {
      lessons.push({ ders_no: lessons.length + 1, baslangic: nextTime.baslangic, bitis: nextTime.bitis });
    }
    lessons[slotIdx] = { ders_no: slotIdx + 1, baslangic: nextTime.baslangic, bitis: nextTime.bitis };
    onChange(setLessons(plan, dayIdx, kod, label, lessons));
  };

  const handleCellRemove = (dayIdx: number, kod: string, label: string, slotIdx: number) => {
    const lessons = getLessons(plan, dayIdx, kod).filter((_, i) => i !== slotIdx);
    onChange(setLessons(plan, dayIdx, kod, label, lessons));
    setEditing(null);
  };

  const handleAddRow = (kod: string, label: string) => {
    let nextPlan: WeeklyPlan = { ...plan };
    const defaultStart = kod === 'MORNING' ? '09:00' : kod === 'AFTERNOON' ? '14:00' : '18:00';
    DAYS.forEach((d) => {
      const existing = getLessons(nextPlan, d.idx, kod);
      if (existing.length === 0 && d.idx === 6 && !editMode) return;
      const lastEnd = existing.length > 0 ? existing[existing.length - 1].bitis : defaultStart;
      const start = existing.length > 0 ? addMinutes(lastEnd, 15) : defaultStart;
      const end = addMinutes(start, 70);
      nextPlan = setLessons(nextPlan, d.idx, kod, label, [
        ...existing,
        { ders_no: existing.length + 1, baslangic: start, bitis: end },
      ]);
    });
    onChange(nextPlan);
    onNotify?.('success', `${label} için yeni etüt satırı eklendi.`);
  };

  const handleCopyDay = () => {
    const src = JSON.parse(JSON.stringify(plan[String(copyFrom)] || []));
    const nextPlan: WeeklyPlan = { ...plan };
    DAYS.forEach((d) => {
      if (d.idx !== copyFrom) {
        nextPlan[String(d.idx)] = JSON.parse(JSON.stringify(src));
      }
    });
    onChange(nextPlan);
    onNotify?.('success', `${DAYS[copyFrom].full} programı tüm günlere kopyalandı.`);
  };

  return (
    <div className="ett-wrap">
      {editMode && (
        <div className="ett-copy-bar">
          <span className="ett-copy-hint">
            Bir hücreye tıklayarak saatini düzenleyin (ör. <strong>930</strong> → <strong>09:30</strong>, <strong>Enter</strong> ile kaydet).
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <div style={{ width: 132 }}>
              <AuraSelect
                size="sm"
                value={String(copyFrom)}
                ariaLabel="Kopyalanacak kaynak gün"
                options={DAYS.map((d) => ({ value: String(d.idx), label: d.full }))}
                onChange={(val) => setCopyFrom(Number(val))}
              />
            </div>
            <button type="button" className="etut-btn is-sm" onClick={handleCopyDay}>
              <Copy size={13} /> Tüm Günlere Kopyala
            </button>
          </div>
        </div>
      )}

      <div className="ett-scroll">
        <table className="ett-table">
          <thead>
            <tr>
              <th className="ett-corner">Periyot / Etüt</th>
              {visibleDays.map((d) => {
                const exCount = exemptionCountByDay?.[d.idx] || 0;
                return (
                  <th key={d.idx}>
                    <div className="ett-day-head">
                      <span>{d.short}</span>
                      {exCount > 0 && <span className="ett-day-badge">{exCount} izinli</span>}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {PERIODS.map((p) => {
              const rowCount = maxRowsByPeriod[p.kod] || 0;
              const brk = BREAKS.find((b) => b.after === p.kod);
              if (rowCount === 0 && !editMode) return null;

              return (
                <FragmentRows key={p.kod}>
                  {/* Oturum başlık şeridi */}
                  <tr className="ett-sec-row">
                    <td colSpan={visibleDays.length + 1} style={{ background: p.soft, color: p.accent }}>
                      <div className="ett-sec-head">
                        <strong>{p.label} Oturumu</strong>
                        {editMode && (
                          <button type="button" className="ett-add-btn" onClick={() => handleAddRow(p.kod, p.label)}>
                            <Plus size={12} /> Etüt Satırı Ekle
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>

                  {/* Etüt satırları (1. Etüt, 2. Etüt, ...) */}
                  {Array.from({ length: rowCount }).map((_, ri) => (
                    <tr key={`${p.kod}-${ri}`}>
                      <td className="ett-row-label" style={{ color: p.accent }}>
                        {ri + 1}. Etüt
                      </td>
                      {visibleDays.map((d) => {
                        const lessons = getLessons(plan, d.idx, p.kod);
                        const cell = lessons[ri] || null;
                        const isOpen =
                          editing &&
                          editing.dayIdx === d.idx &&
                          editing.kod === p.kod &&
                          editing.slotIdx === ri;

                        return (
                          <td
                            key={`${p.kod}-${ri}-${d.idx}`}
                            className={`ett-cell ${cell ? '' : 'is-empty'} ${editMode ? 'is-editable' : ''}`}
                            onClick={() => {
                              if (!editMode || isOpen) return;
                              setEditing({ dayIdx: d.idx, kod: p.kod, slotIdx: ri });
                            }}
                          >
                            {isOpen ? (
                              <InlineTimeEditor
                                value={
                                  cell || {
                                    baslangic: p.kod === 'MORNING' ? '09:00' : p.kod === 'AFTERNOON' ? '14:00' : '18:00',
                                    bitis: p.kod === 'MORNING' ? '10:15' : p.kod === 'AFTERNOON' ? '15:15' : '19:15',
                                  }
                                }
                                label={`${d.full} ${p.label} ${ri + 1}. Etüt`}
                                onCommit={(nextTime) => handleCellCommit(d.idx, p.kod, p.label, ri, nextTime)}
                                onRemove={() => handleCellRemove(d.idx, p.kod, p.label, ri)}
                                onClose={() => setEditing(null)}
                              />
                            ) : cell ? (
                              <span className="ett-time-pill" style={{ borderColor: p.accent }}>
                                {cell.baslangic} – {cell.bitis}
                              </span>
                            ) : (
                              <span className="ett-empty-dash">{editMode ? '+ Ekle' : '—'}</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}

                  {/* Otomatik hesaplanan ara satırı (Öğle Arası / Akşam Arası) */}
                  {brk && (() => {
                    const anyBreak = visibleDays.some((d) => {
                      const prevL = getLessons(plan, d.idx, brk.after);
                      const nextL = getLessons(plan, d.idx, brk.before);
                      return prevL.length > 0 && nextL.length > 0;
                    });
                    if (!anyBreak) return null;
                    return (
                      <tr className="ett-break-row">
                        <td className="ett-row-label">{brk.label}</td>
                        {visibleDays.map((d) => {
                          const prevL = getLessons(plan, d.idx, brk.after);
                          const nextL = getLessons(plan, d.idx, brk.before);
                          if (prevL.length === 0 || nextL.length === 0) {
                            return <td key={`brk-${d.idx}`} className="ett-break-cell">—</td>;
                          }
                          const endMin = toMinutes(prevL[prevL.length - 1].bitis);
                          const startMin = toMinutes(nextL[0].baslangic);
                          const diff = endMin !== null && startMin !== null && startMin > endMin ? startMin - endMin : null;
                          return (
                            <td key={`brk-${d.idx}`} className="ett-break-cell">
                              {diff !== null ? `${diff} dk` : '—'}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })()}
                </FragmentRows>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FragmentRows({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
