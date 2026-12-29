"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { GitBranch, Inbox } from "lucide-react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import { CommConfirmDialog, CommConfirmState, CommunicationPageShell } from "@/components/communication";
import { useSheetChrome } from "@/components/communication/useSheetChrome";
import UnsavedChangesModal from "@/components/UnsavedChangesModal";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import "@/components/communication/communication.css";
import {
  CommunicationDepartment,
  DEPARTMENT_LABELS,
  ROUTING_CONTACT_TYPE_LABELS,
  ROUTING_QUEUE_BEHAVIOR_LABELS,
  RoutingContactType,
  RoutingQueueBehavior,
  RoutingRule,
  RoutingRuleActions,
  RoutingRuleConditions,
  RoutingSetStatus,
  createRoutingRule,
  deleteRoutingRule,
  fetchRoutingRules,
  updateRoutingRule,
} from "@/lib/communication-api";

const DEPARTMENTS: CommunicationDepartment[] = [
  "COACHING",
  "ACCOUNTING",
  "SECRETARIAT",
  "GUIDANCE",
  "ADMISSIONS",
  "MANAGEMENT",
];

const CONTACT_TYPES: RoutingContactType[] = ["RAW_PHONE", "OGRENCI", "VELI", "PERSONEL"];
const QUEUE_BEHAVIORS: RoutingQueueBehavior[] = ["unclaimed", "assign_coach", "needs_support"];
const SET_STATUSES: Array<RoutingSetStatus | ""> = ["", "NEW", "WAITING", "NEEDS_SUPPORT"];

const DEPARTMENT_OPTIONS = DEPARTMENTS.map((d) => ({ value: d, label: DEPARTMENT_LABELS[d] }));
const DEPARTMENT_OVERRIDE_OPTIONS = [
  { value: "", label: "Kural departmanı" },
  ...DEPARTMENT_OPTIONS,
];
const HAS_COACH_OPTIONS = [
  { value: "any", label: "Fark etmez" },
  { value: "no", label: "Koçu yok" },
  { value: "yes", label: "Koçu var" },
];
const QUEUE_BEHAVIOR_OPTIONS = [
  { value: "", label: "Seçilmedi" },
  ...QUEUE_BEHAVIORS.map((b) => ({ value: b, label: ROUTING_QUEUE_BEHAVIOR_LABELS[b] })),
];
const SET_STATUS_OPTIONS = SET_STATUSES.map((s) => ({
  value: s,
  label: s || "Kuyruk davranışından",
}));

type HasCoachFilter = "any" | "yes" | "no";

interface RuleFormState {
  name: string;
  department: CommunicationDepartment;
  priority: string;
  is_active: boolean;
  has_coach: HasCoachFilter;
  contact_types: RoutingContactType[];
  queue_behavior: RoutingQueueBehavior | "";
  set_status: RoutingSetStatus | "";
  set_department: CommunicationDepartment | "";
}

const EMPTY_FORM: RuleFormState = {
  name: "",
  department: "COACHING",
  priority: "100",
  is_active: true,
  has_coach: "no",
  contact_types: [],
  queue_behavior: "unclaimed",
  set_status: "",
  set_department: "",
};

function formSnapshot(form: RuleFormState): string {
  return JSON.stringify({
    ...form,
    contact_types: [...form.contact_types].sort(),
  });
}

function formToConditions(form: RuleFormState): RoutingRuleConditions {
  const conditions: RoutingRuleConditions = {};
  if (form.has_coach === "yes") conditions.has_coach = true;
  if (form.has_coach === "no") conditions.has_coach = false;
  if (form.contact_types.length > 0) conditions.contact_types = form.contact_types;
  return conditions;
}

function formToActions(form: RuleFormState): RoutingRuleActions {
  const actions: RoutingRuleActions = {};
  if (form.queue_behavior) actions.queue_behavior = form.queue_behavior;
  if (form.set_status) actions.set_status = form.set_status;
  if (form.set_department) actions.set_department = form.set_department;
  return actions;
}

function ruleToForm(rule: RoutingRule): RuleFormState {
  const cond = rule.conditions || {};
  const act = rule.actions || {};
  let has_coach: HasCoachFilter = "any";
  if (cond.has_coach === true) has_coach = "yes";
  if (cond.has_coach === false) has_coach = "no";
  return {
    name: rule.name,
    department: (rule.department as CommunicationDepartment) || "COACHING",
    priority: String(rule.priority ?? 100),
    is_active: rule.is_active,
    has_coach,
    contact_types: Array.isArray(cond.contact_types) ? [...cond.contact_types] : [],
    queue_behavior: (act.queue_behavior as RoutingQueueBehavior) || "",
    set_status: (act.set_status as RoutingSetStatus) || "",
    set_department: (act.set_department as CommunicationDepartment) || "",
  };
}

function conditionChips(rule: RoutingRule): string[] {
  const chips: string[] = [];
  const cond = rule.conditions || {};
  if (cond.has_coach === true) chips.push("Koçu var");
  if (cond.has_coach === false) chips.push("Koçu yok");
  if (Array.isArray(cond.contact_types)) {
    for (const t of cond.contact_types) {
      chips.push(ROUTING_CONTACT_TYPE_LABELS[t] || t);
    }
  }
  if (cond.queue) chips.push(`Kuyruk: ${cond.queue}`);
  return chips.length ? chips : ["Tüm eşleşmeler"];
}

function actionChips(rule: RoutingRule): string[] {
  const chips: string[] = [];
  const act = rule.actions || {};
  const dept = act.set_department || rule.department;
  if (dept) chips.push(DEPARTMENT_LABELS[dept] || dept);
  if (act.queue_behavior) {
    chips.push(ROUTING_QUEUE_BEHAVIOR_LABELS[act.queue_behavior] || act.queue_behavior);
  }
  if (act.set_status) chips.push(`Durum: ${act.set_status}`);
  return chips;
}

export default function YonlendirmePage() {
  const [rules, setRules] = useState<RoutingRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [editing, setEditing] = useState<RoutingRule | null>(null);
  const [form, setForm] = useState<RuleFormState>(EMPTY_FORM);
  const [initialSnapshot, setInitialSnapshot] = useState(() => formSnapshot(EMPTY_FORM));
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<CommConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const reqSeqRef = useRef(0);

  const load = useCallback(async (isInitial = false) => {
    const seq = ++reqSeqRef.current;
    if (isInitial) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const data = await fetchRoutingRules();
      if (seq !== reqSeqRef.current) return;
      setRules(data.rules || []);
    } catch (e) {
      if (seq !== reqSeqRef.current) return;
      setError(e instanceof Error ? e.message : "Yüklenemedi");
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    load(true);
  }, [load]);

  const sortedRules = useMemo(
    () => [...rules].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, "tr")),
    [rules],
  );

  const isDirty = drawerOpen && formSnapshot(form) !== initialSnapshot;

  const forceCloseDrawer = useCallback(() => {
    setDrawerOpen(false);
    setEditing(null);
    setDrawerError(null);
    setConfirmDiscardOpen(false);
  }, []);

  const requestCloseDrawer = useCallback(() => {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    forceCloseDrawer();
  }, [forceCloseDrawer, isDirty, saving]);

  useSheetChrome(drawerOpen, requestCloseDrawer);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setInitialSnapshot(formSnapshot(EMPTY_FORM));
    setDrawerError(null);
    setSuccess(null);
    setDrawerOpen(true);
  };

  const openEdit = (rule: RoutingRule) => {
    const next = ruleToForm(rule);
    setEditing(rule);
    setForm(next);
    setInitialSnapshot(formSnapshot(next));
    setDrawerError(null);
    setSuccess(null);
    setDrawerOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      setDrawerError("Kural adı zorunludur.");
      return;
    }
    if (trimmedName.length > 120) {
      setDrawerError("Kural adı en fazla 120 karakter olabilir.");
      return;
    }
    const prioNum = form.priority.trim() === "" ? 100 : Number(form.priority);
    if (!Number.isInteger(prioNum) || prioNum < 0 || prioNum > 32767) {
      setDrawerError("Öncelik 0 ile 32767 arasında tam sayı olmalıdır.");
      return;
    }

    setSaving(true);
    setDrawerError(null);
    setError(null);
    setSuccess(null);
    const payload = {
      name: trimmedName,
      department: form.department,
      priority: prioNum,
      is_active: form.is_active,
      conditions: formToConditions(form),
      actions: formToActions(form),
    };
    try {
      if (editing) {
        await updateRoutingRule(editing.id, payload);
        setSuccess("Kural güncellendi.");
      } else {
        await createRoutingRule(payload);
        setSuccess("Kural eklendi.");
      }
      forceCloseDrawer();
      await load(false);
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : "Kaydedilemedi");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (rule: RoutingRule) => {
    setBusyId(rule.id);
    setError(null);
    setSuccess(null);
    try {
      await updateRoutingRule(rule.id, { is_active: !rule.is_active });
      setSuccess(`"${rule.name}" ${!rule.is_active ? "aktifleştirildi" : "pasifleştirildi"}.`);
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Güncellenemedi");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = (rule: RoutingRule) => {
    setConfirmState({
      title: "Kuralı sil",
      description: `"${rule.name}" yönlendirme kuralını silmek istediğinize emin misiniz?`,
      confirmLabel: "Sil",
      danger: true,
      onConfirm: async () => {
        setConfirmBusy(true);
        setBusyId(rule.id);
        setError(null);
        setSuccess(null);
        try {
          await deleteRoutingRule(rule.id);
          setConfirmState(null);
          setSuccess(`"${rule.name}" kuralı silindi.`);
          await load(false);
        } catch (err) {
          setConfirmState(null);
          setError(err instanceof Error ? err.message : "Silinemedi");
        } finally {
          setConfirmBusy(false);
          setBusyId(null);
        }
      },
    });
  };

  const addDefaultRule = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await createRoutingRule({
        name: "Koçsuz / bilinmeyen → Yeni Gelenler",
        department: "COACHING",
        priority: 100,
        is_active: true,
        conditions: { has_coach: false },
        actions: { queue_behavior: "unclaimed", set_status: "NEW" },
      });
      setSuccess("Varsayılan kural eklendi.");
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Eklenemedi");
    } finally {
      setSaving(false);
    }
  };

  const toggleContactType = (type: RoutingContactType) => {
    setForm((prev) => {
      const set = new Set(prev.contact_types);
      if (set.has(type)) set.delete(type);
      else set.add(type);
      return { ...prev, contact_types: Array.from(set) as RoutingContactType[] };
    });
  };

  return (
    <CommunicationPageShell
      title="Yönlendirme Kuralları"
      subtitle="Departman bazlı kuyruk davranışını kod değiştirmeden yapılandırın"
      icon={<GitBranch size={20} strokeWidth={2} />}
      breadcrumbs={[{ label: "İletişim", href: "/admin/iletisim/sohbetler" }, { label: "Yönlendirme Kuralları" }]}
      actions={
        <button type="button" className="comm-btn-primary" onClick={openCreate}>
          + Yeni Kural
        </button>
      }
    >
      {error && <div className="comm-alert comm-alert-danger" role="alert">{error}</div>}
      {success && <div className="comm-alert comm-alert-success" role="status">{success}</div>}

      <div className="comm-dash-card comm-routing-info" style={{ marginBottom: 16 }}>
        <p>
          Varsayılan departman{" "}
          <Link href="/admin/iletisim/whatsapp-hesaplari" className="comm-inline-link">
            WhatsApp Hatları
          </Link>{" "}
          ayarından gelir. Aktif kurallar öncelik sırasıyla (küçük sayı önce) değerlendirilir; ilk eşleşen
          kural departman ve kuyruk durumunu override eder. Eşleşme yoksa varsayılan davranış
          (koçsuz / bilinmeyen → Yeni Gelenler) uygulanır.
        </p>
      </div>

      {loading ? (
        <PageLoadingCard label="Yönlendirme kuralları yükleniyor…" />
      ) : sortedRules.length === 0 ? (
        <div className="comm-card" style={{ textAlign: "center", padding: "2.5rem" }}>
          <Inbox size={36} strokeWidth={1.5} style={{ opacity: 0.55, marginBottom: "0.75rem" }} aria-hidden="true" />
          <p className="comm-studio-muted" style={{ margin: "0 0 0.5rem" }}>
            Henüz kural yok.
          </p>
          <p className="comm-studio-muted" style={{ margin: "0 0 1.25rem", fontSize: 13 }}>
            Varsayılan davranış: koçsuz / bilinmeyen numara → Yeni Gelenler kuyruğu.
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            <button type="button" className="comm-btn-primary" onClick={addDefaultRule} disabled={saving}>
              {saving ? "Ekleniyor…" : "Varsayılan kuralı ekle"}
            </button>
            <button type="button" className="comm-btn-secondary" onClick={openCreate}>
              Özel kural oluştur
            </button>
          </div>
        </div>
      ) : (
        <div className="comm-table-wrap comm-routing-table-wrap" aria-busy={refreshing}>
          <table className="comm-table comm-table-cards comm-routing-table">
            <thead>
              <tr>
                <th>Ad</th>
                <th>Öncelik</th>
                <th>Koşullar</th>
                <th>Aksiyon</th>
                <th>Aktif</th>
                <th>İşlemler</th>
              </tr>
            </thead>
            <tbody>
              {sortedRules.map((rule) => (
                <tr key={rule.id}>
                  <td data-label="Ad">
                    <button
                      type="button"
                      onClick={() => openEdit(rule)}
                      className="comm-table-link-btn"
                    >
                      {rule.name}
                    </button>
                  </td>
                  <td data-label="Öncelik">{rule.priority}</td>
                  <td data-label="Koşullar">
                    <div className="comm-ops-tags">
                      {conditionChips(rule).map((chip) => (
                        <span key={chip} className="comm-sablon-card-badge">
                          {chip}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td data-label="Aksiyon">
                    <div className="comm-ops-tags">
                      {actionChips(rule).map((chip) => (
                        <span key={chip} className="comm-sablon-card-badge">
                          {chip}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td data-label="Durum">
                    <button
                      type="button"
                      className={`comm-filter-chip-toggle${rule.is_active ? " active" : ""}`}
                      disabled={busyId === rule.id}
                      onClick={() => handleToggleActive(rule)}
                    >
                      {rule.is_active ? "Aktif" : "Pasif"}
                    </button>
                  </td>
                  <td data-label="İşlemler" className="comm-routing-actions-cell">
                    <button
                      type="button"
                      className="comm-btn-secondary"
                      style={{ padding: "4px 10px", fontSize: "0.75rem" }}
                      onClick={() => openEdit(rule)}
                    >
                      Düzenle
                    </button>
                    <button
                      type="button"
                      className="comm-btn-secondary comm-btn-danger"
                      style={{ padding: "4px 10px", fontSize: "0.75rem" }}
                      disabled={busyId === rule.id}
                      onClick={() => handleDelete(rule)}
                    >
                      Sil
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {drawerOpen && (
        <>
          <div className="comm-drawer-overlay" onClick={requestCloseDrawer} role="presentation" />
          <div
            className="comm-drawer comm-sablon-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="routing-drawer-title"
          >
            <form onSubmit={handleSubmit} className="comm-sablon-drawer-form">
              <div className="comm-drawer-header">
                <h2 id="routing-drawer-title">{editing ? "Kuralı düzenle" : "Yeni kural"}</h2>
                <button
                  type="button"
                  className="comm-drawer-close"
                  onClick={requestCloseDrawer}
                  aria-label="Kapat"
                >
                  ×
                </button>
              </div>

              {drawerError && (
                <div className="comm-alert comm-alert-danger" role="alert" style={{ marginBottom: 12 }}>
                  {drawerError}
                </div>
              )}

              <div className="comm-form-field">
                <label htmlFor="rule-name">Kural adı</label>
                <input
                  id="rule-name"
                  type="text"
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  required
                  placeholder="Örn. Koçsuz → Yeni Gelenler"
                />
              </div>

              <div className="comm-filter-row">
                <div className="comm-form-field">
                  <label htmlFor="rule-dept">Departman (kural)</label>
                  <AuraSelect
                    id="rule-dept"
                    value={form.department}
                    options={DEPARTMENT_OPTIONS}
                    onChange={(val) =>
                      setForm((p) => ({ ...p, department: val as CommunicationDepartment }))
                    }
                  />
                </div>
                <div className="comm-form-field">
                  <label htmlFor="rule-priority">Öncelik</label>
                  <input
                    id="rule-priority"
                    type="number"
                    min={0}
                    max={32767}
                    step={1}
                    value={form.priority}
                    onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value }))}
                  />
                  <small className="comm-studio-muted">Küçük sayı önce uygulanır (0–32767).</small>
                </div>
              </div>

              <label className="comm-recipient-check" style={{ marginBottom: 12 }}>
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm((p) => ({ ...p, is_active: e.target.checked }))}
                />
                <span><strong>Aktif</strong></span>
              </label>

              <div className="comm-filter-block-title">Koşullar</div>
              <div className="comm-form-field">
                <label htmlFor="rule-has-coach">Koç durumu</label>
                <AuraSelect
                  id="rule-has-coach"
                  value={form.has_coach}
                  options={HAS_COACH_OPTIONS}
                  onChange={(val) => setForm((p) => ({ ...p, has_coach: val as HasCoachFilter }))}
                />
              </div>

              <div className="comm-form-field">
                <div className="comm-filter-block-title">İletişim tipi</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                  {CONTACT_TYPES.map((t) => (
                    <button
                      key={t}
                      type="button"
                      className={`comm-filter-chip-toggle${form.contact_types.includes(t) ? " active" : ""}`}
                      onClick={() => toggleContactType(t)}
                    >
                      {ROUTING_CONTACT_TYPE_LABELS[t]}
                    </button>
                  ))}
                </div>
                <small className="comm-studio-muted">Boş bırakılırsa tüm tipler.</small>
              </div>

              <div className="comm-filter-block-title" style={{ marginTop: 12 }}>Aksiyonlar</div>
              <div className="comm-form-field">
                <label htmlFor="rule-queue-behavior">Kuyruk davranışı</label>
                <AuraSelect
                  id="rule-queue-behavior"
                  value={form.queue_behavior}
                  options={QUEUE_BEHAVIOR_OPTIONS}
                  onChange={(val) =>
                    setForm((p) => ({ ...p, queue_behavior: val as RoutingQueueBehavior | "" }))
                  }
                />
              </div>

              <div className="comm-filter-row">
                <div className="comm-form-field">
                  <label htmlFor="rule-set-status">Durum (opsiyonel)</label>
                  <AuraSelect
                    id="rule-set-status"
                    value={form.set_status}
                    options={SET_STATUS_OPTIONS}
                    onChange={(val) =>
                      setForm((p) => ({ ...p, set_status: val as RoutingSetStatus | "" }))
                    }
                  />
                </div>
                <div className="comm-form-field">
                  <label htmlFor="rule-set-dept">Departman override</label>
                  <AuraSelect
                    id="rule-set-dept"
                    value={form.set_department}
                    options={DEPARTMENT_OVERRIDE_OPTIONS}
                    onChange={(val) =>
                      setForm((p) => ({
                        ...p,
                        set_department: val as CommunicationDepartment | "",
                      }))
                    }
                  />
                </div>
              </div>

              <div className="comm-step-actions" style={{ marginTop: 16 }}>
                <button type="button" className="comm-btn-secondary" onClick={requestCloseDrawer} disabled={saving}>
                  İptal
                </button>
                <button type="submit" className="comm-btn-primary" disabled={saving}>
                  {saving ? "Kaydediliyor…" : editing ? "Güncelle" : "Kaydet"}
                </button>
              </div>
            </form>
          </div>
        </>
      )}

      <CommConfirmDialog
        state={confirmState}
        busy={confirmBusy}
        onClose={() => setConfirmState(null)}
      />

      <UnsavedChangesModal
        open={confirmDiscardOpen}
        title="Değişiklikleri sil"
        message="Kaydedilmemiş değişiklikleriniz var. Kapatmak istediğinize emin misiniz?"
        confirmLabel="Değişiklikleri at"
        cancelLabel="Düzenlemeye devam et"
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={forceCloseDrawer}
      />
    </CommunicationPageShell>
  );
}
