"use client";

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Bell, Briefcase, Check, Copy, IdCard, Mail, Minus, Pencil, Phone, Plus, Save, Star, Trash2, User, UserPlus, Users, X } from "lucide-react";
import { OgrenciDetay, OgrenciVeli } from "../../types";
import { formatPhoneDisplay } from "../../utils";
import { formatPhone, normalizeTrPhoneDigits, validateTcKimlik, isValidEmail } from "../../../yeni-kayit/utils";
import { useKimlikLookup } from "@/hooks/useKimlikLookup";
import { useModalScrollLock } from "@/hooks/useModalScrollLock";
import KisiBulunduModal from "@/components/kimlik/KisiBulunduModal";
import { pickVeliRol } from "@/lib/kimlik-api";
import { resolveConflictResetField } from "@/lib/kimlik-form-utils";
import ConfirmModal from "../ConfirmModal";
import AuraSelect from "../AuraSelect";
import "../../ogrenci-drawers-aura.css";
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
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OgrenciVeli | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [initialSnapshot, setInitialSnapshot] = useState<string>('');
  const handleCancelRef = useRef<() => void>(() => {});

  const veliler = data.veliler || [];
  const editingVeliObj = !isAddingNew && editingVeliId ? veliler.find((v) => v.id === editingVeliId) : undefined;
  const kimlik = useKimlikLookup({
    context: "veli",
    enabled: isDrawerOpen,
    excludeKisiId: (editingVeliObj as { kisi_id?: number } | undefined)?.kisi_id,
  });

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
    const telefonlar = ensureTelefonlar(veli.telefonlar, veli.telefon || '').map((p) => ({
      ...p,
      numara: formatPhone(p.numara || ''),
    }));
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

  // ESC tuşu ile drawer veya silme modalını kapat (güncel form state ile)
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
        } else if (deleteTarget && !deleting) {
          setDeleteTarget(null);
          setDeleteError(null);
        } else if (isDrawerOpen) {
          handleCancelRef.current();
        }
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isDrawerOpen, deleteTarget, deleting, confirmDiscardOpen]);

  useModalScrollLock(isDrawerOpen || Boolean(deleteTarget));

  const handleEdit = (veli: OgrenciVeli) => {
    const next = toFormData(veli);
    setEditingVeliId(veli.id);
    setIsAddingNew(false);
    setFormData(next);
    setInitialSnapshot(JSON.stringify(next));
    setSaveError(null);
    setIsDrawerOpen(true);
  };

  const handleAddNew = () => {
    const next = emptyForm();
    setIsAddingNew(true);
    setEditingVeliId(null);
    setFormData(next);
    setInitialSnapshot(JSON.stringify(next));
    setSaveError(null);
    setIsDrawerOpen(true);
  };

  const handleCancel = () => {
    if (saving) return;
    if (initialSnapshot && JSON.stringify(formData) !== initialSnapshot) {
      setConfirmDiscardOpen(true);
      return;
    }
    setIsDrawerOpen(false);
    setEditingVeliId(null);
    setIsAddingNew(false);
    setFormData(emptyForm());
    setSaveError(null);
  };
  handleCancelRef.current = handleCancel;

  const handleSave = async () => {
    const adTrimmed = formData.ad.trim();
    const soyadTrimmed = formData.soyad.trim();
    if (!adTrimmed || !soyadTrimmed) {
      setSaveError('Ad ve soyad zorunludur.');
      return;
    }
    const tcTrimmed = formData.tc_kimlik_no.trim();
    if (tcTrimmed && !/^\d{11}$/.test(tcTrimmed)) {
      setSaveError('TC Kimlik No 11 haneli rakam olmalıdır.');
      return;
    }
    const editingOriginalTc = !isAddingNew && editingVeliId
      ? (veliler.find((v) => v.id === editingVeliId)?.tc_kimlik_no || '').trim()
      : '';
    if (tcTrimmed && tcTrimmed !== editingOriginalTc && !validateTcKimlik(tcTrimmed)) {
      setSaveError('TC Kimlik No doğrulama basamağı geçersiz. Lütfen kontrol edin.');
      return;
    }
    const emailTrimmed = formData.email.trim();
    if (emailTrimmed && !isValidEmail(emailTrimmed)) {
      setSaveError('Geçerli bir e-posta adresi giriniz.');
      return;
    }
    const telefonlar = ensureTelefonlar(formData.telefonlar, formData.telefon);
    const nonEmptyPhones = telefonlar.filter((p) => p.numara.trim());
    if (nonEmptyPhones.length === 0) {
      setSaveError('En az bir telefon numarası giriniz.');
      return;
    }
    if (nonEmptyPhones.some((p) => normalizeTrPhoneDigits(p.numara).length !== 10)) {
      setSaveError('Tüm telefon numaraları 10 haneli olmalıdır (örn. 0555 123 45 67).');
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
        ad: adTrimmed,
        soyad: soyadTrimmed,
        email: emailTrimmed,
        meslek: formData.meslek.trim(),
        tc_kimlik_no: tcTrimmed,
        telefonlar: nonEmptyPhones,
        telefon: whatsappDefaultPhone(nonEmptyPhones),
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
    } catch {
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
    } catch {
      setActionError('Birincil veli güncellenirken bir hata oluştu.');
    } finally {
      setMakingPrimaryId(null);
    }
  };

  const handleCopyValue = async (value: string, key: string) => {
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
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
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
    } catch {
      setDeleteError('Veli silinirken bir hata oluştu.');
    } finally {
      setDeleting(false);
    }
  };

  const renderVeliForm = () => {
    const tcLen = formData.tc_kimlik_no.trim().length;
    return (
      <>
        <div className="ogd-fcard">
          <h4 className="ogd-fcard-title">
            <span className="ogd-fcard-icon"><User size={14} strokeWidth={2.2} /></span>
            Kimlik Bilgileri
          </h4>
          <div className="ogd-fgrid-2">
            <div className="ogd-field">
              <label className="ogd-label" htmlFor="veli-ad">Ad *</label>
              <input
                id="veli-ad"
                type="text"
                className="ogd-input"
                value={formData.ad}
                onChange={(e) => setFormData({ ...formData, ad: e.target.value })}
                placeholder="Veli adı"
              />
            </div>
            <div className="ogd-field">
              <label className="ogd-label" htmlFor="veli-soyad">Soyad *</label>
              <input
                id="veli-soyad"
                type="text"
                className="ogd-input"
                value={formData.soyad}
                onChange={(e) => setFormData({ ...formData, soyad: e.target.value })}
                placeholder="Veli soyadı"
              />
            </div>

            <div className="ogd-field">
              <label className="ogd-label" htmlFor="veli-turu">Yakınlık</label>
              <AuraSelect
                id="veli-turu"
                value={formData.veli_turu}
                options={VELI_TURU_OPTIONS}
                onChange={(val) => setFormData({ ...formData, veli_turu: val })}
              />
            </div>

            <div className="ogd-field">
              <div className="ogd-label-row">
                <label className="ogd-label" htmlFor="veli-tc">TC Kimlik No</label>
                {tcLen > 0 && (
                  <span className={`ogd-label-hint ${tcLen === 11 ? 'is-ok' : 'is-err'}`}>
                    {tcLen}/11
                  </span>
                )}
              </div>
              <div className="ogd-input-wrap">
                <span className="ogd-input-icon"><IdCard size={15} strokeWidth={2} /></span>
                <input
                  id="veli-tc"
                  type="text"
                  inputMode="numeric"
                  value={formData.tc_kimlik_no}
                  onChange={(e) => {
                    const cleanTc = e.target.value.replace(/\D/g, '').slice(0, 11);
                    setFormData({ ...formData, tc_kimlik_no: cleanTc });
                    if (isAddingNew && cleanTc.length === 11 && validateTcKimlik(cleanTc)) {
                      kimlik.checkTc(cleanTc, formData.telefon);
                    }
                  }}
                  className="ogd-input has-icon"
                  maxLength={11}
                  placeholder="11 haneli TC no"
                />
              </div>
              {tcLen === 11 && !validateTcKimlik(formData.tc_kimlik_no.trim()) && (
                <span className="ogd-field-err">
                  {!isAddingNew && editingVeliId && formData.tc_kimlik_no.trim() === (veliler.find((v) => v.id === editingVeliId)?.tc_kimlik_no || '').trim()
                    ? 'Mevcut TC no doğrulama algoritmasına uymuyor (değiştirmediğiniz sürece kaydedebilirsiniz).'
                    : 'TC Kimlik No doğrulama basamağı geçersiz.'}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="ogd-fcard">
          <VeliTelefonEditor
            value={formData.telefonlar}
            onChange={(telefonlar) => {
              const telefon = whatsappDefaultPhone(telefonlar);
              setFormData({
                ...formData,
                telefonlar,
                telefon,
              });
              if (isAddingNew && normalizeTrPhoneDigits(telefon).length === 10) {
                kimlik.checkPhone(telefon);
              }
            }}
          />
        </div>

        <div className="ogd-fcard">
          <h4 className="ogd-fcard-title">
            <span className="ogd-fcard-icon"><Mail size={14} strokeWidth={2.2} /></span>
            Ek Bilgiler
          </h4>
          <div className="ogd-fgrid-2">
            <div className="ogd-field">
              <label className="ogd-label" htmlFor="veli-email">E-posta</label>
              <div className="ogd-input-wrap">
                <span className="ogd-input-icon"><Mail size={15} strokeWidth={2} /></span>
                <input
                  id="veli-email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="ogd-input has-icon"
                  placeholder="ornek@email.com"
                />
              </div>
            </div>
            <div className="ogd-field">
              <label className="ogd-label" htmlFor="veli-meslek">Meslek</label>
              <div className="ogd-input-wrap">
                <span className="ogd-input-icon"><Briefcase size={15} strokeWidth={2} /></span>
                <input
                  id="veli-meslek"
                  type="text"
                  value={formData.meslek}
                  onChange={(e) => setFormData({ ...formData, meslek: e.target.value })}
                  className="ogd-input has-icon"
                  placeholder="Meslek"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="ogd-fcard">
          <h4 className="ogd-fcard-title">
            <span className="ogd-fcard-icon"><Bell size={14} strokeWidth={2.2} /></span>
            Öncelik &amp; Bildirim İzinleri
          </h4>

          <button
            type="button"
            className={`ogd-toggle-card${formData.varsayilan ? ' is-on' : ''}`}
            onClick={() => setFormData({ ...formData, varsayilan: !formData.varsayilan })}
            role="switch"
            aria-checked={formData.varsayilan}
          >
            <span className="ogd-toggle-copy">
              <span className="ogd-toggle-title">
                <Star size={14} fill={formData.varsayilan ? 'currentColor' : 'none'} strokeWidth={2.2} />
                Birincil Veli Olarak Ayarla
              </span>
              <span className="ogd-toggle-desc">
                Öğrenci profilinde ve varsayılan iletişimlerde öncelikli veli olarak görünür.
              </span>
            </span>
            <span className={`ogd-switch${formData.varsayilan ? ' is-on' : ''}`} aria-hidden />
          </button>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {BILDIRIM_OPTIONS.map((opt) => {
              const on = formData.sms_bildirimleri.includes(opt.code);
              return (
                <button
                  key={opt.code}
                  type="button"
                  className={`ogd-toggle-card${on ? ' is-good is-on' : ''}`}
                  onClick={() => toggleBildirim(opt.code)}
                  role="switch"
                  aria-checked={on}
                >
                  <span className="ogd-toggle-copy">
                    <span className="ogd-toggle-title">{opt.label}</span>
                    <span className="ogd-toggle-desc">{opt.hint}</span>
                  </span>
                  <span className={`ogd-switch is-good${on ? ' is-on' : ''}`} aria-hidden />
                </button>
              );
            })}
          </div>
        </div>
      </>
    );
  };

  const renderDrawer = () => {
    if (!isDrawerOpen || typeof document === 'undefined') return null;
    const initials = `${(formData.ad || '').charAt(0)}${(formData.soyad || '').charAt(0)}`.toLocaleUpperCase('tr-TR');
    const roleLabel = VELI_TURU_OPTIONS.find((o) => o.value === formData.veli_turu)?.label || '';
    const isAnne = formData.veli_turu === 'anne';
    return createPortal(
      <div className="ogd-drw-portal">
        <div className="ogd-drw-backdrop" onClick={handleCancel} />

        <div
          className="ogd-drw-panel"
          role="dialog"
          aria-modal="true"
          aria-label={isAddingNew ? 'Yeni Veli Ekle' : 'Veli Düzenle'}
        >
          <div className="ogd-drw-head">
            <div className="ogd-drw-head-left">
              <span className={`ogd-drw-badge${isAnne ? ' is-anne' : ''}`}>
                {initials || <UserPlus size={20} strokeWidth={2.2} />}
              </span>
              <div style={{ minWidth: 0 }}>
                <h2 className="ogd-drw-title">{isAddingNew ? 'Yeni Veli Ekle' : 'Veli Düzenle'}</h2>
                <p className="ogd-drw-sub">
                  <span>{`${formData.ad} ${formData.soyad}`.trim() || data.tam_ad}</span>
                  {roleLabel && <span className="ogd-drw-sub-pill">{roleLabel}</span>}
                </p>
              </div>
            </div>
            <button type="button" className="ogd-drw-close" onClick={handleCancel} aria-label="Kapat">
              <X size={18} strokeWidth={2.2} />
            </button>
          </div>

          <div className="ogd-drw-body">
            {saveError && (
              <div className="ogd-drw-alert is-err" role="alert">
                <AlertCircle size={17} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{saveError}</span>
              </div>
            )}
            {renderVeliForm()}
          </div>

          <div className="ogd-drw-foot">
            <button type="button" onClick={handleCancel} className="ogd-drw-btn" disabled={saving}>
              İptal
            </button>
            <button type="button" onClick={handleSave} className="ogd-drw-btn is-primary" disabled={saving}>
              <Save size={16} strokeWidth={2.2} />
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  };

  const renderVeliCard = (veli: OgrenciVeli) => {
    const initials = `${(veli.ad || '').charAt(0)}${(veli.soyad || '').charAt(0)}`.toLocaleUpperCase('tr-TR') || '?';
    const telefonlar = ensureTelefonlar(veli.telefonlar, veli.telefon);
    const hasPhone = telefonlar.length > 0 && Boolean(whatsappDefaultPhone(telefonlar));
    const etkin = Array.isArray(veli.sms_bildirimleri_etkin)
      ? veli.sms_bildirimleri_etkin
      : (veli.sms_bildirimleri?.length ? veli.sms_bildirimleri : DEFAULT_SMS_BILDIRIMLERI);
    const tcCopyKey = `tc-${veli.id}`;
    const isTcCopied = copiedKey === tcCopyKey;

    return (
      <article
        key={veli.id}
        className={`ogd-vp-card${veli.varsayilan ? ' is-primary' : ''}`}
      >
        <div className="ogd-vp-card-head">
          <div className="ogd-vp-person">
            <div className={`ogd-vp-avatar${veli.varsayilan ? ' is-primary' : ''}`} aria-hidden>
              {initials}
            </div>
            <div className="ogd-vp-identity">
              <h4 className="ogd-vp-name">{veli.tam_ad || 'İsimsiz'}</h4>
              <div className="ogd-vp-badges">
                {veli.varsayilan && (
                  <span className="ogd-vp-star">
                    <Star size={10.5} fill="currentColor" strokeWidth={2} aria-hidden />
                    Birincil
                  </span>
                )}
                <span className="ogd-vp-role">{veli.veli_turu_display}</span>
              </div>
            </div>
          </div>

          {canEdit && (
            <div className="ogd-vp-actions">
              {!veli.varsayilan && (
                <button
                  type="button"
                  onClick={() => handleMakePrimary(veli.id)}
                  disabled={makingPrimaryId === veli.id}
                  title="Birincil veli yap"
                  className="ogd-vp-promote"
                >
                  {makingPrimaryId === veli.id ? '…' : 'Birincil Yap'}
                </button>
              )}
              <button
                type="button"
                className="ogd-col-edit-btn"
                onClick={() => handleEdit(veli)}
                title="Düzenle"
                aria-label={`${veli.tam_ad || 'Veli'} — düzenle`}
              >
                <Pencil size={13} strokeWidth={2} aria-hidden />
              </button>
              <button
                type="button"
                className="ogd-col-edit-btn is-danger"
                onClick={() => { setDeleteError(null); setDeleteTarget(veli); }}
                title="Sil"
                aria-label={`${veli.tam_ad || 'Veli'} — sil`}
              >
                <Trash2 size={13} strokeWidth={2} aria-hidden />
              </button>
            </div>
          )}
        </div>

        <dl className="ogd-kv-table ogd-vp-table">
          {hasPhone ? (
            telefonlar.map((p, idx) => {
              const displayPhone = formatPhoneDisplay(p.numara);
              const telHref = `tel:${p.numara.replace(/[^+\d]/g, '')}`;
              const phoneCopyKey = `tel-${veli.id}-${idx}`;
              const isCopied = copiedKey === phoneCopyKey;
              return (
                <div key={`${veli.id}-${p.numara}-${idx}`} className="ogd-kv-row">
                  <dt className="ogd-kv-key">
                    Telefon
                    {p.etiket ? <span className="ogd-kv-key-sub">{p.etiket}</span> : null}
                  </dt>
                  <dd className="ogd-kv-val">
                    <span className="ogd-val-inline ogd-vp-phone-group">
                      <a href={telHref} className="ogd-info-link ogd-mono" title={`${displayPhone} ara`}>
                        {displayPhone}
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopyValue(displayPhone, phoneCopyKey)}
                        title={isCopied ? 'Kopyalandı' : 'Numarayı kopyala'}
                        aria-label={isCopied ? 'Numara kopyalandı' : 'Numarayı kopyala'}
                        className={`ogd-copy-btn${isCopied ? ' is-copied' : ''}`}
                      >
                        {isCopied ? <Check size={12.5} strokeWidth={2.5} /> : <Copy size={12.5} strokeWidth={2} />}
                      </button>
                      <WhatsAppChatButton
                        phone={p.numara}
                        ogrenciId={data.id}
                        veliId={veli.id}
                        contactLabel={`${veli.ad} ${veli.soyad}`.trim()}
                        className="ogd-vp-wa-btn"
                        title={`${displayPhone} numarasına WhatsApp mesajı`}
                        size={12.5}
                        variant="pill"
                        label="WA"
                      />
                    </span>
                  </dd>
                </div>
              );
            })
          ) : (
            <div className="ogd-kv-row">
              <dt className="ogd-kv-key">Telefon</dt>
              <dd className="ogd-kv-val">
                <span className="ogd-info-muted">Eklenmemiş</span>
              </dd>
            </div>
          )}

          <div className="ogd-kv-row">
            <dt className="ogd-kv-key">TC Kimlik No</dt>
            <dd className="ogd-kv-val ogd-mono">
              {veli.tc_kimlik_no ? (
                <span className="ogd-val-inline">
                  <span className="ogd-tc-num">{veli.tc_kimlik_no}</span>
                  <button
                    type="button"
                    onClick={() => handleCopyValue(veli.tc_kimlik_no!, tcCopyKey)}
                    className={`ogd-copy-btn${isTcCopied ? ' is-copied' : ''}`}
                    title={isTcCopied ? 'Kopyalandı' : 'TC Kimlik No kopyala'}
                    aria-label={isTcCopied ? 'TC Kimlik No kopyalandı' : 'TC Kimlik No kopyala'}
                  >
                    {isTcCopied ? <Check size={12.5} strokeWidth={2.5} /> : <Copy size={12.5} strokeWidth={2} />}
                  </button>
                </span>
              ) : (
                <span className="ogd-info-muted">—</span>
              )}
            </dd>
          </div>

          {veli.email && (
            <div className="ogd-kv-row">
              <dt className="ogd-kv-key">E-posta</dt>
              <dd className="ogd-kv-val">
                <a href={`mailto:${veli.email}`} className="ogd-info-link ogd-info-email">
                  <Mail size={12.5} strokeWidth={1.9} aria-hidden />
                  <span>{veli.email}</span>
                </a>
              </dd>
            </div>
          )}

          {veli.meslek && (
            <div className="ogd-kv-row">
              <dt className="ogd-kv-key">Meslek</dt>
              <dd className="ogd-kv-val">{veli.meslek}</dd>
            </div>
          )}

          <div className="ogd-kv-row ogd-vp-perm-row">
            <dt className="ogd-kv-key">Bildirimler</dt>
            <dd className="ogd-kv-val">
              <div className="ogd-vp-perms">
                {BILDIRIM_OPTIONS.map((opt) => {
                  const on = etkin.includes(opt.code);
                  return (
                    <span
                      key={opt.code}
                      className={`ogd-vp-perm${on ? ' is-on' : ' is-off'}`}
                      title={`${opt.label}: ${on ? 'Açık' : 'Kapalı'}`}
                    >
                      <span className="ogd-vp-perm-dot" aria-hidden />
                      {opt.label}
                    </span>
                  );
                })}
              </div>
            </dd>
          </div>
        </dl>
      </article>
    );
  };

  return (
    <section className="ogd-vp-panel" aria-label="Veli bilgileri">
      <div className="ogd-vp-head">
        <div className="ogd-vp-title-wrap">
          <span className="ogd-info-ico ogd-vp-head-ico" aria-hidden>
            <Users size={14} strokeWidth={2} />
          </span>
          <div className="ogd-vp-title-copy">
            <h3 className="ogd-vp-title">
              <span>Veli Bilgileri</span>
              <span className="ogd-vp-count">{veliler.length}</span>
            </h3>
            <p className="ogd-vp-sub">İletişim numaraları, birincil veli ve WhatsApp/SMS izinleri</p>
          </div>
        </div>
        {canEdit && (
          <button type="button" className="ogd-btn ogd-btn-primary ogd-vp-add-btn" onClick={handleAddNew}>
            <Plus size={14} strokeWidth={2.3} />
            Veli Ekle
          </button>
        )}
      </div>

      {actionError && (
        <div className="ogd-alert-banner is-danger ogd-vp-alert">
          {actionError}
        </div>
      )}

      {veliler.length === 0 ? (
        <div className="ogd-vp-body-empty">
          <div className="empty-state">
            <span className="ogd-panel-icon" style={{ width: 52, height: 52, borderRadius: 18 }}>
              <UserPlus size={22} strokeWidth={1.8} />
            </span>
            <h4>Henüz veli bilgisi eklenmemiş</h4>
            {canEdit && (
              <button type="button" className="ogd-btn ogd-btn-primary" onClick={handleAddNew}>
                <Plus size={15} strokeWidth={2.4} />
                Veli Ekle
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className={`ogd-vp-grid${veliler.length === 1 ? ' is-single' : ''}`}>
          {veliler.map(renderVeliCard)}
        </div>
      )}

      {renderDrawer()}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Veliyi sil"
        description={
          deleteError
            ? deleteError
            : deleteTarget
              ? `${deleteTarget.tam_ad || `${deleteTarget.ad} ${deleteTarget.soyad}`.trim() || 'Bu veli'} kaydını silmek istediğinize emin misiniz?${deleteTarget.varsayilan && veliler.length > 1 ? ' Diğer bir veli otomatik olarak birincil atanacaktır.' : ''}`
              : ''
        }
        confirmLabel="Evet, Sil"
        danger
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => { if (!deleting) { setDeleteTarget(null); setDeleteError(null); } }}
      />

      <ConfirmModal
        open={confirmDiscardOpen}
        title="Kaydedilmemiş değişiklikler"
        description="Veli formunda yaptığınız değişiklikler kaydedilmedi. Kapatırsanız kaybolacak."
        confirmLabel="Kaydetmeden Kapat"
        danger
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          setIsDrawerOpen(false);
          setEditingVeliId(null);
          setIsAddingNew(false);
          setFormData(emptyForm());
          setSaveError(null);
          kimlik.resetKimlik();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />

      <KisiBulunduModal
        open={kimlik.showModal}
        result={kimlik.result}
        context="veli"
        loading={kimlik.checking}
        hideApply={!isAddingNew}
        onApply={() => {
          const res = kimlik.result;
          if (!res) return;
          const ortak = res.ortak_alanlar || {};
          const vRol = pickVeliRol(res.roller);
          const tel = formatPhone(ortak.telefon || vRol?.telefon || formData.telefon);
          setFormData((prev) => ({
            ...prev,
            tc_kimlik_no: ortak.tc_kimlik_no || prev.tc_kimlik_no,
            ad: ortak.ad || vRol?.ad || prev.ad,
            soyad: ortak.soyad || vRol?.soyad || prev.soyad,
            telefon: tel || prev.telefon,
            telefonlar: tel ? ensureTelefonlar(prev.telefonlar, tel) : prev.telefonlar,
            email: ortak.email || vRol?.email || prev.email,
            meslek: vRol?.meslek || prev.meslek,
          }));
          kimlik.acceptLookup(tel);
        }}
        onClose={() => kimlik.dismissModal()}
        onChangeNumber={() => {
          if (resolveConflictResetField(kimlik.result) === "tc") {
            kimlik.dismissForChangeNumber();
            setFormData((prev) => ({ ...prev, tc_kimlik_no: "" }));
            return;
          }
          kimlik.dismissForChangeNumber(formData.telefon);
          setFormData((prev) => ({
            ...prev,
            telefon: "",
            telefonlar: ensureTelefonlar(null, ""),
          }));
        }}
      />
    </section>
  );
}
