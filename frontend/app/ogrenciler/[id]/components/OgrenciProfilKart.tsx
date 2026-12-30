"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { getOdemeTakipBasePath } from "@/lib/muhasebe-routes";
import {
  ArrowUpRight,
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

        {/* RIGHT / BOTTOM: Unified Architectural Info Panel (4 structured property-ledger columns) */}
        <div className="ogd-info-panel">
          {/* Column 1: Kimlik */}
          <section className="ogd-info-col" aria-labelledby="ogd-col-kimlik">
            <div className="ogd-info-head-row">
              <h2 id="ogd-col-kimlik" className="ogd-info-head">
                <span className="ogd-info-ico" aria-hidden>
                  <IdCard size={13} strokeWidth={2} />
                </span>
                <span>Kimlik</span>
              </h2>
              {onEditClick && (
                <button
                  type="button"
                  className="ogd-col-edit-btn"
                  onClick={() => onEditClick('kisisel')}
                  title="Kimlik bilgilerini düzenle"
                  aria-label="Kimlik bilgilerini düzenle"
                >
                  <Pencil size={12.5} strokeWidth={2} aria-hidden />
                </button>
              )}
            </div>
            <dl className="ogd-kv-table">
              <div className="ogd-kv-row">
                <dt className="ogd-kv-key">TC Kimlik No</dt>
                <dd className="ogd-kv-val ogd-mono">
                  {data.tc_kimlik_no ? (
                    <span className="ogd-val-inline">
                      <span className="ogd-tc-num">{data.tc_kimlik_no}</span>
                      <button
                        type="button"
                        onClick={() => handleCopy(data.tc_kimlik_no!, 'tc')}
                        className={`ogd-copy-btn${copiedField === 'tc' ? ' is-copied' : ''}`}
                        title={copiedField === 'tc' ? 'Kopyalandı' : 'TC Kimlik No kopyala'}
                        aria-label={copiedField === 'tc' ? 'TC Kimlik No kopyalandı' : 'TC Kimlik No kopyala'}
                      >
                        {copiedField === 'tc' ? <Check size={12.5} strokeWidth={2.5} /> : <Copy size={12.5} strokeWidth={2} />}
                      </button>
                    </span>
                  ) : (
                    <span className="ogd-info-muted">—</span>
                  )}
                </dd>
              </div>
              <div className="ogd-kv-row">
                <dt className="ogd-kv-key">Doğum Tarihi</dt>
                <dd className="ogd-kv-val ogd-mono">
                  {data.dogum_tarihi || <span className="ogd-info-muted">—</span>}
                </dd>
              </div>
              {data.cinsiyet_display && (
                <div className="ogd-kv-row">
                  <dt className="ogd-kv-key">Cinsiyet</dt>
                  <dd className="ogd-kv-val">{data.cinsiyet_display}</dd>
                </div>
              )}
              <div className="ogd-kv-row">
                <dt className="ogd-kv-key">Kayıt Tarihi</dt>
                <dd className="ogd-kv-val ogd-mono">
                  {data.kayit_tarihi || <span className="ogd-info-muted">—</span>}
                </dd>
              </div>
              {data.giris_turu_display && (
                <div className="ogd-kv-row">
                  <dt className="ogd-kv-key">Giriş Türü</dt>
                  <dd className="ogd-kv-val">
                    <span className="ogd-soft-badge">{data.giris_turu_display}</span>
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {/* Column 2: Akademik */}
          <section className="ogd-info-col" aria-labelledby="ogd-col-akademik">
            <div className="ogd-info-head-row">
              <h2 id="ogd-col-akademik" className="ogd-info-head">
                <span className="ogd-info-ico is-good" aria-hidden>
                  <GraduationCap size={13} strokeWidth={2} />
                </span>
                <span>Akademik</span>
              </h2>
              {onEditClick && (
                <button
                  type="button"
                  className="ogd-col-edit-btn"
                  onClick={() => onEditClick('egitim')}
                  title="Akademik bilgileri düzenle"
                  aria-label="Akademik bilgileri düzenle"
                >
                  <Pencil size={12.5} strokeWidth={2} aria-hidden />
                </button>
              )}
            </div>
            <dl className="ogd-kv-table">
              <div className="ogd-kv-row is-stack">
                <dt className="ogd-kv-key">{schoolLabel}</dt>
                <dd className="ogd-kv-val is-left">
                  {schoolDisplay || <span className="ogd-info-muted">—</span>}
                </dd>
              </div>
              {data.sube?.ad && (
                <div className="ogd-kv-row">
                  <dt className="ogd-kv-key">Şube</dt>
                  <dd className="ogd-kv-val">{data.sube.ad}</dd>
                </div>
              )}
              {isDenemeOgrencisi ? (
                <div className="ogd-kv-row">
                  <dt className="ogd-kv-key">Toplam Deneme</dt>
                  <dd className="ogd-kv-val ogd-mono">{data.deneme_sayisi ?? 0}</dd>
                </div>
              ) : (
                <div className="ogd-kv-row">
                  <dt className="ogd-kv-key">
                    Sınıfı
                    {data.aktif_donem?.name ? (
                      <span className="ogd-kv-key-sub">{data.aktif_donem.name}</span>
                    ) : null}
                  </dt>
                  <dd className="ogd-kv-val">
                    {sinifDisplay ? (
                      <span className="ogd-inline-chip">
                        <span className="ogd-service-dot" aria-hidden />
                        <span>{sinifDisplay}</span>
                      </span>
                    ) : onEditClick ? (
                      <button
                        type="button"
                        className="ogd-inline-action"
                        onClick={() => onEditClick('egitim')}
                      >
                        <Plus size={12.5} strokeWidth={2.3} aria-hidden />
                        <span>Sınıf ata</span>
                      </button>
                    ) : (
                      <span className="ogd-info-muted">Atanmamış</span>
                    )}
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {/* Column 3: İletişim & Adres */}
          <section className="ogd-info-col" aria-labelledby="ogd-col-iletisim">
            <div className="ogd-info-head-row">
              <h2 id="ogd-col-iletisim" className="ogd-info-head">
                <span className="ogd-info-ico" aria-hidden>
                  <MapPin size={13} strokeWidth={2} />
                </span>
                <span>İletişim &amp; Adres</span>
              </h2>
              {onEditClick && (
                <button
                  type="button"
                  className="ogd-col-edit-btn"
                  onClick={() => onEditClick('iletisim')}
                  title="İletişim bilgilerini düzenle"
                  aria-label="İletişim bilgilerini düzenle"
                >
                  <Pencil size={12.5} strokeWidth={2} aria-hidden />
                </button>
              )}
            </div>
            <dl className="ogd-kv-table">
              <div className="ogd-kv-row">
                <dt className="ogd-kv-key">Telefon</dt>
                <dd className="ogd-kv-val">
                  {data.telefon ? (
                    <span className="ogd-val-inline">
                      <a href={`tel:${data.telefon.replace(/[^+\d]/g, '')}`} className="ogd-info-link ogd-mono">
                        {formatPhoneDisplay(data.telefon)}
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopy(data.telefon!, 'phone')}
                        className={`ogd-copy-btn${copiedField === 'phone' ? ' is-copied' : ''}`}
                        title={copiedField === 'phone' ? 'Kopyalandı' : 'Telefon numarasını kopyala'}
                        aria-label={copiedField === 'phone' ? 'Telefon numarası kopyalandı' : 'Telefon numarasını kopyala'}
                      >
                        {copiedField === 'phone' ? <Check size={12.5} strokeWidth={2.5} /> : <Copy size={12.5} strokeWidth={2} />}
                      </button>
                    </span>
                  ) : onEditClick ? (
                    <button type="button" className="ogd-inline-action" onClick={() => onEditClick('iletisim')}>
                      <Plus size={12.5} strokeWidth={2.3} aria-hidden />
                      <span>Telefon ekle</span>
                    </button>
                  ) : (
                    <span className="ogd-info-muted">—</span>
                  )}
                </dd>
              </div>
              <div className="ogd-kv-row">
                <dt className="ogd-kv-key">E-posta</dt>
                <dd className="ogd-kv-val">
                  {data.email ? (
                    <a href={`mailto:${data.email}`} className="ogd-info-link ogd-info-email">
                      <Mail size={12.5} strokeWidth={1.9} aria-hidden />
                      <span>{data.email}</span>
                    </a>
                  ) : onEditClick ? (
                    <button type="button" className="ogd-inline-action" onClick={() => onEditClick('iletisim')}>
                      <Plus size={12.5} strokeWidth={2.3} aria-hidden />
                      <span>E-posta ekle</span>
                    </button>
                  ) : (
                    <span className="ogd-info-muted">—</span>
                  )}
                </dd>
              </div>
              <div className="ogd-kv-row is-stack">
                <dt className="ogd-kv-key">Adres</dt>
                <dd className="ogd-kv-val is-left is-address">
                  {data.adres || <span className="ogd-info-muted">—</span>}
                </dd>
              </div>
            </dl>
          </section>

          {/* Column 4: Program & Hizmetler */}
          <section className="ogd-info-col" aria-labelledby="ogd-col-program">
            <div className="ogd-info-head-row">
              <h2 id="ogd-col-program" className="ogd-info-head">
                <span className="ogd-info-ico is-warn" aria-hidden>
                  <Sparkles size={13} strokeWidth={2} />
                </span>
                <span>Program &amp; Hizmetler</span>
              </h2>
            </div>
            <dl className="ogd-kv-table">
              <div className="ogd-kv-row">
                <dt className="ogd-kv-key">Kayıt Türü</dt>
                <dd className="ogd-kv-val">
                  <span className="ogd-inline-chip">
                    <span className="ogd-service-dot" aria-hidden />
                    <span>{data.kayit_turu_display || data.kayit_turu || '—'}</span>
                  </span>
                </dd>
              </div>
              {data.egitim_kalemleri && data.egitim_kalemleri.length > 0 && (
                <div className="ogd-kv-row is-stack">
                  <dt className="ogd-kv-key">Eğitim Kalemleri</dt>
                  <dd className="ogd-kv-val is-left">
                    <div className="ogd-service-list">
                      {data.egitim_kalemleri.map((kalem, idx) =>
                        kalem.sozlesme_id ? (
                          <Link
                            key={`${kalem.sozlesme_id}-${kalem.kalem_adi}-${idx}`}
                            href={`${odemeBase}?sozlesme=${kalem.sozlesme_id}`}
                            className="ogd-service-item is-link"
                            title={`${kalem.kalem_turu_display} — ${kalem.sozlesme_no} sözleşmesini aç`}
                          >
                            <span className="ogd-service-dot" aria-hidden />
                            <span className="ogd-service-name">{kalem.kalem_adi}</span>
                            <ArrowUpRight size={12.5} strokeWidth={2} className="ogd-service-arrow" aria-hidden />
                          </Link>
                        ) : (
                          <div
                            key={`${kalem.kalem_adi}-${idx}`}
                            className="ogd-service-item"
                            title={kalem.kalem_turu_display}
                          >
                            <span className="ogd-service-dot" aria-hidden />
                            <span className="ogd-service-name">{kalem.kalem_adi}</span>
                          </div>
                        )
                      )}
                    </div>
                  </dd>
                </div>
              )}
              {showEkHizmetler && (
                <div className="ogd-kv-row is-stack">
                  <dt className="ogd-kv-key">Ek Hizmetler</dt>
                  <dd className="ogd-kv-val is-left">
                    {data.ek_hizmetler && data.ek_hizmetler.length > 0 ? (
                      <div className="ogd-service-list">
                        {data.ek_hizmetler.map((h) => (
                          <div
                            key={h.id}
                            className="ogd-service-item"
                            data-kind={h.hizmet_turu}
                          >
                            <span className="ogd-service-dot" aria-hidden />
                            <span className="ogd-service-name">{h.ad}</span>
                            {h.dahil_mi ? <span className="ogd-service-tag">Dahil</span> : null}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="ogd-info-muted">Yok</span>
                    )}
                  </dd>
                </div>
              )}
            </dl>
          </section>
        </div>
      </section>
    </>
  );
}
