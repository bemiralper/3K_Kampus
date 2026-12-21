'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  LayoutGrid,
  List,
  Search,
  Shuffle,
  X,
} from 'lucide-react';
import { resolveCoachPhotoUrl } from '@/lib/coach-media';
import { SCHEDULE_PREFERENCES } from '../types';
import type { PreviewStudent, SeatingMode, SessionCreateForm } from '../types';
import type { PlannedRoom, SeatedStudent } from './seating';
import s from './stepSeatingPanel.module.css';

const MODE_OPTIONS: { value: SeatingMode; label: string; hint: string }[] = [
  { value: 'shuffle', label: 'Karışık', hint: 'Tüm salonlara dengeli rastgele dağıtım' },
  { value: 'cross', label: 'Çapraz', hint: 'Farklı seviye/sınıfları yan yana getirmemeye çalışır' },
  { value: 'sequential', label: 'Sıralı', hint: 'Türkçe soyad sırasıyla (A–Z) yerleştirir' },
];

const ROOM_PAGE_STEP = 30;

const normTr = (v: string) =>
  (v || '').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');

function initials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr');
}

function SeatAvatar({
  foto,
  name,
  onZoom,
}: {
  foto?: string | null;
  name: string;
  onZoom: (src: string, alt: string) => void;
}) {
  const [broken, setBroken] = useState(false);
  const src = resolveCoachPhotoUrl(foto);
  if (src && !broken) {
    return (
      <button
        type="button"
        className={s.avatarBtn}
        aria-label={`${name} fotoğrafını büyüt`}
        onClick={e => {
          e.stopPropagation();
          onZoom(src, name);
        }}
      >
        <img src={src} alt="" onError={() => setBroken(true)} />
      </button>
    );
  }
  return (
    <span className={s.avatar} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export type SwapPick = {
  student_id: number;
  full_name: string;
  room_index: number;
  room_name: string;
  seat_no: number;
  session_index?: number;
};

export type StepSeatingPanelProps = {
  plannedRooms: PlannedRoom[];
  unplaced: { student: PreviewStudent; session_index?: number }[];
  sessions: SessionCreateForm[];
  totalRequired: number;
  onGlobalShuffle: () => void;
  onRoomShuffle: (originalIndex: number) => void;
  onRoomModeChange: (originalIndex: number, mode: SeatingMode) => void;
  onSwapStudents: (a: SwapPick, b: SwapPick) => void;
  onMoveToEmptySeat: (pick: SwapPick, targetRoomIndex: number, targetSeatNo: number) => void;
  onGoRooms?: () => void;
};

/** Adım 5 — Modern Oturma Düzeni & Koltuk Planı (arama, salon bazlı karıştırma, swap, koltuk gridi). */
export default function StepSeatingPanel({
  plannedRooms,
  unplaced,
  sessions,
  totalRequired,
  onGlobalShuffle,
  onRoomShuffle,
  onRoomModeChange,
  onSwapStudents,
  onMoveToEmptySeat,
  onGoRooms,
}: StepSeatingPanelProps) {
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [roomLimits, setRoomLimits] = useState<Record<string, number>>({});
  const [swapPick, setSwapPick] = useState<SwapPick | null>(null);
  const [zoom, setZoom] = useState<{ src: string; alt: string } | null>(null);

  useEffect(() => {
    if (!zoom && !swapPick) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zoom) setZoom(null);
        else setSwapPick(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom, swapPick]);

  const stats = useMemo(() => {
    let seatedCount = 0;
    let totalSeats = 0;
    for (const rm of plannedRooms) {
      seatedCount += rm.students.length;
      totalSeats += rm.usable_seats.length;
    }
    const freeSeats = Math.max(0, totalSeats - seatedCount);
    return { seatedCount, totalSeats, freeSeats };
  }, [plannedRooms]);

  const qNorm = normTr(query);
  const matchesStudent = (st: SeatedStudent) => {
    if (!qNorm) return true;
    const hay = normTr(`${st.full_name} ${st.okul_no || ''} ${st.sinif || ''} ${st.sinif_seviyesi || ''} sıra ${st.seat_no} ${st.room_name}`);
    return hay.includes(qNorm);
  };

  const toPick = (st: SeatedStudent): SwapPick => ({
    student_id: st.student_id,
    full_name: st.full_name,
    room_index: st.room_index,
    room_name: st.room_name,
    seat_no: st.seat_no,
    session_index: st.session_index,
  });

  const handleStudentSwapClick = (st: SeatedStudent) => {
    const clicked = toPick(st);
    if (!swapPick) {
      setSwapPick(clicked);
      return;
    }
    if (
      swapPick.student_id === clicked.student_id
      && swapPick.session_index === clicked.session_index
    ) {
      setSwapPick(null);
      return;
    }
    if (swapPick.session_index !== clicked.session_index) {
      setSwapPick(clicked);
      return;
    }
    onSwapStudents(swapPick, clicked);
    setSwapPick(null);
  };

  const renderRoomCard = (rm: PlannedRoom, keyPrefix: string) => {
    const rKey = `${keyPrefix}-${rm.room_index}`;
    const isCollapsed = !qNorm && collapsed.has(rKey);
    const matchingRows = qNorm ? rm.students.filter(matchesStudent) : rm.students;
    if (qNorm && matchingRows.length === 0) return null;

    const limit = roomLimits[rKey] ?? ROOM_PAGE_STEP;
    const visibleRows = qNorm ? matchingRows : matchingRows.slice(0, limit);
    const remaining = Math.max(0, matchingRows.length - visibleRows.length);
    const free = Math.max(0, rm.usable_seats.length - rm.students.length);
    const pct = rm.usable_seats.length > 0
      ? Math.min(100, Math.round((rm.students.length / rm.usable_seats.length) * 100))
      : 0;
    const bySeat = new Map(rm.students.map(st => [st.seat_no, st]));
    const passiveSet = new Set(rm.passive_seats);
    const currentModeMeta = MODE_OPTIONS.find(m => m.value === rm.seating_mode);

    return (
      <section key={rKey} className={s.roomCard}>
        <div className={s.roomHead}>
          <div className={s.roomHeadLeft}>
            <button
              type="button"
              className={s.collapseBtn}
              aria-expanded={!isCollapsed}
              aria-label={isCollapsed ? `${rm.room_name} aç` : `${rm.room_name} daralt`}
              onClick={() => setCollapsed(prev => {
                const next = new Set(prev);
                if (next.has(rKey)) next.delete(rKey);
                else next.add(rKey);
                return next;
              })}
            >
              <ChevronDown size={15} className={`${s.chevron} ${!isCollapsed ? s.chevronOpen : ''}`} />
            </button>
            <div className={s.roomTitleGroup}>
              <div className={s.roomName}>
                <span>{rm.room_name}</span>
              </div>
              <span className={s.roomStats}>
                {rm.students.length} / {rm.usable_seats.length} öğrenci
                {free > 0 ? ` · ${free} boş` : ''}
                {rm.passive_seats.length > 0 ? ` · ${rm.passive_seats.length} pasif` : ''}
                {qNorm ? ` · ${matchingRows.length} eşleşme` : ''}
              </span>
            </div>
          </div>

          <div className={s.roomHeadRight}>
            <div className={s.seg} role="radiogroup" aria-label={`${rm.room_name} oturma kuralı`}>
              {MODE_OPTIONS.map(m => (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={rm.seating_mode === m.value}
                  title={m.hint}
                  className={rm.seating_mode === m.value ? s.segBtnOn : s.segBtn}
                  onClick={() => {
                    setSwapPick(null);
                    onRoomModeChange(rm.original_index, m.value);
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {rm.seating_mode !== 'sequential' && (
              <button
                type="button"
                className={s.shuffleRoomBtn}
                title={`${rm.room_name} için ${currentModeMeta?.label || ''} dağılımını yenile`}
                onClick={() => {
                  setSwapPick(null);
                  onRoomShuffle(rm.original_index);
                }}
              >
                <Shuffle size={13} />
                Karıştır
              </button>
            )}
          </div>
        </div>

        <div className={s.miniBar}>
          <div
            className={`${s.miniBarFill} ${free === 0 && rm.students.length > 0 ? s.miniBarFillGood : ''}`}
            style={{ width: `${pct}%` }}
          />
        </div>

        {!isCollapsed && (
          view === 'list' ? (
            <>
              <div className={s.rows}>
                {visibleRows.length === 0 ? (
                  <div style={{ padding: '18px 14px', fontSize: 12.5, color: 'var(--st-mute)' }}>
                    Bu salona yerleşen öğrenci yok.
                  </div>
                ) : visibleRows.map(st => {
                  const isSource = swapPick?.student_id === st.student_id
                    && swapPick?.session_index === st.session_index;
                  const canSwapTarget = Boolean(
                    swapPick && !isSource && swapPick.session_index === st.session_index,
                  );
                  const isWeekend = st.schedule_group === 'HAFTA_SONU';
                  const metaText = [
                    st.okul_no ? `#${st.okul_no}` : '',
                    st.sinif || st.sinif_seviyesi || 'Sınıfsız',
                  ].filter(Boolean).join(' · ');

                  return (
                    <div
                      key={`${rKey}-${st.student_id}-${st.seat_no}`}
                      className={`${s.row} ${isSource ? s.rowSwapSource : ''} ${canSwapTarget ? s.rowSwapTarget : ''}`}
                      onClick={canSwapTarget ? () => handleStudentSwapClick(st) : undefined}
                    >
                      <span className={s.seatChip} title={`Sıra ${st.seat_no}`}>{st.seat_no}</span>
                      <div className={s.studentCell}>
                        <SeatAvatar
                          foto={st.profil_foto}
                          name={st.full_name}
                          onZoom={(src, alt) => setZoom({ src, alt })}
                        />
                        <div className={s.studentText}>
                          <span className={s.name}>{st.full_name}</span>
                          <span className={s.meta}>{metaText}</span>
                        </div>
                      </div>
                      <div className={s.badges}>
                        <span className={`${s.badge} ${isWeekend ? s.badgeWeekend : ''}`}>
                          {isWeekend ? 'Hafta Sonu' : 'Hafta İçi'}
                        </span>
                      </div>
                      <div className={s.swapCell} style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className={isSource ? s.swapBtnActive : s.swapBtn}
                          onClick={e => {
                            e.stopPropagation();
                            handleStudentSwapClick(st);
                          }}
                        >
                          <ArrowLeftRight size={12} />
                          {isSource ? 'Seçili' : canSwapTarget ? 'Değiştir' : 'Takas'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {!qNorm && remaining > 0 && (
                <div className={s.moreBar}>
                  <span className={s.moreMeta}>
                    {visibleRows.length} / {matchingRows.length} öğrenci gösteriliyor
                  </span>
                  <button
                    type="button"
                    className={s.moreBtn}
                    onClick={() => setRoomLimits(prev => ({ ...prev, [rKey]: matchingRows.length }))}
                  >
                    Tümünü göster ({matchingRows.length})
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className={s.seatGrid}>
              {rm.all_seats.map(seatNo => {
                if (passiveSet.has(seatNo)) {
                  return (
                    <div key={seatNo} className={s.seatTilePassive}>
                      <div className={s.seatTileTop}>
                        <span className={s.seatTileNo}>Sıra {seatNo}</span>
                      </div>
                      <span className={s.seatTileMeta}>Pasif</span>
                    </div>
                  );
                }
                const st = bySeat.get(seatNo);
                if (!st) {
                  const canMove = Boolean(swapPick && swapPick.session_index === rm.session_index);
                  return (
                    <button
                      key={seatNo}
                      type="button"
                      disabled={!canMove}
                      className={`${s.seatTileEmpty} ${canMove ? s.seatTileEmptyClickable : ''}`}
                      onClick={() => {
                        if (!canMove || !swapPick) return;
                        onMoveToEmptySeat(swapPick, rm.room_index, seatNo);
                        setSwapPick(null);
                      }}
                    >
                      <div className={s.seatTileTop}>
                        <span className={s.seatTileNo}>Sıra {seatNo}</span>
                      </div>
                      <span className={s.seatTileMeta}>{canMove ? 'Buraya taşı' : 'Boş'}</span>
                    </button>
                  );
                }
                const isMatch = matchesStudent(st);
                const isSource = swapPick?.student_id === st.student_id
                  && swapPick?.session_index === st.session_index;
                return (
                  <button
                    key={seatNo}
                    type="button"
                    className={`${s.seatTile} ${isSource ? s.seatTileSelected : ''} ${qNorm && !isMatch ? s.seatTileDim : ''}`}
                    onClick={() => handleStudentSwapClick(st)}
                  >
                    <div className={s.seatTileTop}>
                      <span className={s.seatTileNo}>Sıra {seatNo}</span>
                      {isSource && <ArrowLeftRight size={11} color="var(--st-brand)" />}
                    </div>
                    <span className={s.seatTileName}>{st.full_name}</span>
                    <span className={s.seatTileMeta}>{st.sinif || st.sinif_seviyesi || '—'}</span>
                  </button>
                );
              })}
            </div>
          )
        )}
      </section>
    );
  };

  const hasAnyRooms = plannedRooms.length > 0;
  const searchHasHits = qNorm
    ? plannedRooms.some(rm => rm.students.some(matchesStudent))
    : true;

  return (
    <div className={s.wrap}>
      {/* ── Üst Kontrol Çubuğu ────────────────────────────────────────────── */}
      <section className={s.topCard}>
        <div className={s.topRow}>
          <div className={s.kpiStrip}>
            <span className={`${s.kpiPill} ${unplaced.length === 0 && stats.seatedCount > 0 ? s.kpiPillGood : ''}`}>
              Yerleşen
              <span className={s.kpiNum}>
                {sessions.length > 1 ? stats.seatedCount : `${stats.seatedCount} / ${totalRequired}`}
              </span>
            </span>
            <span className={s.kpiPill}>
              Boş yer
              <span className={s.kpiNum}>{stats.freeSeats}</span>
            </span>
            {unplaced.length > 0 && (
              <span className={`${s.kpiPill} ${s.kpiPillDanger}`}>
                Yerleşemeyen
                <span className={s.kpiNum}>{unplaced.length}</span>
              </span>
            )}
          </div>

          <div className={s.topActions}>
            <div className={s.seg} role="tablist" aria-label="Görünüm">
              <button
                type="button"
                role="tab"
                aria-selected={view === 'list'}
                className={view === 'list' ? s.segBtnOn : s.segBtn}
                onClick={() => setView('list')}
              >
                <List size={13} />
                Liste
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'grid'}
                className={view === 'grid' ? s.segBtnOn : s.segBtn}
                onClick={() => setView('grid')}
              >
                <LayoutGrid size={13} />
                Koltuk Planı
              </button>
            </div>
            {hasAnyRooms && stats.seatedCount > 0 && (
              <button
                type="button"
                className={s.primaryBtn}
                onClick={() => {
                  setSwapPick(null);
                  onGlobalShuffle();
                }}
              >
                <Shuffle size={14} />
                Tümünü karıştır
              </button>
            )}
          </div>
        </div>

        {hasAnyRooms && stats.seatedCount > 0 && (
          <div className={s.searchRow}>
            <div className={s.searchBox}>
              <Search size={13} className={s.searchIcon} />
              <input
                type="text"
                className={s.searchInput}
                placeholder="Öğrenci, okul no, sınıf veya sıra ara…"
                aria-label="Oturma planında ara"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className={s.searchClear}
                  aria-label="Aramayı temizle"
                  onClick={() => setQuery('')}
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <span className={s.modeHintText}>
              Takas için önce bir öğrenciye, ardından değiştireceğiniz öğrenciye veya boş koltuğa tıklayın.
            </span>
          </div>
        )}
      </section>

      {/* ── Swap Aktif Şeridi ─────────────────────────────────────────────── */}
      {swapPick && (
        <div className={s.swapBanner} role="status">
          <span>
            <b>{swapPick.full_name}</b> ({swapPick.room_name} · Sıra {swapPick.seat_no}) seçildi — değiştirmek için başka bir öğrenciye{view === 'grid' ? ' veya boş koltuğa' : ''} tıklayın.
          </span>
          <button type="button" className={s.swapCancel} onClick={() => setSwapPick(null)}>
            Vazgeç
          </button>
        </div>
      )}

      {/* ── Yerleşemeyen Öğrenciler ───────────────────────────────────────── */}
      {unplaced.length > 0 && (
        <section className={s.unplacedCard} role="alert">
          <div className={s.unplacedHead}>
            <span>{unplaced.length} öğrenci kapasite yetersizliği nedeniyle yerleşemedi</span>
            {onGoRooms && (
              <button type="button" className={s.goRoomsBtn} onClick={onGoRooms}>
                Salon kapasitesini artır
              </button>
            )}
          </div>
          <div className={s.unplacedChips}>
            {unplaced.slice(0, 12).map((u, idx) => (
              <span key={`${u.session_index ?? 'x'}-${u.student.student_id}-${idx}`} className={s.unplacedChip}>
                {u.student.full_name}
              </span>
            ))}
            {unplaced.length > 12 && (
              <span className={s.unplacedChip}>+{unplaced.length - 12} kişi daha</span>
            )}
          </div>
        </section>
      )}

      {/* ── Salonlar ──────────────────────────────────────────────────────── */}
      {!hasAnyRooms || (stats.seatedCount === 0 && unplaced.length === 0) ? (
        <div className={s.empty}>
          <b>Yerleşecek öğrenci veya salon yok</b>
          <span>Önce katılımcı listesi ve en az bir sınav salonu tanımlayın.</span>
          {onGoRooms && (
            <button type="button" className={s.emptyBtn} onClick={onGoRooms}>
              Salonlara dön
            </button>
          )}
        </div>
      ) : !searchHasHits ? (
        <div className={s.empty}>
          <b>Aramaya uyan öğrenci bulunamadı</b>
          <span>Farklı bir ad, okul no, sınıf veya sıra numarası deneyin.</span>
          <button type="button" className={s.emptyBtn} onClick={() => setQuery('')}>
            Aramayı temizle
          </button>
        </div>
      ) : sessions.length > 1 ? (
        sessions.map((sess, si) => {
          const pref = SCHEDULE_PREFERENCES.find(p => p.value === sess.schedule_preference)?.label;
          const sessRooms = plannedRooms.filter(rm => rm.session_index === si);
          const sessSeated = sessRooms.reduce((acc, rm) => acc + rm.students.length, 0);
          return (
            <div key={si} className={s.sessionSection}>
              <div className={s.sessionHead}>
                <span className={s.sessionTitle}>{sess.name || `${si + 1}. Oturum`}</span>
                <span className={s.sessionMeta}>
                  {pref ? `${pref} · ` : ''}{sessSeated} öğrenci
                </span>
              </div>
              {sessRooms.length === 0 ? (
                <div className={s.empty}>
                  <b>Bu oturum için salon yok</b>
                  <span>Salonlar adımından bu oturuma salon bağlayın.</span>
                </div>
              ) : (
                sessRooms.map(rm => renderRoomCard(rm, `s-${si}`))
              )}
            </div>
          );
        })
      ) : (
        plannedRooms.map(rm => renderRoomCard(rm, 'single'))
      )}

      {/* ── Fotoğraf Büyütme ──────────────────────────────────────────────── */}
      {zoom && (
        <button
          type="button"
          className={s.zoom}
          aria-label="Fotoğrafı kapat"
          onClick={() => setZoom(null)}
        >
          <img src={zoom.src} alt={zoom.alt} />
        </button>
      )}
    </div>
  );
}
