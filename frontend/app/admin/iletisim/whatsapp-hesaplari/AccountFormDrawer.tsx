"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CommunicationDepartment,
  createWhatsAppAccount,
  DEPARTMENT_LABELS,
  updateWhatsAppAccount,
  WhatsAppAccount,
  WhatsAppAccountScope,
  WhatsAppAccountWritePayload,
} from "@/lib/communication-api";
import RoleService from "@/app/roles/role.service";
import type { Role } from "@/app/roles/role.types";
import { getSubeler } from "@/app/kurum-yonetimi/sube-tanimlari/services";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import UnsavedChangesModal from "@/components/UnsavedChangesModal";
import { useSheetChrome } from "@/components/communication/useSheetChrome";

type MetaMode = "ask" | "same" | "other" | "link";

interface AccountFormDrawerProps {
  open: boolean;
  account: WhatsAppAccount | null;
  existingAccounts?: WhatsAppAccount[];
  onClose: () => void;
  onSaved: (message?: string) => void;
}

interface FormState {
  name: string;
  phone_number_id: string;
  waba_id: string;
  app_id: string;
  access_token: string;
  app_secret: string;
  webhook_verify_token: string;
  display_phone: string;
  is_active: boolean;
  is_default: boolean;
  scope_type: WhatsAppAccountScope;
  department: CommunicationDepartment;
  role_ids: number[];
  sube_ids: number[];
}

const DEPARTMENT_OPTIONS = (Object.keys(DEPARTMENT_LABELS) as CommunicationDepartment[]).map((id) => ({
  value: id,
  label: DEPARTMENT_LABELS[id],
}));

const SCOPE_OPTIONS = [
  { value: "ALL_SUBES", label: "Tüm şubeler" },
  { value: "SELECTED_SUBES", label: "Seçili şubeler" },
];

function emptyForm(): FormState {
  return {
    name: "",
    phone_number_id: "",
    waba_id: "",
    app_id: "",
    access_token: "",
    app_secret: "",
    webhook_verify_token: "",
    display_phone: "",
    is_active: true,
    is_default: false,
    scope_type: "ALL_SUBES",
    department: "COACHING",
    role_ids: [],
    sube_ids: [],
  };
}

function accountToForm(account: WhatsAppAccount): FormState {
  return {
    name: account.name || "",
    phone_number_id: account.phone_number_id || "",
    waba_id: account.waba_id || "",
    app_id: account.app_id || "",
    access_token: "",
    app_secret: "",
    webhook_verify_token: "",
    display_phone: account.display_phone || "",
    is_active: account.is_active,
    is_default: account.is_default,
    scope_type: account.scope_type || "ALL_SUBES",
    department: (account.department as CommunicationDepartment) || "COACHING",
    role_ids: [...(account.role_ids || [])],
    sube_ids: [...(account.sube_ids || [])],
  };
}

function accountLabel(account: WhatsAppAccount): string {
  return account.name || account.display_phone || account.phone_number_id || "WhatsApp hattı";
}

function serializeSnapshot(form: FormState): string {
  return JSON.stringify({
    ...form,
    role_ids: [...form.role_ids].sort((a, b) => a - b),
    sube_ids: [...form.sube_ids].sort((a, b) => a - b),
  });
}

export default function AccountFormDrawer({
  open,
  account,
  existingAccounts = [],
  onClose,
  onSaved,
}: AccountFormDrawerProps) {
  const [form, setForm] = useState<FormState>(emptyForm());
  const [initialSnapshot, setInitialSnapshot] = useState(() => serializeSnapshot(emptyForm()));
  const [roles, setRoles] = useState<Role[]>([]);
  const [subeler, setSubeler] = useState<Array<{ id: number; ad: string }>>([]);
  const [metaFetchError, setMetaFetchError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metaMode, setMetaMode] = useState<MetaMode>("other");
  const [sourceAccountId, setSourceAccountId] = useState("");
  const [copyBindings, setCopyBindings] = useState(true);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const initKeyRef = useRef<string | null>(null);

  const isDirty = open && metaMode !== "ask" && serializeSnapshot(form) !== initialSnapshot;

  const requestClose = useCallback(() => {
    if (submitting) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [isDirty, onClose, submitting]);

  useSheetChrome(open, requestClose);

  const loadMetadata = useCallback(() => {
    setMetaFetchError(null);
    const rawKurum = typeof window !== "undefined" ? window.localStorage.getItem("3k_active_kurum") : null;
    let kurumId: number | null = null;
    if (rawKurum) {
      try {
        const parsed = JSON.parse(rawKurum);
        const value = typeof parsed === "object" && parsed ? parsed.id : parsed;
        kurumId = Number(value);
      } catch {
        kurumId = Number(rawKurum);
      }
    }
    Promise.allSettled([RoleService.listRoles({ is_active: true }), getSubeler()]).then(
      ([rolesRes, subesRes]) => {
        const failed: string[] = [];
        if (rolesRes.status === "fulfilled" && rolesRes.value.success) {
          setRoles(rolesRes.value.roles);
        } else {
          setRoles([]);
          failed.push("roller");
        }
        if (subesRes.status === "fulfilled") {
          const rows = (subesRes.value || []) as Array<{ id: number; ad: string; kurum_id?: number }>;
          setSubeler(
            Number.isFinite(kurumId) && kurumId
              ? rows.filter((row) => !row.kurum_id || row.kurum_id === kurumId)
              : rows,
          );
        } else {
          setSubeler([]);
          failed.push("şubeler");
        }
        if (failed.length) {
          setMetaFetchError(`Bazı veriler yüklenemedi (${failed.join(", ")}).`);
        }
      },
    );
  }, []);

  useEffect(() => {
    if (!open) {
      initKeyRef.current = null;
      setConfirmDiscardOpen(false);
      return;
    }
    const key = account ? `edit:${account.id}` : "new";
    if (initKeyRef.current === key) return;
    initKeyRef.current = key;

    const nextForm = account ? accountToForm(account) : emptyForm();
    setError(null);
    setForm(nextForm);
    setInitialSnapshot(serializeSnapshot(nextForm));
    const defaultSource =
      existingAccounts.find((item) => item.is_default)?.id
      || existingAccounts[0]?.id
      || "";
    setSourceAccountId(defaultSource);
    setCopyBindings(true);
    setMetaMode(account ? "other" : existingAccounts.length > 0 ? "ask" : "other");
    loadMetadata();
  }, [open, account, existingAccounts, loadMetadata]);

  const sourceAccountOptions = useMemo(
    () =>
      existingAccounts.map((item) => ({
        value: item.id,
        label:
          `${accountLabel(item)}`
          + `${item.display_phone ? ` · ${item.display_phone}` : ""}`
          + `${item.is_default ? " (varsayılan)" : ""}`,
      })),
    [existingAccounts],
  );

  if (!open) return null;

  const sourceAccount = existingAccounts.find((item) => item.id === sourceAccountId) || existingAccounts[0];
  const sameMeta = !account && metaMode === "same";
  const linkExisting = !account && metaMode === "link";

  const applySourceAccount = (item: WhatsAppAccount | undefined) => {
    if (!item) return;
    const next = {
      ...form,
      name: item.name || "",
      phone_number_id: item.phone_number_id || "",
      display_phone: item.display_phone || "",
      department: (item.department as CommunicationDepartment) || "COACHING",
      scope_type: item.scope_type || "ALL_SUBES",
      role_ids: [...(item.role_ids || [])],
      sube_ids: [...(item.sube_ids || [])],
    };
    setForm(next);
    setInitialSnapshot(serializeSnapshot(next));
  };

  const resetToModeAsk = () => {
    const clean = emptyForm();
    setForm(clean);
    setInitialSnapshot(serializeSnapshot(clean));
    setMetaMode("ask");
    setError(null);
  };

  const toggleRole = (id: number) => {
    setForm((prev) => ({
      ...prev,
      role_ids: prev.role_ids.includes(id)
        ? prev.role_ids.filter((x) => x !== id)
        : [...prev.role_ids, id],
    }));
  };

  const toggleSube = (id: number) => {
    setForm((prev) => ({
      ...prev,
      sube_ids: prev.sube_ids.includes(id)
        ? prev.sube_ids.filter((x) => x !== id)
        : [...prev.sube_ids, id],
    }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (linkExisting && !sourceAccount) {
      setError("Bağlanacak mevcut WhatsApp hattını seçin.");
      return;
    }
    if (form.scope_type === "SELECTED_SUBES" && form.sube_ids.length === 0) {
      setError("En az bir şube seçin veya kapsamı «Tüm şubeler» yapın.");
      return;
    }
    const phoneIdTrimmed = form.phone_number_id.trim();
    if (!linkExisting && !phoneIdTrimmed) {
      setError("Phone Number ID zorunludur.");
      return;
    }
    if (!linkExisting && !/^\d+$/.test(phoneIdTrimmed)) {
      setError("Phone Number ID yalnızca rakamlardan oluşmalıdır.");
      return;
    }
    if (!sameMeta && !linkExisting) {
      const wabaTrimmed = form.waba_id.trim();
      const appTrimmed = form.app_id.trim();
      if (wabaTrimmed && !/^\d+$/.test(wabaTrimmed)) {
        setError("WABA ID yalnızca rakamlardan oluşmalıdır.");
        return;
      }
      if (appTrimmed && !/^\d+$/.test(appTrimmed)) {
        setError("Meta App ID yalnızca rakamlardan oluşmalıdır.");
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    try {
      const payload: WhatsAppAccountWritePayload = linkExisting
        ? {
            phone_number_id: sourceAccount?.phone_number_id,
            reuse_existing_number: true,
            scope_type: form.scope_type,
            sube_ids: form.scope_type === "SELECTED_SUBES" ? form.sube_ids : [],
            copy_bindings: copyBindings,
          }
        : sameMeta
          ? {
              name: form.name.trim() || undefined,
              phone_number_id: phoneIdTrimmed,
              display_phone: form.display_phone.trim(),
              is_active: true,
              department: form.department,
              role_ids: form.role_ids,
              scope_type: form.scope_type,
              sube_ids: form.scope_type === "SELECTED_SUBES" ? form.sube_ids : [],
              same_meta_account: true,
              source_account_id: sourceAccount?.id,
              copy_bindings: copyBindings,
            }
          : {
              name: form.name.trim() || undefined,
              phone_number_id: phoneIdTrimmed,
              waba_id: form.waba_id.trim(),
              app_id: form.app_id.trim(),
              webhook_verify_token: form.webhook_verify_token.trim() || undefined,
              display_phone: form.display_phone.trim(),
              is_active: form.is_active,
              is_default: form.is_default,
              scope_type: form.scope_type,
              department: form.department,
              role_ids: form.role_ids,
              sube_ids: form.scope_type === "SELECTED_SUBES" ? form.sube_ids : [],
              copy_bindings: copyBindings,
            };
      if (!sameMeta && !linkExisting && form.access_token.trim()) {
        payload.access_token = form.access_token.trim();
      }
      if (!sameMeta && !linkExisting && form.app_secret.trim()) {
        payload.app_secret = form.app_secret.trim();
      }

      if (account) {
        await updateWhatsAppAccount(account.id, payload);
        onSaved("WhatsApp hattı güncellendi.");
      } else {
        const res = await createWhatsAppAccount(payload);
        if (res.reused) {
          const addedCount = res.added_sube_ids?.length ?? 0;
          const copiedCount = res.copied_bindings ?? 0;
          onSaved(
            `Mevcut numara şubelere bağlandı (${addedCount} yeni şube`
            + (copiedCount ? `, ${copiedCount} şablon eşlemesi kopyalandı` : "")
            + ").",
          );
        } else {
          onSaved("Yeni WhatsApp hattı eklendi.");
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kayıt başarısız");
    } finally {
      setSubmitting(false);
    }
  };

  const title = account
    ? "Hattı Düzenle"
    : metaMode === "ask"
      ? "Yeni WhatsApp hattı"
      : linkExisting
        ? "Mevcut numarayı şubelere bağla"
        : sameMeta
          ? "Yeni numara (aynı Meta)"
          : "Yeni WhatsApp Hattı";

  return (
    <>
      <div className="comm-drawer-overlay" onClick={requestClose} role="presentation" />
      <div className="comm-drawer" role="dialog" aria-modal="true" aria-labelledby="account-drawer-title">
        <div className="comm-drawer-header">
          <h2 id="account-drawer-title">{title}</h2>
          <button type="button" className="comm-drawer-close" onClick={requestClose} aria-label="Kapat">
            ×
          </button>
        </div>

        {error && <div className="comm-alert comm-alert-danger" role="alert">{error}</div>}
        {metaFetchError && (
          <div className="comm-alert comm-alert-warning" role="alert" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span>{metaFetchError}</span>
            <button type="button" className="comm-btn-secondary" style={{ padding: "4px 10px", fontSize: "0.75rem" }} onClick={loadMetadata}>
              Tekrar dene
            </button>
          </div>
        )}

        {metaMode === "ask" ? (
          <div className="comm-form-grid">
            <p className="comm-field-hint" style={{ margin: 0 }}>
              Aynı numarayı birden fazla şubede kullanabilirsiniz. Token ve WABA’yı tekrar girmeniz gerekmez.
            </p>
            <div className="comm-meta-choice-grid">
              <button
                type="button"
                className="comm-meta-choice"
                onClick={() => {
                  setMetaMode("link");
                  applySourceAccount(sourceAccount);
                }}
              >
                <strong>Mevcut numarayı şubelere bağla</strong>
                <span>
                  {sourceAccount
                    ? `«${accountLabel(sourceAccount)}» hattını başka şubelerde de kullanın. Ayarlar kopyalanır.`
                    : "Kayıtlı WhatsApp numarasını ek şubelere bağlayın. Ayarlar kopyalanır."}
                </span>
              </button>
              <button type="button" className="comm-meta-choice" onClick={() => setMetaMode("same")}>
                <strong>Yeni numara, aynı Meta hesabı</strong>
                <span>
                  Farklı bir Phone Number ID girilir. Token, WABA ve App ID
                  {sourceAccount ? ` «${accountLabel(sourceAccount)}»` : " mevcut hat"}
                  {" "}üzerinden kullanılır.
                </span>
              </button>
              <button type="button" className="comm-meta-choice" onClick={() => setMetaMode("other")}>
                <strong>Yeni numara, farklı Meta hesabı</strong>
                <span>Token, WABA, App ID ve diğer bilgileri bu numara için ayrı gireceksiniz.</span>
              </button>
            </div>
            <div className="comm-drawer-footer" style={{ display: "flex", gap: "0.75rem", justifyContent: "flex-end" }}>
              <button type="button" className="comm-btn-secondary" onClick={onClose}>
                İptal
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="comm-form-grid">
            {(sameMeta || linkExisting) && existingAccounts.length > 0 && (
              <div className="comm-form-field">
                <label htmlFor="acc-source">
                  {linkExisting ? "Bağlanacak numara" : "Kaynak Meta hesabı"}
                </label>
                <AuraSelect
                  id="acc-source"
                  value={sourceAccountId}
                  options={sourceAccountOptions}
                  onChange={(nextId) => {
                    setSourceAccountId(nextId);
                    if (linkExisting) {
                      applySourceAccount(existingAccounts.find((item) => item.id === nextId));
                    }
                  }}
                />
              </div>
            )}

            {sameMeta && (
              <p className="comm-field-hint" style={{ margin: 0 }}>
                Token, WABA ve App ID kopyalanır. Bu formda yalnızca yeni hattın Phone Number ID’si gerekir.
              </p>
            )}
            {linkExisting && (
              <p className="comm-field-hint" style={{ margin: 0 }}>
                Token, WABA ve App ID tekrar girilmez. Numara seçili şubelerde de kullanılmaya başlar;
                şube özel bildirim ayarları kopyalanır.
              </p>
            )}

            {!linkExisting && (
              <div className="comm-form-field">
                <label htmlFor="acc-name">Hesap adı</label>
                <input
                  id="acc-name"
                  type="text"
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={sameMeta ? "Örn: Muhasebe WhatsApp" : "Örn: Merkez Kampüs WhatsApp"}
                />
              </div>
            )}
            {!linkExisting && (
              <div className="comm-form-field">
                <label htmlFor="acc-phone-id">Phone Number ID *</label>
                <input
                  id="acc-phone-id"
                  type="text"
                  inputMode="numeric"
                  maxLength={64}
                  value={form.phone_number_id}
                  onChange={(e) => setForm({ ...form, phone_number_id: e.target.value })}
                  placeholder="Örn: 123456789012345"
                  required
                />
                <p className="comm-webhook-hint">
                  Görünen numara (+90 5XX…) değil. WhatsApp Manager → Telefon numaraları
                  içindeki <strong>Phone number ID</strong> (uzun sayı).
                </p>
              </div>
            )}

            {!sameMeta && !linkExisting && (
              <>
                <div className="comm-form-field">
                  <label htmlFor="acc-waba">WABA ID</label>
                  <input
                    id="acc-waba"
                    type="text"
                    inputMode="numeric"
                    maxLength={64}
                    value={form.waba_id}
                    onChange={(e) => setForm({ ...form, waba_id: e.target.value })}
                    placeholder="WhatsApp Business Account ID"
                  />
                </div>
                <div className="comm-form-field">
                  <label htmlFor="acc-app-id">Meta App ID</label>
                  <input
                    id="acc-app-id"
                    type="text"
                    inputMode="numeric"
                    maxLength={64}
                    value={form.app_id}
                    onChange={(e) => setForm({ ...form, app_id: e.target.value })}
                    placeholder="Boş bırakılırsa token / bağlantı testinden alınır"
                  />
                  <p className="comm-webhook-hint">
                    Open Graph <code>fb:app_id</code> ve şablon medya yükleme için. Meta → App → Settings → Basic.
                  </p>
                </div>
                <div className="comm-form-field">
                  <label htmlFor="acc-token">Access Token</label>
                  <input
                    id="acc-token"
                    type="password"
                    autoComplete="new-password"
                    value={form.access_token}
                    onChange={(e) => setForm({ ...form, access_token: e.target.value })}
                    placeholder={
                      account?.has_token
                        ? "Kayıtlı — değiştirmek için yeni token yazın"
                        : "System user token"
                    }
                  />
                </div>
                <div className="comm-form-field">
                  <label htmlFor="acc-secret">App Secret</label>
                  <input
                    id="acc-secret"
                    type="password"
                    autoComplete="new-password"
                    value={form.app_secret}
                    onChange={(e) => setForm({ ...form, app_secret: e.target.value })}
                    placeholder={
                      account?.has_app_secret
                        ? "Kayıtlı — değiştirmek için yeni App Secret yazın"
                        : "Meta App Secret (webhook imza doğrulama)"
                    }
                  />
                </div>
                <div className="comm-form-field">
                  <label htmlFor="acc-verify">Webhook Verify Token</label>
                  <input
                    id="acc-verify"
                    type="password"
                    autoComplete="new-password"
                    value={form.webhook_verify_token}
                    onChange={(e) => setForm({ ...form, webhook_verify_token: e.target.value })}
                    placeholder={
                      account?.has_verify_token
                        ? "Kayıtlı — değiştirmek için yeni değeri yazın"
                        : "Meta webhook doğrulama anahtarı"
                    }
                  />
                </div>
              </>
            )}

            {!linkExisting && (
              <div className="comm-form-field">
                <label htmlFor="acc-display">Görünen Numara</label>
                <input
                  id="acc-display"
                  type="text"
                  maxLength={32}
                  value={form.display_phone}
                  onChange={(e) => setForm({ ...form, display_phone: e.target.value })}
                  placeholder="+90 5XX XXX XX XX"
                />
              </div>
            )}

            {!sameMeta && !linkExisting && (
              <div style={{ display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={form.is_active}
                    onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                  />
                  <span style={{ fontSize: "0.875rem", fontWeight: 500 }}>Aktif</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={form.is_default}
                    onChange={(e) => setForm({ ...form, is_default: e.target.checked })}
                  />
                  <span style={{ fontSize: "0.875rem", fontWeight: 500 }}>Varsayılan hesap</span>
                </label>
              </div>
            )}

            {!linkExisting && (
              <div className="comm-form-field">
                <label htmlFor="acc-department">Departman</label>
                <AuraSelect
                  id="acc-department"
                  value={form.department}
                  options={DEPARTMENT_OPTIONS}
                  onChange={(val) => setForm({ ...form, department: val as CommunicationDepartment })}
                />
              </div>
            )}

            <div className="comm-form-field">
              <label htmlFor="acc-scope">Şube kapsamı</label>
              <AuraSelect
                id="acc-scope"
                value={form.scope_type}
                options={SCOPE_OPTIONS}
                onChange={(val) => setForm({ ...form, scope_type: val as WhatsAppAccountScope })}
              />
              <p className="comm-field-hint" style={{ margin: "6px 0 0" }}>
                Aynı numara birden fazla şubede kullanılabilir. Token ve WABA tekrar girilmez.
              </p>
            </div>

            {form.scope_type === "SELECTED_SUBES" && (
              <div className="comm-form-field">
                <label>Şubeler</label>
                <div className="comm-checkbox-grid">
                  {subeler.length === 0 ? (
                    <p className="comm-studio-muted">Şube bulunamadı.</p>
                  ) : (
                    subeler.map((s) => (
                      <label key={s.id} className="comm-checkbox-item">
                        <input
                          type="checkbox"
                          checked={form.sube_ids.includes(s.id)}
                          onChange={() => toggleSube(s.id)}
                        />
                        <span>{s.ad}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}

            {(linkExisting || sameMeta || account) && form.scope_type === "SELECTED_SUBES" && (
              <label style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={copyBindings}
                  onChange={(e) => setCopyBindings(e.target.checked)}
                />
                <span style={{ fontSize: "0.8125rem", lineHeight: 1.4 }}>
                  Yeni eklenen şubelere bildirim şablon eşlemelerini kopyala
                </span>
              </label>
            )}

            {!linkExisting && (
              <div className="comm-form-field">
                <label>Bu hesabı kullanabilecek roller (boş = tüm roller — dikkatli kullanın)</label>
                <p className="comm-field-hint" style={{ margin: "0 0 8px", fontSize: 12 }}>
                  Seçili roller sohbetlerde yalnızca bu numarayı görür ve kullanır. Muhasebe hattı için yalnızca
                  muhasebe rolünü işaretleyin.
                </p>
                <div className="comm-checkbox-grid">
                  {roles.length === 0 ? (
                    <p className="comm-studio-muted">Rol bulunamadı.</p>
                  ) : (
                    roles.map((r) => (
                      <label key={r.id} className="comm-checkbox-item">
                        <input
                          type="checkbox"
                          checked={form.role_ids.includes(r.id)}
                          onChange={() => toggleRole(r.id)}
                        />
                        <span>{r.name}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="comm-drawer-footer" style={{ display: "flex", gap: "0.75rem", justifyContent: "flex-end" }}>
              {!account && existingAccounts.length > 0 && (
                <button
                  type="button"
                  className="comm-btn-secondary"
                  onClick={resetToModeAsk}
                  disabled={submitting}
                >
                  Geri
                </button>
              )}
              <button type="button" className="comm-btn-secondary" onClick={requestClose} disabled={submitting}>
                İptal
              </button>
              <button type="submit" className="comm-btn-primary" disabled={submitting}>
                {submitting ? "Kaydediliyor…" : account ? "Güncelle" : linkExisting ? "Şubelere bağla" : "Oluştur"}
              </button>
            </div>
          </form>
        )}
      </div>

      <UnsavedChangesModal
        open={confirmDiscardOpen}
        title="Değişiklikleri sil"
        message="Kaydedilmemiş değişiklikleriniz var. Kapatmak istediğinize emin misiniz?"
        confirmLabel="Değişiklikleri at"
        cancelLabel="Düzenlemeye devam et"
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
      />
    </>
  );
}
