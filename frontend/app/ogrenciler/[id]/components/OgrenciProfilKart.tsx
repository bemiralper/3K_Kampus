"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { getOdemeTakipBasePath } from "@/lib/muhasebe-routes";
import {
  Check,
  Copy,
  GraduationCap,
  IdCard,
  Mail,
  MapPin,
  MoreHorizontal,
  Pencil,
  Phone,
  Plus,
  Sparkles,
  UserX,
  X,
} from "lucide-react";
import { OgrenciDetay } from "../types";
import { getInitials, calculateAge, formatPhoneDisplay } from "../utils";
import WhatsAppChatButton from "@/components/communication/WhatsAppChatButton";
import ProfilFotoUpload from "./ProfilFotoUpload";
import OgrenciKocAtama from "./OgrenciKocAtama";

interface OgrenciProfilKartProps {
  data: OgrenciDetay;
  onEditClick?: (step?: 'kisisel' | 'iletisim' | 'egitim') => void;
  onDeactivateClick?: () => void;
  onPhotoUpdate?: (newPhotoUrl: string | null) => void;
  onJumpToTab?: (tab: 'veli' | 'finans' | 'notlar') => void;
  showEkHizmetler?: boolean;
}

export default function OgrenciProfilKart({
  data,
  onEditClick,
  onDeactivateClick,
  onPhotoUpdate,
  onJumpToTab,
  showEkHizmetler = true,
}: OgrenciProfilKartProps) {
  const pathname = usePathname();
  const odemeBase = getOdemeTakipBasePath(pathname);
  const age = calculateAge(data.dogum_tarihi);
  const [showLightbox, setShowLightbox] = useState(false);
  const [copiedField, setCopiedField] = useState<'tc' | 'phone' | null>(null);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showLightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowLightbox(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showLightbox]);

  useEffect(() => {
    if (!showMoreMenu) return;
    const onClickOutside = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMoreMenu(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showMoreMenu]);

  const handleCopy = async (value: string, field: 'tc' | 'phone') => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const el = document.createElement('textarea');
        el.value = value;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopiedField(field);
      setTimeout(() => setCopiedField((cur) => (cur === field ? null : cur)), 1800);
    } catch {
      /* pano erişimi reddedildiyse sessizce geç */
    }
  };

  const isMezun =
    data.sinif_seviyesi?.ad?.toLowerCase().includes("mezun") ||
    data.sinif_seviyesi?.kod?.toLowerCase().includes("mezun");
  const schoolLabel = isMezun ? "Mezun Olduğu Okul" : "Geldiği Okul";
  const schoolDisplay = data.school_ad || data.geldigi_okul || "";
  const isDenemeOgrencisi = data.kayit_turu === "gunu_birlik";
  const sinifDisplay = data.donem_sinif?.ad || data.sinif?.ad || "";
  const photoUrl = data.profil_foto || null;
  const primaryVeli = data.veliler?.find((v) => v.varsayilan) || data.veliler?.[0] || null;
  const primaryVeliPhone = primaryVeli?.telefon || primaryVeli?.telefonlar?.[0]?.numara || null;
  const veliCount = data.veliler?.length || 0;

  // ZERO duplication: age & program live exclusively in their dedicated tiles below
  const subtitleParts = [
    data.sinif_seviyesi?.ad,
    data.alan?.ad,
    age ? `${age} yaş` : null,
    data.okul_no ? `No: ${data.okul_no}` : null,
  ].filter(Boolean) as string[];

  const hasMoreActions = Boolean(onEditClick || onDeactivateClick);

  return (
    <>
      {showLightbox && photoUrl && (
        <div
          className="ogd-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Profil fotoğrafı önizleme"
          onClick={() => setShowLightbox(false)}
        >
          <button
            type="button"
            className="ogd-lightbox-close"
            onClick={() => setShowLightbox(false)}
            aria-label="Kapat"
          >
            <X size={20} strokeWidth={2.2} />
          </button>
          <div className="ogd-lightbox-frame" onClick={(e) => e.stopPropagation()}>
            <img src={photoUrl} alt={data.tam_ad} />
          </div>
          <div className="ogd-lightbox-caption">{data.tam_ad}</div>
        </div>
      )}

      <section className="ogd-hero-bento" aria-label="Öğrenci profil özeti">
        {/* LEFT (5 cols): Luminous Pearl Profile Card */}
        <article className={`ogd-profile-card${showMoreMenu ? ' is-menu-open' : ''}`}>
          <div className="ogd-profile-top">
            <div className="ogd-profile-identity">
              <div className="ogd-avatar-shell">
                <div className="ogd-avatar-ring">
                  {photoUrl ? (
                    <button
                      type="button"
                      className="ogd-avatar-btn"
                      onClick={() => setShowLightbox(true)}
                      title="Fotoğrafı büyüt"
                    >
                      <img src={photoUrl} alt={data.tam_ad} />
                    </button>
                  ) : (
                    <div className="ogd-avatar-fallback" aria-hidden>
                      {getInitials(data.ad, data.soyad)}
                    </div>
                  )}
                </div>

                {onPhotoUpdate && (
                  <ProfilFotoUpload
                    ogrenciId={data.id}
                    currentPhoto={data.profil_foto}
                    onSuccess={onPhotoUpdate}
                  />
                )}
              </div>

              <div className="ogd-profile-copy">
                <div className="ogd-name-row">
                  <h1 className="ogd-name">{data.tam_ad}</h1>
                  <span className={`ogd-status-pill ${data.aktif_mi ? 'is-active' : 'is-inactive'}`}>
                    <span className="ogd-status-dot" aria-hidden />
                    {data.aktif_mi ? 'Aktif' : 'Pasif'}
                  </span>
                </div>
                {subtitleParts.length > 0 && (
                  <p className="ogd-subtitle">
                    {subtitleParts.map((part, idx) => (
                      <span key={`${part}-${idx}`}>
                        {idx > 0 && <span className="ogd-sep"> · </span>}
                        {idx === 0 ? <strong>{part}</strong> : part}
                      </span>
                    ))}
                  </p>
                )}
              </div>
            </div>
          </div>

          {!isDenemeOgrencisi && (
            <div className="ogd-profile-coach">
              <OgrenciKocAtama studentId={data.id} studentName={data.tam_ad} />
            </div>
          )}

          {/* Compact Quick-Glance Stats (balanced density, zero dead space) */}
          <div className="ogd-profile-stats">
            <button
              type="button"
              className="ogd-profile-stat"
              onClick={() => onJumpToTab?.('veli')}
              title="Veli sekmesine git"
            >
              <span className="ogd-profile-stat-label">Kayıtlı Veli</span>
              <span className="ogd-profile-stat-val">
                {veliCount > 0 ? `${veliCount} kişi` : 'Yok'}
              </span>
            </button>
            <div className="ogd-profile-stat">
              <span className="ogd-profile-stat-label">Öğrenci No</span>
              <span className="ogd-profile-stat-val ogd-mono">{data.okul_no || '—'}</span>
            </div>
          </div>

          <div className="ogd-profile-actions">
            {data.telefon ? (
              <a
                href={`tel:${data.telefon.replace(/[^+\d]/g, '')}`}
                className="ogd-btn"
                title="Telefonla ara"
              >
                <Phone size={15} strokeWidth={2.1} />
                Ara
              </a>
            ) : primaryVeliPhone ? (
              <a
                href={`tel:${primaryVeliPhone.replace(/[^+\d]/g, '')}`}
                className="ogd-btn"
                title={`Birincil veliyi ara (${primaryVeli?.tam_ad || 'Veli'})`}
              >
                <Phone size={15} strokeWidth={2.1} />
                Veli Ara
              </a>
            ) : null}
            {data.telefon && data.whatsapp_uygun !== false ? (
              <WhatsAppChatButton
                phone={data.telefon}
                ogrenciId={data.id}
                contactLabel={`${data.ad} ${data.soyad}`.trim()}
                className="ogd-btn"
                title="WhatsApp mesajı gönder"
                size={15}
                variant="pill"
                label="Mesaj"
              />
            ) : primaryVeli && primaryVeliPhone ? (
              <WhatsAppChatButton
                phone={primaryVeliPhone}
                ogrenciId={data.id}
                veliId={primaryVeli.id}
                contactLabel={primaryVeli.tam_ad || `${primaryVeli.ad} ${primaryVeli.soyad}`.trim()}
                className="ogd-btn"
                title={`Veliye WhatsApp mesajı (${primaryVeli.tam_ad || 'Veli'})`}
                size={15}
                variant="pill"
                label="Veli Mesaj"
              />
            ) : null}
            {onEditClick && (
              <button
                type="button"
                className="ogd-btn ogd-btn-primary"
                onClick={() => onEditClick('kisisel')}
              >
                <Pencil size={15} strokeWidth={2.1} />
                Düzenle
              </button>
            )}
            {hasMoreActions && (
              <div className="ogd-more-wrap" ref={moreRef}>
                <button
                  type="button"
                  className="ogd-btn ogd-btn-icon"
                  aria-label="Diğer işlemler"
                  aria-expanded={showMoreMenu}
                  onClick={() => setShowMoreMenu((prev) => !prev)}
                >
                  <MoreHorizontal size={17} strokeWidth={2.2} />
                </button>
                {showMoreMenu && (
                  <div className="ogd-more-menu" role="menu">
                    {onEditClick && (
                      <>
                        <button
                          type="button"
                          className="ogd-more-item"
                          role="menuitem"
                          onClick={() => {
                            setShowMoreMenu(false);
                            onEditClick('iletisim');
                          }}
                        >
                          <Phone size={15} strokeWidth={2} />
                          İletişim bilgilerini düzenle
                        </button>
                        <button
                          type="button"
                          className="ogd-more-item"
                          role="menuitem"
                          onClick={() => {
                            setShowMoreMenu(false);
                            onEditClick('egitim');
                          }}
                        >
                          <GraduationCap size={15} strokeWidth={2} />
                          Eğitim bilgilerini düzenle
                        </button>
                      </>
                    )}
                    {onDeactivateClick && (
                      <button
                        type="button"
                        className="ogd-more-item is-danger"
                        role="menuitem"
                        onClick={() => {
                          setShowMoreMenu(false);
                          onDeactivateClick();
                        }}
                      >
                        <UserX size={15} strokeWidth={2} />
                        Öğrenciyi pasife al
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </article>

        {/* RIGHT (7 cols): 4 Floating Pearl Clay Mini-Bento Tiles */}
        <div className="ogd-bento-tiles">
          {/* Tile 1: Kimlik */}
          <article className="ogd-tile">
            <div className="ogd-tile-head">
              <h2 className="ogd-tile-title">
                <span className="ogd-tile-icon"><IdCard size={16} strokeWidth={2} /></span>
                Kimlik
              </h2>
            </div>
            <div className="ogd-tile-body">
              <div className="ogd-kv">
                <span className="ogd-kv-label">TC Kimlik No</span>
                <span className="ogd-kv-value ogd-mono">
                  {data.tc_kimlik_no ? (
                    <>
                      <span>{data.tc_kimlik_no}</span>
                      <button
                        type="button"
                        onClick={() => handleCopy(data.tc_kimlik_no!, 'tc')}
                        className={`ogd-icon-copy${copiedField === 'tc' ? ' is-copied' : ''}`}
                        title="TC Kimlik No kopyala"
                        aria-label="TC Kimlik No kopyala"
                      >
                        {copiedField === 'tc' ? <Check size={12} strokeWidth={2.6} /> : <Copy size={12} strokeWidth={2.2} />}
                        {copiedField === 'tc' ? 'Kopyalandı' : 'Kopyala'}
                      </button>
                    </>
                  ) : (
                    <span className="ogd-kv-muted">—</span>
                  )}
                </span>
              </div>
              <div className="ogd-kv">
                <span className="ogd-kv-label">Doğum Tarihi &amp; Cinsiyet</span>
                <span className="ogd-kv-value ogd-mono">
                  {data.dogum_tarihi || <span className="ogd-kv-muted">—</span>}
                  {data.cinsiyet_display ? <span className="ogd-kv-muted">· {data.cinsiyet_display}</span> : null}
                </span>
              </div>
              <div className="ogd-kv">
                <span className="ogd-kv-label">Kayıt Tarihi{data.giris_turu_display ? ' & Giriş Türü' : ''}</span>
                <span className="ogd-kv-value ogd-mono">
                  {data.kayit_tarihi || <span className="ogd-kv-muted">—</span>}
                  {data.giris_turu_display ? <span className="ogd-kv-muted">· {data.giris_turu_display}</span> : null}
                </span>
              </div>
            </div>
          </article>

          {/* Tile 2: Akademik */}
          <article className="ogd-tile">
            <div className="ogd-tile-head">
              <h2 className="ogd-tile-title">
                <span className="ogd-tile-icon is-good"><GraduationCap size={16} strokeWidth={2} /></span>
                Akademik
              </h2>
            </div>
            <div className="ogd-tile-body">
              <div className="ogd-kv">
                <span className="ogd-kv-label">{schoolLabel}</span>
                <span className="ogd-kv-value">
                  {schoolDisplay || <span className="ogd-kv-muted">—</span>}
                </span>
              </div>
              {data.sube?.ad && (
                <div className="ogd-kv">
                  <span className="ogd-kv-label">Şube</span>
                  <span className="ogd-kv-value">{data.sube.ad}</span>
                </div>
              )}
              {isDenemeOgrencisi ? (
                <div className="ogd-kv">
                  <span className="ogd-kv-label">Toplam Deneme</span>
                  <span className="ogd-kv-value ogd-mono">{data.deneme_sayisi ?? 0}</span>
                </div>
              ) : (
                <div className="ogd-kv">
                  <span className="ogd-kv-label">
                    Sınıfı{data.aktif_donem?.name ? ` (${data.aktif_donem.name})` : ''}
                  </span>
                  <span className="ogd-kv-value">
                    {sinifDisplay ? (
                      <span className="ogd-tag-pill">
                        <span className="ogd-tag-dot" aria-hidden />
                        {sinifDisplay}
                      </span>
                    ) : onEditClick ? (
                      <button
                        type="button"
                        className="ogd-add-inline"
                        onClick={() => onEditClick('egitim')}
                      >
                        <Plus size={13} strokeWidth={2.4} />
                        Sınıf ata
                      </button>
                    ) : (
                      <span className="ogd-kv-muted">Atanmamış</span>
                    )}
                  </span>
                </div>
              )}
            </div>
          </article>

          {/* Tile 3: İletişim & Adres (graceful + Ekle affordances) */}
          <article className="ogd-tile">
            <div className="ogd-tile-head">
              <h2 className="ogd-tile-title">
                <span className="ogd-tile-icon"><MapPin size={16} strokeWidth={2} /></span>
                İletişim &amp; Adres
              </h2>
            </div>
            <div className="ogd-tile-body">
              <div className="ogd-kv">
                <span className="ogd-kv-label">Telefon &amp; E-posta</span>
                <div className="ogd-kv-value">
                  {data.telefon ? (
                    <>
                      <a href={`tel:${data.telefon.replace(/[^+\d]/g, '')}`} className="ogd-phone-link ogd-mono">
                        {formatPhoneDisplay(data.telefon)}
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopy(data.telefon!, 'phone')}
                        className={`ogd-icon-copy${copiedField === 'phone' ? ' is-copied' : ''}`}
                        title="Telefon numarasını kopyala"
                        aria-label="Telefon numarasını kopyala"
                      >
                        {copiedField === 'phone' ? <Check size={12} strokeWidth={2.6} /> : <Copy size={12} strokeWidth={2.2} />}
                      </button>
                    </>
                  ) : onEditClick ? (
                    <button type="button" className="ogd-add-inline" onClick={() => onEditClick('iletisim')}>
                      <Plus size={13} strokeWidth={2.4} />
                      Telefon ekle
                    </button>
                  ) : (
                    <span className="ogd-kv-muted">—</span>
                  )}

                  {data.email ? (
                    <a href={`mailto:${data.email}`} className="ogd-phone-link" style={{ fontSize: 12.5 }}>
                      <Mail size={13} style={{ display: 'inline', marginRight: 4, verticalAlign: '-2px' }} />
                      {data.email}
                    </a>
                  ) : onEditClick ? (
                    <button type="button" className="ogd-add-inline" onClick={() => onEditClick('iletisim')}>
                      <Plus size={13} strokeWidth={2.4} />
                      E-posta ekle
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="ogd-kv">
                <span className="ogd-kv-label">Adres</span>
                <span className="ogd-kv-value is-address">
                  {data.adres || <span className="ogd-kv-muted">—</span>}
                </span>
              </div>
            </div>
          </article>

          {/* Tile 4: Program & Hizmetler */}
          <article className="ogd-tile">
            <div className="ogd-tile-head">
              <h2 className="ogd-tile-title">
                <span className="ogd-tile-icon is-warn"><Sparkles size={16} strokeWidth={2} /></span>
                Program &amp; Hizmetler
              </h2>
            </div>
            <div className="ogd-tile-body">
              <div className="ogd-kv">
                <span className="ogd-kv-label">Kayıt Türü</span>
                <span className="ogd-kv-value">
                  <span className="ogd-tag-pill">
                    <span className="ogd-tag-dot" aria-hidden />
                    {data.kayit_turu_display || data.kayit_turu || '—'}
                  </span>
                </span>
              </div>
              {data.egitim_kalemleri && data.egitim_kalemleri.length > 0 && (
                <div className="ogd-kv">
                  <span className="ogd-kv-label">Eğitim Kalemleri</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                    {data.egitim_kalemleri.map((kalem, idx) =>
                      kalem.sozlesme_id ? (
                        <Link
                          key={`${kalem.sozlesme_id}-${kalem.kalem_adi}-${idx}`}
                          href={`${odemeBase}?sozlesme=${kalem.sozlesme_id}`}
                          className="ogd-tag-pill"
                          title={`${kalem.kalem_turu_display} — ${kalem.sozlesme_no} sözleşmesini aç`}
                          style={{ textDecoration: 'none' }}
                        >
                          <span className="ogd-tag-dot" aria-hidden />
                          {kalem.kalem_adi}
                        </Link>
                      ) : (
                        <span key={`${kalem.kalem_adi}-${idx}`} className="ogd-tag-pill" title={kalem.kalem_turu_display}>
                          <span className="ogd-tag-dot" aria-hidden />
                          {kalem.kalem_adi}
                        </span>
                      )
                    )}
                  </div>
                </div>
              )}
              {showEkHizmetler && (
                <div className="ogd-kv">
                  <span className="ogd-kv-label">Ek Hizmetler</span>
                  {data.ek_hizmetler && data.ek_hizmetler.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                      {data.ek_hizmetler.map((h) => (
                        <span key={h.id} className="ogd-tag-pill" data-kind={h.hizmet_turu}>
                          <span className="ogd-tag-dot" aria-hidden />
                          <span>
                            {h.ad}
                            {h.dahil_mi ? <span className="ogd-kv-muted"> · dahil</span> : null}
                          </span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="ogd-kv-value ogd-kv-muted">Yok</span>
                  )}
                </div>
              )}
            </div>
          </article>
        </div>
      </section>
    </>
  );
}
