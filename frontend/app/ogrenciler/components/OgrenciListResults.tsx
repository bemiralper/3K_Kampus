'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Ban,
  Calendar,
  ChevronRight,
  MoreHorizontal,
  Phone,
  UserRound,
} from 'lucide-react';
import { useOgrenciPath } from '@/components/ogrenci/OgrenciPathProvider';
import CoachPhotoLightbox from '@/components/coach/CoachPhotoLightbox';
import FloatingMenu from '@/components/finans/FloatingMenu';
import type { EgitimKalemiRow, OgrenciListColumnId } from '../lib/ogrenci-list-utils';
import { LIST_COLUMNS } from '../lib/ogrenci-list-utils';
import { trFold } from '@/lib/text-format';
import OgrenciBelgeMenu, { type OgrenciBelgeTipi } from './OgrenciBelgeMenu';

function OgrenciListPhoto({
  src,
  name,
  small = false,
  className,
}: {
  src: string;
  name: string;
  small?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className || `avatar-circle avatar-photo${small ? ' small' : ''} is-zoomable`}
        onClick={() => setOpen(true)}
        title="Fotoğrafı büyüt"
        aria-label={`${name} — fotoğrafı büyüt`}
      >
        <img src={src} alt="" />
      </button>
      {open && (
        <CoachPhotoLightbox photoUrl={src} alt={name} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

export type OgrenciRow = {
  id: number;
  kayit_id?: number;
  ad: string;
  soyad: string;
  tam_ad?: string;
  tc_kimlik_no: string;
  telefon?: string;
  aktif_mi: boolean;
  cinsiyet?: string;
  okul_no?: string;
  profil_foto?: string | null;
  sube_ad?: string;
  alan_ad?: string;
  sinif_id?: number;
  sinif_ad?: string;
  sinif_seviyesi?: string;
  kayit_tarihi?: string;
  giris_turu?: string;
  giris_turu_display?: string;
  egitim_yili?: string;
  egitim_kalemleri?: EgitimKalemiRow[];
  kalem_ozet?: string;
  koc_adi?: string;
  veli_ad_soyad?: string;
  veli_telefon?: string;
  veliler?: {
    id: number;
    ad_soyad: string;
    telefon?: string;
    telefonlar?: { numara: string; etiket?: string }[];
    yakinlik_display?: string;
  }[];
};

interface OgrenciListResultsProps {
  loading: boolean;
  students: OgrenciRow[];
  searchQuery: string;
  filterMode: 'yillik' | 'tum' | 'tum_yillar';
  activeEgitimYiliLabel?: string;
  getAvatarColor: (index: number) => string;
  getInitials: (ad: string, soyad: string) => string;
  onQuickInfo: (student: OgrenciRow) => void;
  onDelete: (student: OgrenciRow) => void;
  onBelge?: (student: OgrenciRow, tip: OgrenciBelgeTipi) => void;
  onClearSearch: () => void;
  selectedIds?: Set<number>;
  onToggleSelect?: (id: number) => void;
  onToggleSelectAll?: (ids: number[], checked: boolean) => void;
  hasKalemFilter?: boolean;
  visibleColumns: OgrenciListColumnId[];
  viewMode?: 'list' | 'cards';
}

const MAX_INLINE_KALEM = 2;

function kalemDotClass(tur: string): string {
  const known = ['grup_dersi', 'ozel_ders', 'deneme', 'ek_hizmet'];
  return known.includes(tur) ? `ogrenci-kalem-dot--${tur}` : 'ogrenci-kalem-dot--default';
}

function KalemlerCell({ ogrenci }: { ogrenci: OgrenciRow }) {
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const kalemler = ogrenci.egitim_kalemleri || [];

  if (kalemler.length === 0) {
    if (ogrenci.kalem_ozet) {
      return <span className="ogrenci-kalem-fallback">{ogrenci.kalem_ozet}</span>;
    }
    return <span className="ogrenci-kalem-empty">—</span>;
  }

  const visible = kalemler.slice(0, MAX_INLINE_KALEM);
  const hiddenCount = kalemler.length - visible.length;

  return (
    <div className="ogrenci-kalem-chips">
      {visible.map((kalem) => (
        <span
          key={`${kalem.kalem_turu}-${kalem.kalem_id}`}
          className="ogrenci-kalem-chip"
          title={`${kalem.kalem_turu_display}: ${kalem.kalem_adi}`}
        >
          <span className={`ogrenci-kalem-dot ${kalemDotClass(kalem.kalem_turu)}`} aria-hidden />
          <span className="ogrenci-kalem-chip-name">{kalem.kalem_adi}</span>
        </span>
      ))}
      {hiddenCount > 0 && (
        <>
          <button
            ref={moreRef}
            type="button"
            className="ogrenci-kalem-more"
            onClick={(e) => {
              e.stopPropagation();
              setOpen((v) => !v);
            }}
            aria-expanded={open}
            aria-label={`${hiddenCount} eğitim kalemi daha göster`}
            title={`${hiddenCount} kalem daha`}
          >
            +{hiddenCount}
          </button>
          <FloatingMenu
            open={open}
            anchorRef={moreRef}
            onClose={() => setOpen(false)}
            className="ogrenci-kalem-popover"
            minWidth={240}
          >
            <div className="ogrenci-kalem-popover-head">
              <span>Eğitim kalemleri</span>
              <span className="ogrenci-kalem-popover-count">{kalemler.length}</span>
            </div>
            <ul className="ogrenci-kalem-popover-list">
              {kalemler.map((kalem) => (
                <li key={`${kalem.kalem_turu}-${kalem.kalem_id}`} className="ogrenci-kalem-popover-item">
                  <span className={`ogrenci-kalem-dot ${kalemDotClass(kalem.kalem_turu)}`} aria-hidden />
                  <div className="ogrenci-kalem-popover-copy">
                    <strong>{kalem.kalem_adi}</strong>
                    {kalem.kalem_turu_display && <span>{kalem.kalem_turu_display}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </FloatingMenu>
        </>
      )}
    </div>
  );
}

function renderKalemChips(ogrenci: OgrenciRow) {
  return <KalemlerCell ogrenci={ogrenci} />;
}

function studentSubtitle(ogrenci: OgrenciRow, includeSinif = true): string {
  return [
    ogrenci.sinif_seviyesi,
    ogrenci.alan_ad,
    includeSinif ? ogrenci.sinif_ad : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function highlightText(text: string, query: string): React.ReactNode {
  if (!query.trim() || !text) return text;
  const foldedText = trFold(text);
  const foldedQ = trFold(query.trim());
  if (!foldedQ) return text;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let from = 0;
  let key = 0;
  while (from < foldedText.length) {
    const idx = foldedText.indexOf(foldedQ, from);
    if (idx === -1) break;
    if (idx > last) parts.push(text.slice(last, idx));
    parts.push(
      <mark key={key} className="ogrenci-search-highlight">
        {text.slice(idx, idx + foldedQ.length)}
      </mark>,
    );
    key += 1;
    last = idx + foldedQ.length;
    from = last;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.length ? parts : text;
}

function columnLabel(id: OgrenciListColumnId, hasKalemFilter: boolean): string {
  if (id === 'kalemler') return hasKalemFilter ? 'Eşleşen Kalemler' : 'Eğitim Kalemleri';
  return LIST_COLUMNS.find((c) => c.id === id)?.label || id;
}

function SkeletonCards({ count = 6 }: { count?: number }) {
  return (
    <div className="ogrenci-mobile-list" aria-label="Öğrenci kartları yükleniyor">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="ogc-card ogc-card--skeleton" aria-hidden="true">
          <div className="ogc-head">
            <div className="ogrenci-skeleton ogc-skel-avatar" />
            <div className="ogc-identity">
              <div className="ogrenci-skeleton line medium" />
              <div className="ogrenci-skeleton line short" />
            </div>
          </div>
          <div className="ogc-body">
            <div className="ogrenci-skeleton ogc-skel-chip" />
          </div>
          <div className="ogc-meta">
            <div className="ogrenci-skeleton line short" />
          </div>
          <div className="ogc-foot">
            <div className="ogrenci-skeleton ogc-skel-btn" />
            <div className="ogrenci-skeleton ogc-skel-btn" />
          </div>
        </div>
      ))}
    </div>
  );
}

function OgrenciCard({
  ogrenci,
  index,
  selected,
  showKalemler,
  searchQuery,
  getAvatarColor,
  getInitials,
  detailHref,
  onQuickInfo,
  onDelete,
  onBelge,
  onToggleSelect,
}: {
  ogrenci: OgrenciRow;
  index: number;
  selected: boolean;
  showKalemler: boolean;
  searchQuery: string;
  getAvatarColor: (index: number) => string;
  getInitials: (ad: string, soyad: string) => string;
  detailHref: string;
  onQuickInfo: (student: OgrenciRow) => void;
  onDelete: (student: OgrenciRow) => void;
  onBelge?: (student: OgrenciRow, tip: OgrenciBelgeTipi) => void;
  onToggleSelect?: (id: number) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const fullName = `${ogrenci.ad} ${ogrenci.soyad}`;
  const sub = studentSubtitle(ogrenci, false);
  const hasKalemler = (ogrenci.egitim_kalemleri?.length || 0) > 0 || Boolean(ogrenci.kalem_ozet);

  return (
    <article
      className={`ogc-card${selected ? ' is-selected' : ''}${!ogrenci.aktif_mi ? ' is-passive' : ''}`}
    >
      <div className="ogc-top">
        <div className="ogc-head">
          {ogrenci.profil_foto ? (
            <OgrenciListPhoto
              src={ogrenci.profil_foto}
              name={fullName}
              className="ogc-avatar ogc-avatar--photo"
            />
          ) : (
            <div className={`ogc-avatar ${getAvatarColor(index)}`} aria-hidden="true">
              {getInitials(ogrenci.ad, ogrenci.soyad)}
            </div>
          )}

          <div className="ogc-identity">
            <div className="ogc-name-row">
              <Link href={detailHref} className="ogc-name">
                {highlightText(fullName, searchQuery)}
              </Link>
              {!ogrenci.aktif_mi && <span className="ogc-passive-tag">Pasif</span>}
            </div>
            <span className={`ogc-sub${sub ? '' : ' is-muted'}`}>
              {sub || 'Seviye belirtilmemiş'}
            </span>
          </div>

          <div className="ogc-head-end">
            {ogrenci.sinif_ad && <span className="ogc-sinif">{ogrenci.sinif_ad}</span>}
            {onToggleSelect && (
              <label className="ogc-check-wrap" title={`${fullName} seç`}>
                <input
                  type="checkbox"
                  className="ogc-check"
                  checked={selected}
                  onChange={() => onToggleSelect(ogrenci.id)}
                  aria-label={`${fullName} seç`}
                />
              </label>
            )}
          </div>
        </div>

        {showKalemler && (
          <div className="ogc-body">
            {hasKalemler ? (
              renderKalemChips(ogrenci)
            ) : (
              <span className="ogc-empty-program">Program tanımlı değil</span>
            )}
          </div>
        )}

        <div className="ogc-meta">
          <span className={`ogc-meta-item${ogrenci.koc_adi ? ' is-assigned' : ''}`}>
            <UserRound size={12.5} strokeWidth={1.9} aria-hidden />
            <span>{ogrenci.koc_adi || 'Koç yok'}</span>
          </span>
          {ogrenci.kayit_tarihi && (
            <span className="ogc-meta-item ogc-meta-date" title={`Kayıt tarihi: ${ogrenci.kayit_tarihi}`}>
              <Calendar size={12} strokeWidth={1.9} aria-hidden />
              <span>{ogrenci.kayit_tarihi}</span>
            </span>
          )}
        </div>
      </div>

      <div className="ogc-foot">
        <div className="ogc-foot-left">
          <button
            type="button"
            className="ogc-action-btn"
            onClick={() => onQuickInfo(ogrenci)}
            title="İletişim bilgileri"
            aria-label={`${fullName} — iletişim bilgileri`}
          >
            <Phone size={13.5} strokeWidth={1.9} aria-hidden />
            <span className="ogc-action-label">İletişim</span>
          </button>
          {onBelge && (
            <OgrenciBelgeMenu student={ogrenci} onSelect={onBelge} variant="card" />
          )}
        </div>

        <div className="ogc-foot-right">
          <Link href={detailHref} className="ogc-detail-link">
            <span>Detay</span>
            <ChevronRight size={13.5} strokeWidth={2.2} aria-hidden />
          </Link>
          <button
            ref={moreRef}
            type="button"
            className="ogc-more-btn"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((v) => !v);
            }}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            aria-label={`${fullName} — diğer işlemler`}
            title="Diğer işlemler"
          >
            <MoreHorizontal size={15} strokeWidth={2} aria-hidden />
          </button>
          <FloatingMenu
            open={menuOpen}
            anchorRef={moreRef}
            onClose={() => setMenuOpen(false)}
            className="ogc-action-menu"
            minWidth={176}
            align="end"
          >
            <Link
              href={detailHref}
              role="menuitem"
              className="ogc-action-menu-item"
              onClick={() => setMenuOpen(false)}
            >
              <ArrowUpRight size={14} strokeWidth={2} aria-hidden />
              <span>Profili aç</span>
            </Link>
            <button
              type="button"
              role="menuitem"
              className="ogc-action-menu-item"
              onClick={() => {
                setMenuOpen(false);
                onQuickInfo(ogrenci);
              }}
            >
              <Phone size={14} strokeWidth={2} aria-hidden />
              <span>İletişim bilgileri</span>
            </button>
            <div className="ogc-action-menu-sep" role="separator" />
            <button
              type="button"
              role="menuitem"
              className="ogc-action-menu-item is-danger"
              onClick={() => {
                setMenuOpen(false);
                onDelete(ogrenci);
              }}
            >
              <Ban size={14} strokeWidth={2} aria-hidden />
              <span>Pasife al</span>
            </button>
          </FloatingMenu>
        </div>
      </div>
    </article>
  );
}

function SkeletonRows({
  count = 6,
  colCount,
}: {
  count?: number;
  colCount: number;
}) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <tr key={i} className="ogrenci-skeleton-row">
          <td><div className="ogrenci-skeleton line short" /></td>
          {Array.from({ length: colCount }).map((__, j) => (
            <td key={j}>
              {j === 0 ? (
                <div className="cell-with-icon">
                  <div className="ogrenci-skeleton avatar" />
                  <div style={{ flex: 1 }}>
                    <div className="ogrenci-skeleton line medium" />
                    <div className="ogrenci-skeleton line short" />
                  </div>
                </div>
              ) : (
                <div className="ogrenci-skeleton line short" />
              )}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

function renderDataCell(
  colId: OgrenciListColumnId,
  ogrenci: OgrenciRow,
  ctx: {
    index: number;
    searchQuery: string;
    getAvatarColor: (index: number) => string;
    getInitials: (ad: string, soyad: string) => string;
    href: (path: string) => string;
    onQuickInfo: (student: OgrenciRow) => void;
    onDelete: (student: OgrenciRow) => void;
    onBelge?: (student: OgrenciRow, tip: OgrenciBelgeTipi) => void;
  },
) {
  switch (colId) {
    case 'student': {
      const sub = studentSubtitle(ogrenci);
      return (
        <td key={colId}>
          <div className="cell-with-icon">
            {ogrenci.profil_foto ? (
              <OgrenciListPhoto src={ogrenci.profil_foto} name={`${ogrenci.ad} ${ogrenci.soyad}`} />
            ) : (
              <div className={`avatar-circle ${ctx.getAvatarColor(ctx.index)}`}>
                {ctx.getInitials(ogrenci.ad, ogrenci.soyad)}
              </div>
            )}
            <div className="cell-info">
              <Link href={ctx.href(String(ogrenci.id))} className="cell-primary cell-link">
                {highlightText(`${ogrenci.ad} ${ogrenci.soyad}`, ctx.searchQuery)}
              </Link>
              {sub ? (
                <span className="cell-secondary">{sub}</span>
              ) : (
                <span className="cell-secondary cell-secondary--muted">Seviye belirtilmemiş</span>
              )}
            </div>
          </div>
        </td>
      );
    }
    case 'okul_no':
      return (
        <td key={colId}>
          <span className="date-text">
            {ogrenci.okul_no ? highlightText(ogrenci.okul_no, ctx.searchQuery) : '—'}
          </span>
        </td>
      );
    case 'kalemler':
      return (
        <td key={colId} className="ogrenci-kalem-cell">
          {renderKalemChips(ogrenci)}
        </td>
      );
    case 'kayit_tarihi':
      return (
        <td key={colId}>
          <span className="date-text">{ogrenci.kayit_tarihi || '-'}</span>
        </td>
      );
    case 'egitim_yili':
      return (
        <td key={colId}>
          {ogrenci.egitim_yili ? (
            <span className="ogl-tag ogl-tag--muted">{ogrenci.egitim_yili}</span>
          ) : (
            <span className="ogrenci-kalem-empty">—</span>
          )}
        </td>
      );
    case 'koc':
      return (
        <td key={colId}>
          {ogrenci.koc_adi ? (
            <span className="ogrenci-koc-name">{ogrenci.koc_adi}</span>
          ) : (
            <span className="ogrenci-kalem-empty">—</span>
          )}
        </td>
      );
    case 'aktif_mi':
      return (
        <td key={colId}>
          <span className={`ogl-status ${ogrenci.aktif_mi ? 'ogl-status--on' : 'ogl-status--off'}`}>
            <span className="ogl-status-dot" aria-hidden />
            {ogrenci.aktif_mi ? 'Aktif' : 'Pasif'}
          </span>
        </td>
      );
    case 'tc_kimlik_no':
      return (
        <td key={colId}>
          <span className="date-text">{ogrenci.tc_kimlik_no || '—'}</span>
        </td>
      );
    case 'telefon':
      return (
        <td key={colId}>
          <span className="date-text">{ogrenci.telefon || '—'}</span>
        </td>
      );
    case 'veli_ad_soyad':
      return (
        <td key={colId}>
          {ogrenci.veliler && ogrenci.veliler.length > 0 ? (
            <div className="veli-stack">
              {ogrenci.veliler.map((veli) => (
                <div key={veli.id} className="veli-stack-item">
                  <span className="date-text">{veli.ad_soyad || '—'}</span>
                  {veli.yakinlik_display ? <span className="veli-rel">{veli.yakinlik_display}</span> : null}
                </div>
              ))}
            </div>
          ) : (
            <span className="date-text">{ogrenci.veli_ad_soyad || '—'}</span>
          )}
        </td>
      );
    case 'veli_telefon':
      return (
        <td key={colId}>
          {ogrenci.veliler && ogrenci.veliler.length > 0 ? (
            <div className="veli-stack">
              {ogrenci.veliler.map((veli) => (
                <div key={`${veli.id}-tel`} className="veli-stack-item">
                  <span className="date-text">{veli.telefon || '—'}</span>
                </div>
              ))}
            </div>
          ) : (
            <span className="date-text">{ogrenci.veli_telefon || '—'}</span>
          )}
        </td>
      );
    case 'actions':
      return (
        <td key={colId}>
          <div className="row-actions">
            <button
              type="button"
              className="row-action-btn"
              onClick={() => ctx.onQuickInfo(ogrenci)}
              title="İletişim bilgileri"
              aria-label={`${ogrenci.ad} ${ogrenci.soyad} — iletişim`}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
              </svg>
            </button>
            {ctx.onBelge && <OgrenciBelgeMenu student={ogrenci} onSelect={ctx.onBelge} />}
            <button
              className="row-action-btn danger"
              title="Pasife al"
              aria-label={`${ogrenci.ad} ${ogrenci.soyad} — pasife al`}
              type="button"
              onClick={() => ctx.onDelete(ogrenci)}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <circle cx="12" cy="12" r="10" />
                <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
              </svg>
            </button>
          </div>
        </td>
      );
    default:
      return null;
  }
}

export default function OgrenciListResults({
  loading,
  students,
  searchQuery,
  filterMode,
  activeEgitimYiliLabel,
  getAvatarColor,
  getInitials,
  onQuickInfo,
  onDelete,
  onBelge,
  onClearSearch,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  hasKalemFilter = false,
  visibleColumns,
  viewMode = 'list',
}: OgrenciListResultsProps) {
  const { href } = useOgrenciPath();
  const allIds = students.map((s) => s.id);
  const allSelected =
    allIds.length > 0 && selectedIds && allIds.every((id) => selectedIds.has(id));
  const visibleSet = new Set(visibleColumns);
  const orderedVisible = LIST_COLUMNS.map((c) => c.id).filter((id) => visibleSet.has(id));

  if (loading) {
    if (viewMode === 'cards') {
      return (
        <div className="ogrenci-results-shell ogrenci-results-shell--cards">
          <SkeletonCards />
        </div>
      );
    }
    return (
      <div
        className="ogrenci-table-wrap"
        tabIndex={0}
        role="region"
        aria-label="Öğrenci listesi tablosu yükleniyor"
      >
        <table className="table-modern ogrenci-desktop-table">
          <caption className="sr-only">Öğrenci listesi</caption>
          <thead>
            <tr>
              <th scope="col" style={{ width: 34 }}>
                <span className="sr-only">Seçim</span>
              </th>
              {orderedVisible.map((id) => (
                <th key={id} scope="col" style={id === 'actions' ? { width: 102, textAlign: 'right' } : undefined}>
                  {columnLabel(id, hasKalemFilter)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <SkeletonRows colCount={orderedVisible.length} />
          </tbody>
        </table>
      </div>
    );
  }

  if (students.length === 0) {
    const isSearch = Boolean(searchQuery.trim());
    return (
      <div className="ogrenci-empty">
        <div className="ogrenci-empty-visual" aria-hidden>
          {isSearch ? (
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="11" cy="11" r="8" />
              <path d="M21 21l-4.35-4.35" />
            </svg>
          ) : (
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          )}
        </div>
        <h4>
          {isSearch
            ? 'Aramanızla eşleşen öğrenci yok'
            : filterMode === 'yillik'
              ? `${activeEgitimYiliLabel || 'Bu yıl'} kayıtlı öğrenci yok`
              : 'Henüz öğrenci eklenmemiş'}
        </h4>
        <p>
          {isSearch
            ? `"${searchQuery}" için sonuç bulunamadı. Farklı bir anahtar kelime deneyin veya filtreleri temizleyin.`
            : filterMode === 'yillik'
              ? 'Bu eğitim yılı için öğrenci kaydı yapın veya başka bir yıl seçin.'
              : 'İlk öğrencinizi ekleyerek başlayın.'}
        </p>
        <div className="ogrenci-empty-actions">
          {isSearch && (
            <button type="button" className="ogl-btn ogl-btn--ghost" onClick={onClearSearch}>
              Aramayı temizle
            </button>
          )}
          <Link href={href("yeni-kayit")} className="ogl-btn ogl-btn--primary">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Öğrenci Kayıt
          </Link>
        </div>
      </div>
    );
  }

  const cellCtx = {
    searchQuery,
    getAvatarColor,
    getInitials,
    href,
    onQuickInfo,
    onDelete,
    onBelge,
  };

  return (
    <div className={`ogrenci-results-shell ogrenci-results-shell--${viewMode}`}>
      <div className="ogrenci-mobile-list">
        {students.map((ogrenci, index) => (
          <OgrenciCard
            key={ogrenci.kayit_id || ogrenci.id}
            ogrenci={ogrenci}
            index={index}
            selected={selectedIds?.has(ogrenci.id) || false}
            showKalemler={visibleSet.has('kalemler')}
            searchQuery={searchQuery}
            getAvatarColor={getAvatarColor}
            getInitials={getInitials}
            detailHref={href(String(ogrenci.id))}
            onQuickInfo={onQuickInfo}
            onDelete={onDelete}
            onBelge={onBelge}
            onToggleSelect={onToggleSelect}
          />
        ))}
      </div>

      <div
        className="ogrenci-table-wrap"
        tabIndex={0}
        role="region"
        aria-label="Öğrenci listesi tablosu"
      >
        <table className="table-modern ogrenci-desktop-table">
          <caption className="sr-only">Öğrenci listesi</caption>
          <thead>
            <tr>
              <th scope="col" style={{ width: 34 }}>
                {onToggleSelectAll ? (
                  <input
                    type="checkbox"
                    className="ogrenci-row-checkbox"
                    checked={allSelected}
                    onChange={(e) => onToggleSelectAll(allIds, e.target.checked)}
                    aria-label="Tümünü seç"
                  />
                ) : (
                  <span className="sr-only">Seçim</span>
                )}
              </th>
              {orderedVisible.map((id) => (
                <th key={id} scope="col" style={id === 'actions' ? { width: 108, textAlign: 'right' } : undefined}>
                  {columnLabel(id, hasKalemFilter)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {students.map((ogrenci, index) => (
              <tr
                key={ogrenci.kayit_id || ogrenci.id}
                className={selectedIds?.has(ogrenci.id) ? 'is-selected' : undefined}
              >
                <td>
                  {onToggleSelect && (
                    <input
                      type="checkbox"
                      className="ogrenci-row-checkbox"
                      checked={selectedIds?.has(ogrenci.id) || false}
                      onChange={() => onToggleSelect(ogrenci.id)}
                      aria-label={`${ogrenci.ad} ${ogrenci.soyad} seç`}
                    />
                  )}
                </td>
                {orderedVisible.map((colId) =>
                  renderDataCell(colId, ogrenci, { ...cellCtx, index }),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
