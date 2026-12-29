'use client';

import { useMemo, type ReactNode } from 'react';
import {
  GUN_LABELS,
  resolveDersLabel,
  type BirebirOturum,
  type BirebirProgram,
  type BirebirSlot,
  type DonemTatilGun,
  type PaketDersi,
} from '@/lib/ozel-ders-api';
import { type PeriodRow } from './haftalikGridUtils';
import { formatSaatFromDakika } from './slotSure';
import OgrenciHaftalikTakvim from './OgrenciHaftalikTakvim';
import { Badge } from './ozelDersUi';
import { IconCalendar, IconClock, IconPlus } from './icons';

function IconSlotRepeat({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </svg>
  );
}

type Props = {
  active: boolean;
  weekStart: string;
  periods: PeriodRow[];
  oturumlar: BirebirOturum[];
  slotStarts: string[];
  holidays?: DonemTatilGun[];
  lessons: BirebirSlot[];
  programs: BirebirProgram[];
  paketDersleri: PaketDersi[];
  useKisaAd: boolean;
  weekLoading: boolean;
  weekMoving: boolean;
  zamanSummary: string;
  zamanOpen: boolean;
  zamanPanel: ReactNode;
  onToggleZaman: () => void;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  onThisWeek: () => void;
  onAddAt: (date: string, period: PeriodRow) => void;
  onOpenOturum: (oturum: BirebirOturum) => void;
  onQuickApprove?: (oturum: BirebirOturum) => void;
  onMove: (oturum: BirebirOturum, date: string, period: PeriodRow) => void;
  onSwap: (a: BirebirOturum, b: BirebirOturum) => void;
  onOpenLesson: (lesson: BirebirSlot) => void;
  onCreateTemplateForDers: (dersId?: number) => void;
  onCreateEkDers: () => void;
};

function slotLimitBadge(s: BirebirSlot): string {
  const parts: string[] = [];
  if (s.bitis_tarihi) parts.push(`${s.bitis_tarihi.slice(8, 10)}.${s.bitis_tarihi.slice(5, 7)}`);
  if (s.hedef_dakika) {
    const sa = formatSaatFromDakika(s.hedef_dakika);
    if (sa) parts.push(`${sa} sa`);
  }
  return parts.join(' · ');
}

export default function OgrenciProgramWorkspace({
  active,
  weekStart,
  periods,
  oturumlar,
  slotStarts,
  holidays,
  lessons,
  programs,
  paketDersleri,
  useKisaAd,
  weekLoading,
  weekMoving,
  zamanSummary,
  zamanOpen,
  zamanPanel,
  onToggleZaman,
  onPrevWeek,
  onNextWeek,
  onThisWeek,
  onAddAt,
  onOpenOturum,
  onQuickApprove,
  onMove,
  onSwap,
  onOpenLesson,
  onCreateTemplateForDers,
  onCreateEkDers,
}: Props) {
  const sortedLessons = useMemo(
    () =>
      [...lessons]
        .filter((s) => s.aktif !== false)
        .sort(
          (a, b) =>
            a.gun - b.gun ||
            a.baslangic.localeCompare(b.baslangic) ||
            a.id - b.id,
        ),
    [lessons],
  );

  const quotaRows = useMemo(() => {
    const assignedMap = new Map<number, number>();
    const today = new Date().toISOString().slice(0, 10);
    for (const s of sortedLessons) {
      if (s.bitis_tarihi && s.bitis_tarihi < today) continue;
      assignedMap.set(s.ders, (assignedMap.get(s.ders) || 0) + 1);
    }
    return paketDersleri.map((d) => {
      const assigned = assignedMap.get(d.id) ?? 0;
      const expected = d.haftalik_adet || 1;
      return {
        ders: d,
        assigned,
        expected,
        missing: Math.max(expected - assigned, 0),
      };
    });
  }, [paketDersleri, sortedLessons]);

  const missingTotal = useMemo(
    () => quotaRows.reduce((acc, r) => acc + r.missing, 0),
    [quotaRows],
  );

  return (
    <div className="od-prog-layout">
      <div className="od-prog-calendar-col">
        <OgrenciHaftalikTakvim
          active={active}
          weekStart={weekStart}
          periods={periods}
          slotStarts={slotStarts}
          oturumlar={oturumlar}
          holidays={holidays}
          useKisaAd={useKisaAd}
          loading={weekLoading}
          moving={weekMoving}
          zamanSummary={zamanSummary}
          zamanOpen={zamanOpen}
          onToggleZaman={onToggleZaman}
          zamanPanel={zamanPanel}
          onPrevWeek={onPrevWeek}
          onNextWeek={onNextWeek}
          onThisWeek={onThisWeek}
          onAddAt={onAddAt}
          onOpenOturum={onOpenOturum}
          onQuickApprove={onQuickApprove}
          onMove={onMove}
          onSwap={onSwap}
        />
      </div>

      <aside className="od-prog-rail" aria-label="Haftalık şablon ve paket kotaları">
        <div className="od-prog-rail-card">
          <div className="od-prog-rail-head">
            <div className="od-prog-rail-title">
              <IconSlotRepeat size={15} />
              <h2>Haftalık Şablon</h2>
              <Badge tone="secondary">{sortedLessons.length}</Badge>
            </div>
            <div className="od-prog-rail-actions">
              <button
                type="button"
                className="od-btn od-btn-secondary od-btn-sm"
                onClick={onCreateEkDers}
                title="Tek seferlik ek ders oluştur"
              >
                <IconCalendar size={13} /> Ek Ders
              </button>
              <button
                type="button"
                className="od-btn od-btn-primary od-btn-sm"
                onClick={() => onCreateTemplateForDers()}
                title="Her hafta tekrar eden şablon dersi ekle"
              >
                <IconPlus size={13} /> Şablon
              </button>
            </div>
          </div>

          {quotaRows.length > 0 && (
            <div className="od-prog-quotas">
              <div className="od-prog-section-label">
                <span>Paket Ders Hedefleri</span>
                {missingTotal > 0 ? (
                  <Badge tone="warning">{missingTotal} eksik</Badge>
                ) : (
                  <Badge tone="success">Tamam</Badge>
                )}
              </div>
              <div className="od-prog-quota-list">
                {quotaRows.map(({ ders, assigned, expected, missing }) => (
                  <div
                    key={ders.id}
                    className={`od-prog-quota-row${missing > 0 ? ' is-missing' : ' is-ready'}`}
                  >
                    <div className="od-prog-quota-info">
                      <strong>
                        {resolveDersLabel({ ders_ad: ders.ad, ders_kisa_ad: ders.kisa_ad }, useKisaAd)}
                      </strong>
                      <span>
                        {assigned} / {expected} haftalık slot
                      </span>
                    </div>
                    {missing > 0 ? (
                      <button
                        type="button"
                        className="od-prog-quota-add"
                        onClick={() => onCreateTemplateForDers(ders.id)}
                      >
                        + Ekle
                      </button>
                    ) : (
                      <span className="od-prog-quota-ok">Tamam</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="od-prog-slots">
            <div className="od-prog-section-label">
              <span>Tekrar Eden Ders Saatleri</span>
              <span className="od-cell-muted">{programs.length} program</span>
            </div>

            {sortedLessons.length === 0 ? (
              <div className="od-prog-slots-empty">
                <IconClock size={18} />
                <p>Henüz haftalık tekrar eden ders tanımlanmamış.</p>
                <button
                  type="button"
                  className="od-btn od-btn-primary od-btn-sm"
                  onClick={() => onCreateTemplateForDers()}
                >
                  <IconPlus size={13} /> İlk Şablonu Ekle
                </button>
              </div>
            ) : (
              <ul className="od-prog-slot-list">
                {sortedLessons.map((s) => {
                  const limit = slotLimitBadge(s);
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        className="od-prog-slot-item"
                        onClick={() => onOpenLesson(s)}
                        title="Şablon saatini veya öğretmeni düzenle"
                      >
                        <div className="od-prog-slot-when">
                          <span className="od-prog-slot-day">{GUN_LABELS[s.gun] || '—'}</span>
                          <strong>
                            {s.baslangic.slice(0, 5)}–{s.bitis.slice(0, 5)}
                          </strong>
                        </div>
                        <div className="od-prog-slot-body">
                          <strong>{resolveDersLabel(s, useKisaAd)}</strong>
                          <span>{s.ogretmen_ad || 'Öğretmen atanmamış'}</span>
                        </div>
                        {limit && <span className="od-prog-slot-limit">{limit}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
