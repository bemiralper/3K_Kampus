"use client";

import { useState, useEffect } from "react";
import { OgrenciDetay, OgrenciVeli } from "../../types";
import WhatsAppChatButton from "@/components/communication/WhatsAppChatButton";
import VeliTelefonEditor, {
  ensureTelefonlar,
  whatsappDefaultPhone,
  type VeliTelefonItem,
} from "@/components/ogrenci/VeliTelefonEditor";
import { apiFetch } from "@/lib/api";

interface VeliTabProps {
  data: OgrenciDetay;
  canEdit?: boolean;
  onChanged?: () => Promise<void> | void;
}

interface VeliFormData {
  veli_turu: string;
  tc_kimlik_no: string;
  ad: string;
  soyad: string;
  telefon: string;
  telefonlar: VeliTelefonItem[];
  email: string;
  meslek: string;
  sms_bildirimleri: string[];
  varsayilan: boolean;
}

const DEFAULT_SMS_BILDIRIMLERI = ['duyuru', 'devamsizlik', 'odeme'];

const BILDIRIM_OPTIONS = [
  {
    code: 'duyuru',
    label: 'Duyuru',
    hint: 'Ödev, rapor ve genel duyurular (WhatsApp / SMS)',
  },
  {
    code: 'devamsizlik',
    label: 'Devamsızlık',
    hint: 'Devamsızlık bildirimleri (WhatsApp / SMS)',
  },
  {
    code: 'odeme',
    label: 'Ödeme',
    hint: 'Ödeme hatırlatma, makbuz ve plan (WhatsApp / SMS)',
  },
] as const;

const BILDIRIM_LABELS: Record<string, string> = Object.fromEntries(
  BILDIRIM_OPTIONS.map((o) => [o.code, o.label]),
);

const VELI_TURU_OPTIONS = [
  { value: 'anne', label: 'Anne' },
  { value: 'baba', label: 'Baba' },
  { value: 'kiz_kardes', label: 'Kız Kardeş' },
  { value: 'erkek_kardes', label: 'Erkek Kardeş' },
  { value: 'dayi_amca', label: 'Dayı / Amca' },
  { value: 'hala_teyze', label: 'Hala / Teyze' },
  { value: 'egitim_masraf', label: 'Eğitim Masraflarını Karşılayan' },
  { value: 'diger', label: 'Diğer' },
];

export default function VeliTab({ data, canEdit = true, onChanged }: VeliTabProps) {
  const [editingVeliId, setEditingVeliId] = useState<number | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [formData, setFormData] = useState<VeliFormData>({
    veli_turu: 'anne',
    tc_kimlik_no: '',
    ad: '',
    soyad: '',
    telefon: '',
    telefonlar: ensureTelefonlar(null, ''),
    email: '',
    meslek: '',
    sms_bildirimleri: [...DEFAULT_SMS_BILDIRIMLERI],
    varsayilan: false,
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [makingPrimaryId, setMakingPrimaryId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OgrenciVeli | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const veliler = data.veliler || [];

  const emptyForm = (): VeliFormData => ({
    veli_turu: 'anne',
    tc_kimlik_no: '',
    ad: '',
    soyad: '',
    telefon: '',
    telefonlar: ensureTelefonlar(null, ''),
    email: '',
    meslek: '',
    sms_bildirimleri: [...DEFAULT_SMS_BILDIRIMLERI],
    varsayilan: veliler.length === 0,
  });

  const toFormData = (veli: OgrenciVeli): VeliFormData => {
    const telefonlar = ensureTelefonlar(veli.telefonlar, veli.telefon || '');
    return {
      veli_turu: veli.veli_turu,
      tc_kimlik_no: veli.tc_kimlik_no || '',
      ad: veli.ad || '',
      soyad: veli.soyad || '',
      telefon: whatsappDefaultPhone(telefonlar),
      telefonlar,
      email: veli.email || '',
      meslek: veli.meslek || '',
      sms_bildirimleri: Array.isArray(veli.sms_bildirimleri_etkin)
        ? [...veli.sms_bildirimleri_etkin]
        : [...DEFAULT_SMS_BILDIRIMLERI],
      varsayilan: Boolean(veli.varsayilan),
    };
  };

  const toggleBildirim = (code: string) => {
    setFormData((prev) => {
      const current = prev.sms_bildirimleri;
      const next = current.includes(code)
        ? current.filter((c) => c !== code)
        : [...current, code];
      return { ...prev, sms_bildirimleri: next };
    });
  };

  // ESC tuşu ile drawer veya silme modalını kapat
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (deleteTarget && !deleting) {
          setDeleteTarget(null);
          setDeleteError(null);
        } else if (isDrawerOpen) {
          handleCancel();
        }
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isDrawerOpen, deleteTarget, deleting]);

  // Body scroll'u engelle drawer veya modal açıkken
  useEffect(() => {
    if (isDrawerOpen || deleteTarget) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isDrawerOpen, deleteTarget]);

  const handleEdit = (veli: OgrenciVeli) => {
    setEditingVeliId(veli.id);
    setIsAddingNew(false);
    setFormData(toFormData(veli));
    setSaveError(null);
    setIsDrawerOpen(true);
  };

  const handleAddNew = () => {
    setIsAddingNew(true);
    setEditingVeliId(null);
    setFormData(emptyForm());
    setSaveError(null);
    setIsDrawerOpen(true);
  };

  const handleCancel = () => {
    setIsDrawerOpen(false);
    setEditingVeliId(null);
    setIsAddingNew(false);
    setFormData(emptyForm());
    setSaveError(null);
  };

  const handleSave = async () => {
    if (!formData.ad.trim() || !formData.soyad.trim()) {
      setSaveError('Ad ve soyad zorunludur.');
      return;
    }
    const tcTrimmed = formData.tc_kimlik_no.trim();
    if (tcTrimmed && !/^\d{11}$/.test(tcTrimmed)) {
      setSaveError('TC Kimlik No 11 haneli rakam olmalıdır.');
      return;
    }
    const telefonlar = ensureTelefonlar(formData.telefonlar, formData.telefon);
    if (!whatsappDefaultPhone(telefonlar)) {
      setSaveError('En az bir telefon numarası giriniz.');
      return;
    }
    if (!isAddingNew && !editingVeliId) {
      setSaveError('Düzenlenecek veli seçilemedi. Lütfen tekrar deneyin.');
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const endpoint = isAddingNew
        ? `/ogrenciler/api/${data.id}/veliler/`
        : `/ogrenciler/api/${data.id}/veliler/${editingVeliId}/`;

      const payload = {
        ...formData,
        tc_kimlik_no: tcTrimmed,
        telefonlar,
        telefon: whatsappDefaultPhone(telefonlar),
      };

      const result = await apiFetch(endpoint, {
        method: isAddingNew ? 'POST' : 'PUT',
        body: JSON.stringify(payload),
      });

      if (!result.success) {
        setSaveError(result.error || 'Veli kaydedilemedi');
        return;
      }

      setIsDrawerOpen(false);
      if (onChanged) {
        await onChanged();
      } else {
        window.location.reload();
      }
    } catch (error) {
      console.error('Veli kaydetme hatası:', error);
      setSaveError('Veli kaydedilirken bir hata oluştu');
    } finally {
      setSaving(false);
    }
  };

  const handleMakePrimary = async (veliId: number) => {
    if (!canEdit || makingPrimaryId !== null) return;
    setMakingPrimaryId(veliId);
    setActionError(null);
    try {
      const result = await apiFetch(`/ogrenciler/api/${data.id}/veliler/${veliId}/`, {
        method: 'PUT',
        body: JSON.stringify({ varsayilan: true }),
      });
      if (!result.success) {
        setActionError(result.error || 'Birincil veli güncellenemedi.');
        return;
      }
      if (onChanged) {
        await onChanged();
      } else {
        window.location.reload();
      }
    } catch (error) {
      console.error('Birincil veli güncelleme hatası:', error);
      setActionError('Birincil veli güncellenirken bir hata oluştu.');
    } finally {
      setMakingPrimaryId(null);
    }
  };

  const handleCopyPhone = async (numara: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(numara);
      } else {
        const el = document.createElement('textarea');
        el.value = numara;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopiedPhone(numara);
      setTimeout(() => setCopiedPhone((cur) => (cur === numara ? null : cur)), 1800);
    } catch {
      // Clipboard izin verilmezse sessizce geç
    }
  };

  const handleConfirmDelete = async () => {
    if (!canEdit || !deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const result = await apiFetch(`/ogrenciler/api/${data.id}/veliler/${deleteTarget.id}/`, {
        method: 'DELETE',
      });

      if (result.success) {
        setDeleteTarget(null);
        if (onChanged) {
          await onChanged();
        } else {
          window.location.reload();
        }
      } else {
        setDeleteError(result.error || 'Veli silinemedi.');
      }
    } catch (error) {
      console.error('Veli silme hatası:', error);
      setDeleteError('Veli silinirken bir hata oluştu.');
    } finally {
      setDeleting(false);
    }
  };

  const renderVeliForm = () => (
    <div className="veli-form">
      <div className="form-row">
        <div className="form-group">
          <label>Yakınlık</label>
          <select
            value={formData.veli_turu}
            onChange={(e) => setFormData({ ...formData, veli_turu: e.target.value })}
            className="form-input"
          >
            {VELI_TURU_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label>TC Kimlik No</label>
          <input
            type="text"
            value={formData.tc_kimlik_no}
            onChange={(e) => setFormData({ ...formData, tc_kimlik_no: e.target.value })}
            className="form-input"
            maxLength={11}
            placeholder="TC Kimlik No"
          />
        </div>
      </div>
      
      <div className="form-row">
        <div className="form-group">
          <label>Ad</label>
          <input
            type="text"
            value={formData.ad}
            onChange={(e) => setFormData({ ...formData, ad: e.target.value })}
            className="form-input"
            placeholder="Ad"
          />
        </div>
        <div className="form-group">
          <label>Soyad</label>
          <input
            type="text"
            value={formData.soyad}
            onChange={(e) => setFormData({ ...formData, soyad: e.target.value })}
            className="form-input"
            placeholder="Soyad"
          />
        </div>
      </div>

      <div className="form-row">
        <div className="form-group form-group-full">
          <VeliTelefonEditor
            value={formData.telefonlar}
            onChange={(telefonlar) =>
              setFormData({
                ...formData,
                telefonlar,
                telefon: whatsappDefaultPhone(telefonlar),
              })
            }
          />
        </div>
      </div>

      <div className="form-row">
        <div className="form-group form-group-full">
          <label>E-posta</label>
          <input
            type="email"
            value={formData.email}
            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            className="form-input"
            placeholder="E-posta"
          />
        </div>
      </div>

      <div className="form-row">
        <div className="form-group form-group-full">
          <label>Meslek</label>
          <input
            type="text"
            value={formData.meslek}
            onChange={(e) => setFormData({ ...formData, meslek: e.target.value })}
            className="form-input"
            placeholder="Meslek"
          />
        </div>
      </div>

      <div className="form-row">
        <div className="form-group form-group-full">
          <label className="veli-bildirim-option" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={formData.varsayilan}
              onChange={(e) => setFormData({ ...formData, varsayilan: e.target.checked })}
            />
            <span className="veli-bildirim-option-body">
              <span className="veli-bildirim-option-label">Birincil Veli Olarak Ayarla</span>
              <span className="veli-bildirim-option-hint">
                Öğrenci profilinde ve varsayılan iletişimlerde öncelikli veli olarak görünür.
              </span>
            </span>
          </label>
        </div>
      </div>

      <div className="veli-bildirim-section">
        <label className="veli-bildirim-title">WhatsApp / SMS Bildirim İzinleri</label>
        <p className="veli-bildirim-desc">
          Velinin hangi konularda WhatsApp ve SMS almak istediğini işaretleyin.
        </p>
        <div className="veli-bildirim-options">
          {BILDIRIM_OPTIONS.map((opt) => (
            <label key={opt.code} className="veli-bildirim-option">
              <input
                type="checkbox"
                checked={formData.sms_bildirimleri.includes(opt.code)}
                onChange={() => toggleBildirim(opt.code)}
              />
              <span className="veli-bildirim-option-body">
                <span className="veli-bildirim-option-label">{opt.label}</span>
                <span className="veli-bildirim-option-hint">{opt.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
    </div>
  );

  const renderDrawer = () => (
    <>
      {/* Overlay */}
      <div 
        className={`drawer-overlay ${isDrawerOpen ? 'drawer-overlay-visible' : ''}`}
        onClick={handleCancel}
      />
      
      {/* Drawer */}
      <div className={`drawer drawer-right ${isDrawerOpen ? 'drawer-open' : ''}`}>
        <div className="drawer-header">
          <h3>{isAddingNew ? 'Yeni Veli Ekle' : 'Veli Düzenle'}</h3>
          <button 
            className="drawer-close-btn"
            onClick={handleCancel}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        
        <div className="drawer-body">
          {saveError && (
            <div className="comm-alert comm-alert-danger" style={{ marginBottom: '1rem' }}>
              {saveError}
            </div>
          )}
          {renderVeliForm()}
        </div>
        
        <div className="drawer-footer">
          <button 
            type="button" 
            onClick={handleCancel}
            className="btn-modern btn-secondary"
            disabled={saving}
          >
            İptal
          </button>
          <button 
            type="button" 
            onClick={handleSave}
            className="btn-modern btn-primary"
            disabled={saving}
          >
            {saving ? 'Kaydediliyor...' : 'Kaydet'}
          </button>
        </div>
      </div>
    </>
  );

  const renderVeliCard = (veli: OgrenciVeli) => {
    return (
      <div
        key={veli.id}
        className={`veli-card ${veli.varsayilan ? 'veli-card-primary' : ''}`}
      >
        {/* Header */}
        <div className="veli-card-top">
          <div className="veli-card-top-left">
            {veli.varsayilan && (
              <span className="veli-primary-tag">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z"/>
                </svg>
                Birincil Veli
              </span>
            )}
            <span className={`veli-type-tag ${veli.veli_turu}`}>
              {veli.veli_turu_display}
            </span>
          </div>
          {canEdit && (
            <div className="veli-card-top-right">
              {!veli.varsayilan && (
                <button
                  type="button"
                  onClick={() => handleMakePrimary(veli.id)}
                  disabled={makingPrimaryId === veli.id}
                  title="Birincil veli yap"
                  style={{
                    fontSize: '0.72rem', fontWeight: 600, padding: '3px 8px',
                    borderRadius: 6, border: '1px solid #cbd5e1', background: '#f8fafc',
                    color: '#334155', cursor: 'pointer', whiteSpace: 'nowrap',
                  }}
                >
                  {makingPrimaryId === veli.id ? '...' : 'Birincil Yap'}
                </button>
              )}
              <button
                type="button"
                className="btn-icon-mini"
                onClick={() => handleEdit(veli)}
                title="Düzenle"
                aria-label="Düzenle"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
              </button>
              <button
                type="button"
                className="btn-icon-mini btn-icon-mini-danger"
                onClick={() => { setDeleteError(null); setDeleteTarget(veli); }}
                title="Sil"
                aria-label="Sil"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
              </button>
            </div>
          )}
        </div>

        {/* İsim */}
        <div className="veli-name-row">
          <div className="veli-avatar-sm">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          </div>
          <h4 className="veli-name">{veli.tam_ad || 'İsimsiz'}</h4>
        </div>

        {/* Bilgiler */}
        <div className="veli-details">
          {/* TC Kimlik */}
          <div className="veli-detail-row">
            <span className="veli-detail-label">TC Kimlik No</span>
            <span className="veli-detail-value">{veli.tc_kimlik_no || '-'}</span>
          </div>

          {/* Telefon */}
          <div className="veli-detail-row">
            <span className="veli-detail-label">Telefon</span>
            <div className="veli-phones">
              {ensureTelefonlar(veli.telefonlar, veli.telefon).map((p, idx) => {
                if (!p.numara) return null;
                const telHref = `tel:${p.numara.replace(/[^+\d]/g, '')}`;
                const isCopied = copiedPhone === p.numara;
                return (
                  <div key={`${veli.id}-${p.numara}-${idx}`} className="veli-phone-row">
                    <div className="veli-detail-value-phone">
                      <a
                        href={telHref}
                        style={{ color: '#0f172a', textDecoration: 'none', fontWeight: 500 }}
                        title={`${p.numara} ara`}
                      >
                        {p.numara}
                        {p.etiket ? ` · ${p.etiket}` : ''}
                        {p.whatsapp_varsayilan ? ' · WA' : ''}
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopyPhone(p.numara)}
                        title="Numarayı kopyala"
                        style={{
                          fontSize: '0.7rem', fontWeight: 600, padding: '2px 7px',
                          borderRadius: 6, border: '1px solid #e2e8f0',
                          background: isCopied ? '#dcfce7' : '#f8fafc',
                          color: isCopied ? '#15803d' : '#475569',
                          cursor: 'pointer',
                        }}
                      >
                        {isCopied ? 'Kopyalandı' : 'Kopyala'}
                      </button>
                      <WhatsAppChatButton
                        phone={p.numara}
                        ogrenciId={data.id}
                        veliId={veli.id}
                        contactLabel={`${veli.ad} ${veli.soyad}`.trim()}
                        className="whatsapp-btn"
                        title={`${p.numara} numarasına mesaj`}
                        size={16}
                      />
                    </div>
                  </div>
                );
              })}
              {!whatsappDefaultPhone(ensureTelefonlar(veli.telefonlar, veli.telefon)) && (
                <span className="veli-detail-value">—</span>
              )}
            </div>
          </div>

          {/* E-posta */}
          {veli.email && (
            <div className="veli-detail-row">
              <span className="veli-detail-label">E-posta</span>
              <a href={`mailto:${veli.email}`} className="veli-detail-value veli-email">{veli.email}</a>
            </div>
          )}

          {/* Meslek */}
          {veli.meslek && (
            <div className="veli-detail-row">
              <span className="veli-detail-label">Meslek</span>
              <span className="veli-detail-value">{veli.meslek}</span>
            </div>
          )}

          <div className="veli-detail-row veli-detail-row-stack">
            <span className="veli-detail-label">Bildirimler</span>
            <div className="veli-bildirim-tags">
              {(() => {
                const etkin = Array.isArray(veli.sms_bildirimleri_etkin)
                  ? veli.sms_bildirimleri_etkin
                  : (veli.sms_bildirimleri?.length ? veli.sms_bildirimleri : DEFAULT_SMS_BILDIRIMLERI);
                if (etkin.length === 0) {
                  return <span className="veli-bildirim-tag">Otomatik bildirim kapalı</span>;
                }
                return etkin.map((code) => (
                  <span key={code} className="veli-bildirim-tag">
                    {BILDIRIM_LABELS[code] || code}
                  </span>
                ));
              })()}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="tab-panel">
      <div className="card-modern">
        <div className="card-modern-header">
          <h3>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
            Veli Bilgileri
          </h3>
          {canEdit && (
            <button
              className="btn-modern btn-primary btn-sm"
              onClick={handleAddNew}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              Veli Ekle
            </button>
          )}
        </div>
        
        <div className="card-modern-body">
          {actionError && (
            <div className="comm-alert comm-alert-danger" style={{ marginBottom: '1rem' }}>
              {actionError}
            </div>
          )}
          {/* Veli Kartları */}
          {veliler.length === 0 ? (
            <div className="empty-state">
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="1.5">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
              <p>Henüz veli bilgisi eklenmemiş</p>
              {canEdit && (
                <button
                  className="btn-modern btn-primary btn-sm"
                  onClick={handleAddNew}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  Veli Ekle
                </button>
              )}
            </div>
          ) : (
            <div className="veli-cards-grid">
              {veliler.map(renderVeliCard)}
            </div>
          )}
        </div>
      </div>

      {/* Veli Drawer */}
      {renderDrawer()}

      {/* Veli Silme Onay Modalı */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="veli-delete-modal-title"
          onClick={() => { if (!deleting) { setDeleteTarget(null); setDeleteError(null); } }}
          style={{
            position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(15, 23, 42, 0.5)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#fff', borderRadius: 16, width: '100%', maxWidth: 420,
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)', overflow: 'hidden',
            }}
          >
            <div style={{ padding: '18px 20px 12px', borderBottom: '1px solid #f1f5f9' }}>
              <h4 id="veli-delete-modal-title" style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#0f172a' }}>
                Veliyi Sil
              </h4>
            </div>
            <div style={{ padding: '14px 20px', fontSize: '0.9rem', color: '#475569', lineHeight: 1.5 }}>
              <strong>{deleteTarget.tam_ad || `${deleteTarget.ad} ${deleteTarget.soyad}`.trim() || 'Bu veli'}</strong> kaydını silmek istediğinize emin misiniz?
              {deleteTarget.varsayilan && veliler.length > 1 && (
                <div style={{ marginTop: 8, fontSize: '0.82rem', color: '#64748b' }}>
                  Bu veli birincil veli olduğu için silindikten sonra diğer bir veli otomatik olarak birincil veli atanacaktır.
                </div>
              )}
              {deleteError && (
                <div className="comm-alert comm-alert-danger" style={{ marginTop: 12 }}>
                  {deleteError}
                </div>
              )}
            </div>
            <div style={{ padding: '12px 20px 18px', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn-modern btn-secondary btn-sm"
                onClick={() => { setDeleteTarget(null); setDeleteError(null); }}
                disabled={deleting}
              >
                İptal
              </button>
              <button
                type="button"
                className="btn-modern btn-sm"
                onClick={handleConfirmDelete}
                disabled={deleting}
                style={{
                  background: '#dc2626', color: '#fff', border: 'none',
                }}
              >
                {deleting ? 'Siliniyor...' : 'Evet, Sil'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
