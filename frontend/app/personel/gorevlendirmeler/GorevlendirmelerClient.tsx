"use client";

import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Briefcase,
  Calendar,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { usePersonelPath } from "@/components/personel/PersonelPathProvider";
import { useKurum } from "@/lib/contexts/KurumContext";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { resolveMediaUrl } from "@/lib/resolve-media-url";
import AppDatePicker from "@/components/ui/AppDatePicker";
import PortalSelect from "@/components/ui/PortalSelect";
import PersonelConfirmModal from "@/components/personel/PersonelConfirmModal";
import "../personel-aura.css";

interface Gorevlendirme {
  id: number;
  personel_id: number;
  personel_ad: string;
  personel_fotograf: string | null;
  egitim_yili_id: number;
  egitim_yili_ad: string;
  gorev_sube_id: number;
  gorev_sube_ad: string | null;
  rol_id: number | null;
  rol_ad: string | null;
  brans_id: number | null;
  brans_ad: string | null;
  gorev_baslangic: string | null;
  gorev_bitis: string | null;
  aktif_mi: boolean;
  notlar: string;
}

interface HelperData {
  personeller: { id: number; ad: string }[];
  subeler: { id: number; ad: string; kod: string }[];
  roller: { id: number; ad: string; kod: string; level: number; is_system_role: boolean }[];
  branslar: { id: number; ad: string; kod: string }[];
}

function personInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : parts[0][1] ?? "";
  return (first + last).toLocaleUpperCase("tr-TR");
}

function avatarTone(name: string) {
  const tones = ["a", "b", "c", "d", "e", "f"] as const;
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash + name.charCodeAt(i)) % tones.length;
  return tones[hash];
}

function roleTone(role: string | null) {
  const value = (role || "").toLocaleLowerCase("tr-TR");
  if (value.includes("öğretmen")) return "teacher";
  if (value.includes("koç")) return "coach";
  if (value.includes("yönetici") || value.includes("müdür")) return "lead";
  return "other";
}

function formatDate(dateStr: string | null) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  return Number.isNaN(d.getTime()) ? dateStr : d.toLocaleDateString("tr-TR");
}

export default function GorevlendirmelerClient() {
  const { basePath: personelHomeHref } = usePersonelPath();
  const { activeEgitimYili, activeSube, activeKurum, initialized } = useKurum();
  const searchParams = useSearchParams();
  const prefilledPersonelRef = useRef(false);

  const [gorevlendirmeler, setGorevlendirmeler] = useState<Gorevlendirme[]>([]);
  const [helperData, setHelperData] = useState<HelperData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");

  const [showDrawer, setShowDrawer] = useState(false);
  const [drawerMode, setDrawerMode] = useState<"create" | "edit">("create");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const [deletingItem, setDeletingItem] = useState<Gorevlendirme | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    personel_id: "" as number | "",
    egitim_yili_id: "" as number | "",
    gorev_sube_id: "" as number | "",
    rol_id: "" as number | "",
    brans_id: "" as number | "",
    gorev_baslangic: "",
    gorev_bitis: "",
    aktif_mi: true,
    notlar: "",
  });

  const selectedYilId = activeEgitimYili?.id ?? null;
  const helperSeq = useRef(0);
  const listSeq = useRef(0);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flashSuccess = useCallback((msg: string) => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
    setSuccessMessage(msg);
    successTimerRef.current = setTimeout(() => {
      setSuccessMessage(null);
      successTimerRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => () => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
  }, []);

  useEffect(() => {
    if (!showDrawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving && !deletingItem) setShowDrawer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showDrawer, saving, deletingItem]);

  const fetchHelperData = useCallback(async () => {
    const seq = ++helperSeq.current;
    setHelperData(null);
    if (!initialized || !activeSube?.id) return;
    try {
      const result = await apiGet<HelperData>("/personel/api/gorevlendirme/helper-data/");
      if (seq !== helperSeq.current) return;
      if (result.success && result.data) setHelperData(result.data);
    } catch {
      // silent; user sees empty dropdowns
    }
  }, [initialized, activeSube?.id, activeKurum?.id, selectedYilId]);

  const fetchGorevlendirmeler = useCallback(async () => {
    const seq = ++listSeq.current;
    setGorevlendirmeler([]);
    if (!initialized || !activeSube?.id || !selectedYilId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await apiGet<{ gorevlendirmeler?: Gorevlendirme[] }>(
        `/personel/api/gorevlendirmeler/?egitim_yili_id=${selectedYilId}`,
      );
      if (seq !== listSeq.current) return;
      if (result.success) {
        setGorevlendirmeler(
          (result.gorevlendirmeler ?? result.data?.gorevlendirmeler ?? []) as Gorevlendirme[],
        );
      } else {
        setError(result.error || "Görevlendirmeler yüklenemedi.");
      }
    } catch {
      if (seq === listSeq.current) setError("Veri yüklenirken hata oluştu.");
    } finally {
      if (seq === listSeq.current) setLoading(false);
    }
  }, [selectedYilId, initialized, activeSube?.id, activeKurum?.id]);

  useEffect(() => {
    void fetchHelperData();
  }, [fetchHelperData]);

  useEffect(() => {
    void fetchGorevlendirmeler();
  }, [fetchGorevlendirmeler]);

  useEffect(() => {
    if (selectedYilId) {
      setFormData((prev) =>
        prev.egitim_yili_id === selectedYilId ? prev : { ...prev, egitim_yili_id: selectedYilId },
      );
    }
  }, [selectedYilId]);

  useEffect(() => {
    if (prefilledPersonelRef.current || !helperData?.personeller?.length) return;
    const raw = searchParams.get("personel_id");
    if (!raw) return;
    const personelId = Number(raw);
    if (!personelId || !helperData.personeller.some((p) => p.id === personelId)) return;
    prefilledPersonelRef.current = true;
    setFormData({
      personel_id: personelId,
      egitim_yili_id: selectedYilId || "",
      gorev_sube_id: "",
      rol_id: "",
      brans_id: "",
      gorev_baslangic: new Date().toISOString().split("T")[0],
      gorev_bitis: "",
      aktif_mi: true,
      notlar: "",
    });
    setDrawerMode("create");
    setShowDrawer(true);
  }, [searchParams, helperData, selectedYilId]);

  const resetForm = () => {
    setFormData({
      personel_id: "",
      egitim_yili_id: selectedYilId || "",
      gorev_sube_id: "",
      rol_id: "",
      brans_id: "",
      gorev_baslangic: new Date().toISOString().split("T")[0],
      gorev_bitis: "",
      aktif_mi: true,
      notlar: "",
    });
    setEditingId(null);
  };

  const handleOpenCreate = () => {
    resetForm();
    setDrawerMode("create");
    setShowDrawer(true);
  };

  const handleOpenEdit = (item: Gorevlendirme) => {
    setDrawerMode("edit");
    setEditingId(item.id);
    setFormData({
      personel_id: item.personel_id,
      egitim_yili_id: item.egitim_yili_id,
      gorev_sube_id: item.gorev_sube_id || "",
      rol_id: item.rol_id || "",
      brans_id: item.brans_id || "",
      gorev_baslangic: item.gorev_baslangic || "",
      gorev_bitis: item.gorev_bitis || "",
      aktif_mi: item.aktif_mi,
      notlar: item.notlar || "",
    });
    setShowDrawer(true);
  };

  const handleSave = async () => {
    if (!formData.personel_id) return setError("Personel seçimi zorunludur.");
    if (!formData.egitim_yili_id) return setError("Üst menüden eğitim yılı seçin.");
    if (!formData.gorev_sube_id) return setError("Görev şubesi seçimi zorunludur.");
    if (!formData.rol_id) return setError("Rol seçimi zorunludur.");

    setSaving(true);
    setError(null);
    try {
      const payload = {
        personel_id: formData.personel_id || null,
        egitim_yili_id: formData.egitim_yili_id || null,
        gorev_sube_id: formData.gorev_sube_id || null,
        rol_id: formData.rol_id || null,
        brans_id: formData.brans_id || null,
        gorev_baslangic: formData.gorev_baslangic || null,
        gorev_bitis: formData.gorev_bitis || null,
        aktif_mi: formData.aktif_mi,
        notlar: formData.notlar,
      };
      const result =
        drawerMode === "create"
          ? await apiPost("/personel/api/gorevlendirme/create/", payload)
          : await apiPut(`/personel/api/gorevlendirme/${editingId}/`, payload);

      if (result.success) {
        setShowDrawer(false);
        resetForm();
        flashSuccess(drawerMode === "create" ? "Görevlendirme oluşturuldu." : "Görevlendirme güncellendi.");
        await fetchGorevlendirmeler();
      } else {
        setError(result.error || "Kayıt başarısız.");
      }
    } catch {
      setError("Kayıt sırasında hata oluştu.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deletingItem) return;
    setSaving(true);
    setDeleteError(null);
    try {
      const result = await apiDelete(`/personel/api/gorevlendirme/${deletingItem.id}/`);
      if (result.success) {
        setDeletingItem(null);
        flashSuccess("Görevlendirme silindi.");
        await fetchGorevlendirmeler();
      } else {
        setDeleteError(result.error || "Silme başarısız.");
      }
    } catch {
      setDeleteError("Silme sırasında hata oluştu.");
    } finally {
      setSaving(false);
    }
  };

  const personGroups = useMemo(() => {
    const q = searchTerm.trim().toLocaleLowerCase("tr-TR");
    const filtered = !q
      ? gorevlendirmeler
      : gorevlendirmeler.filter(
          (item) =>
            item.personel_ad?.toLocaleLowerCase("tr-TR").includes(q) ||
            item.brans_ad?.toLocaleLowerCase("tr-TR").includes(q) ||
            item.rol_ad?.toLocaleLowerCase("tr-TR").includes(q) ||
            item.gorev_sube_ad?.toLocaleLowerCase("tr-TR").includes(q),
        );

    const map = new Map<number, Gorevlendirme[]>();
    for (const item of filtered) {
      const arr = map.get(item.personel_id) ?? [];
      arr.push(item);
      map.set(item.personel_id, arr);
    }
    return Array.from(map.entries()).sort(([, a], [, b]) =>
      (a[0]?.personel_ad || "").localeCompare(b[0]?.personel_ad || "", "tr"),
    );
  }, [gorevlendirmeler, searchTerm]);

  const repeatedDuty = (item: Gorevlendirme, siblings: Gorevlendirme[]) =>
    siblings.some((other) => {
      if (other.id === item.id) return false;
      if (item.brans_id && other.brans_id === item.brans_id) return true;
      return (
        !item.brans_id &&
        !other.brans_id &&
        other.rol_id === item.rol_id &&
        other.gorev_sube_id === item.gorev_sube_id
      );
    });

  const personelCount = new Set(gorevlendirmeler.map((item) => item.personel_id)).size;
  const aktifCount = gorevlendirmeler.filter((g) => g.aktif_mi).length;

  const personelOptions = useMemo(
    () => (helperData?.personeller ?? []).map((p) => ({ value: p.id, label: p.ad })),
    [helperData?.personeller],
  );
  const subeOptions = useMemo(
    () =>
      (helperData?.subeler ?? []).map((s) => ({
        value: s.id,
        label: s.kod ? `${s.ad} (${s.kod})` : s.ad,
      })),
    [helperData?.subeler],
  );
  const rolOptions = useMemo(
    () =>
      (helperData?.roller ?? []).map((r) => ({
        value: r.id,
        label: `${r.ad}${r.is_system_role ? " · Sistem" : ""}`,
      })),
    [helperData?.roller],
  );
  const bransOptions = useMemo(
    () => [
      { value: "", label: "Branş yok (Opsiyonel)" },
      ...(helperData?.branslar ?? []).map((b) => ({
        value: b.id,
        label: b.kod ? `${b.ad} (${b.kod})` : b.ad,
      })),
    ],
    [helperData?.branslar],
  );

  const activeYearLabel = activeEgitimYili
    ? `${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}`
    : "";

  return (
    <div className="prs-page">
      <header className="prs-hero">
        <div className="prs-hero-left">
          <div className="prs-hero-icon" aria-hidden="true">
            <Briefcase size={24} />
          </div>
          <div>
            <h1 className="prs-hero-title">Görevlendirmeler</h1>
            <p className="prs-hero-sub">
              {activeYearLabel || "Eğitim yılı seçilmedi"}
              {activeSube?.ad ? ` · ${activeSube.ad}` : ""} — rol, şube ve branş atamaları
            </p>
          </div>
        </div>
        <div className="prs-hero-actions">
          <button
            type="button"
            className="prs-btn prs-btn-primary"
            onClick={handleOpenCreate}
            disabled={!selectedYilId}
          >
            <Plus size={17} />
            <span>Yeni Görevlendirme</span>
          </button>
        </div>
      </header>

      <section className="prs-kpi-row cols-3" aria-label="Görevlendirme özeti">
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-blue" aria-hidden="true">
            <Users size={19} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value">{personelCount}</span>
            <span className="prs-kpi-label">Personel</span>
          </div>
        </div>
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-purple" aria-hidden="true">
            <Briefcase size={19} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value">{gorevlendirmeler.length}</span>
            <span className="prs-kpi-label">Toplam Görev</span>
          </div>
        </div>
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-green" aria-hidden="true">
            <UserCheck size={19} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value">{aktifCount}</span>
            <span className="prs-kpi-label">Aktif Görev</span>
          </div>
        </div>
      </section>

      <div className="prs-toolbar">
        <div className="prs-search-wrap">
          <Search size={16} className="prs-search-icon" aria-hidden="true" />
          <input
            type="text"
            className="prs-search-input"
            aria-label="Görevlendirme ara"
            placeholder="İsim, rol, branş veya şube ara…"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          {searchTerm ? (
            <button
              type="button"
              className="prs-search-clear"
              aria-label="Aramayı temizle"
              onClick={() => setSearchTerm("")}
            >
              <X size={13} />
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="prs-alert is-error" role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
          <button
            type="button"
            className="prs-alert-close"
            onClick={() => setError(null)}
            aria-label="Kapat"
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {successMessage ? (
        <div className="prs-alert is-success" role="status">
          <CheckCircle2 size={16} />
          <span>{successMessage}</span>
          <button
            type="button"
            className="prs-alert-close"
            onClick={() => setSuccessMessage(null)}
            aria-label="Kapat"
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="prs-state-box">
          <Loader2 size={28} className="prs-spin" />
          <p>Görevlendirmeler yükleniyor…</p>
        </div>
      ) : !selectedYilId ? (
        <div className="prs-state-box">
          <div className="prs-state-icon" aria-hidden="true">
            <Calendar size={24} />
          </div>
          <h3>Eğitim Yılı Seçilmedi</h3>
          <p>Görevlendirmeleri görüntülemek için üst menüden bir eğitim yılı seçin.</p>
        </div>
      ) : personGroups.length === 0 ? (
        <div className="prs-state-box">
          <div className="prs-state-icon" aria-hidden="true">
            <Briefcase size={24} />
          </div>
          <h3>Görevlendirme Bulunamadı</h3>
          <p>İlk görevlendirmeyi ekleyerek başlayabilirsiniz.</p>
          <button type="button" className="prs-btn prs-btn-primary" onClick={handleOpenCreate}>
            <Plus size={16} />
            <span>Görevlendirme Ekle</span>
          </button>
        </div>
      ) : (
        <div className="prsg-group-list">
          {personGroups.map(([personelId, items]) => {
            const first = items[0];
            const branches = Array.from(new Set(items.map((item) => item.gorev_sube_ad).filter(Boolean)));
            const hasRepeat = items.some((item) => repeatedDuty(item, items));
            const photo = resolveMediaUrl(first.personel_fotograf);
            return (
              <article key={personelId} className="prsg-group-card">
                <Link href={`${personelHomeHref}/${personelId}`} className="prsg-person-link">
                  <span className={`prs-avatar tone-${avatarTone(first.personel_ad)}`}>
                    {photo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photo} alt={first.personel_ad} />
                    ) : (
                      personInitials(first.personel_ad)
                    )}
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <span className="prs-person-name" style={{ display: "block" }}>
                      {first.personel_ad}
                    </span>
                    <span className="prs-person-meta">
                      {branches.join(" · ") || "Şube yok"} · {items.length} görev
                    </span>
                  </span>
                </Link>

                <div className="prsg-duties">
                  {items.map((item) => {
                    const start = formatDate(item.gorev_baslangic);
                    const end = formatDate(item.gorev_bitis);
                    const dates = start && end ? `${start} – ${end}` : start || end || "Tarih yok";
                    const dup = repeatedDuty(item, items);
                    return (
                      <div
                        key={item.id}
                        className={`prsg-duty-row tone-${roleTone(item.rol_ad)}${
                          dup ? " is-duplicate" : ""
                        }${!item.aktif_mi ? " is-passive" : ""}`}
                      >
                        <div className="prsg-duty-copy">
                          <div className="prsg-duty-title">
                            <span>{item.rol_ad || "Görev"}</span>
                            {item.brans_ad ? (
                              <span className="prs-badge is-info">{item.brans_ad}</span>
                            ) : null}
                            {!item.aktif_mi ? (
                              <span className="prs-badge is-passive">Pasif</span>
                            ) : null}
                            {dup ? (
                              <span className="prs-badge is-warn">Tekrar</span>
                            ) : null}
                          </div>
                          <div className="prsg-duty-sub">
                            <span>{item.gorev_sube_ad || "Şube yok"}</span>
                            <span>·</span>
                            <span>{dates}</span>
                          </div>
                        </div>
                        <div className="prs-row-actions">
                          <button
                            type="button"
                            className="prs-action-btn"
                            title="Düzenle"
                            aria-label={`${item.personel_ad} görevini düzenle`}
                            onClick={() => handleOpenEdit(item)}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            className="prs-action-btn is-danger"
                            title="Sil"
                            aria-label={`${item.personel_ad} görevini sil`}
                            onClick={() => {
                              setDeleteError(null);
                              setDeletingItem(item);
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {hasRepeat ? (
                    <span className="prs-hint" style={{ color: "var(--prs-warn)" }}>
                      Aynı branş veya rol birden fazla kez kayıtlı; fazla olanı silebilirsiniz.
                    </span>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Drawer */}
      {showDrawer ? (
        <>
          <div className="prs-drawer-backdrop" onClick={() => !saving && setShowDrawer(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={drawerMode === "create" ? "Yeni görevlendirme" : "Görevlendirme düzenle"}
            className="prs-drawer"
          >
            <div className="prs-drawer-head">
              <div className="prs-drawer-title-wrap">
                <div className="prs-drawer-icon" aria-hidden="true">
                  <Briefcase size={20} />
                </div>
                <div>
                  <h2>{drawerMode === "create" ? "Yeni Görevlendirme" : "Görevlendirme Düzenle"}</h2>
                  <p>{activeYearLabel || "Eğitim yılı seçili"}</p>
                </div>
              </div>
              <button
                type="button"
                className="prs-action-btn"
                onClick={() => !saving && setShowDrawer(false)}
                aria-label="Kapat"
              >
                <X size={16} />
              </button>
            </div>

            <div className="prs-drawer-body">
              <div className="prs-form-grid">
                <div className="prs-field is-full">
                  <label className="prs-label">
                    Personel<span className="prs-required">*</span>
                  </label>
                  <PortalSelect
                    value={formData.personel_id}
                    options={personelOptions}
                    onChange={(val) =>
                      setFormData({ ...formData, personel_id: val ? Number(val) : "" })
                    }
                    placeholder="Personel seçin"
                    ariaLabel="Personel"
                    fullWidth
                    searchable
                  />
                </div>

                <div className="prs-field is-full">
                  <label className="prs-label">
                    Görev Şubesi<span className="prs-required">*</span>
                  </label>
                  <PortalSelect
                    value={formData.gorev_sube_id}
                    options={subeOptions}
                    onChange={(val) =>
                      setFormData({ ...formData, gorev_sube_id: val ? Number(val) : "" })
                    }
                    placeholder="Şube seçin"
                    ariaLabel="Görev şubesi"
                    fullWidth
                  />
                </div>

                <div className="prs-field is-full">
                  <label className="prs-label">
                    Rol<span className="prs-required">*</span>
                  </label>
                  <PortalSelect
                    value={formData.rol_id}
                    options={rolOptions}
                    onChange={(val) =>
                      setFormData({ ...formData, rol_id: val ? Number(val) : "" })
                    }
                    placeholder="Rol seçin"
                    ariaLabel="Rol"
                    fullWidth
                    searchable
                  />
                  <span className="prs-hint">Sistem rolleri salt okunurdur.</span>
                </div>

                <div className="prs-field is-full">
                  <label className="prs-label">Branş</label>
                  <PortalSelect
                    value={formData.brans_id}
                    options={bransOptions}
                    onChange={(val) =>
                      setFormData({ ...formData, brans_id: val ? Number(val) : "" })
                    }
                    placeholder="Branş seçin (Opsiyonel)"
                    ariaLabel="Branş"
                    fullWidth
                    searchable
                  />
                </div>

                <div className="prs-field">
                  <label className="prs-label">Başlangıç Tarihi</label>
                  <AppDatePicker
                    className="prs-input"
                    style={{ height: 40 }}
                    value={formData.gorev_baslangic}
                    onChange={(iso) => setFormData({ ...formData, gorev_baslangic: iso })}
                  />
                </div>
                <div className="prs-field">
                  <label className="prs-label">Bitiş Tarihi</label>
                  <AppDatePicker
                    className="prs-input"
                    style={{ height: 40 }}
                    value={formData.gorev_bitis}
                    onChange={(iso) => setFormData({ ...formData, gorev_bitis: iso })}
                  />
                </div>

                <div className="prs-field is-full">
                  <label className="prs-label">Notlar</label>
                  <textarea
                    className="prs-textarea"
                    placeholder="Görevlendirme hakkında notlar…"
                    value={formData.notlar}
                    onChange={(e) => setFormData({ ...formData, notlar: e.target.value })}
                    rows={3}
                  />
                </div>

                <div className="prs-field is-full">
                  <label className="prs-form-switch">
                    <div>
                      <span className="prs-switch-title">Aktif Görevlendirme</span>
                      <span className="prs-switch-desc">
                        Bu görevlendirme geçerli olarak işaretlensin
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={formData.aktif_mi}
                      onChange={(e) => setFormData({ ...formData, aktif_mi: e.target.checked })}
                    />
                    <span className="prs-toggle-track" aria-hidden="true" />
                  </label>
                </div>
              </div>
            </div>

            <div className="prs-drawer-foot">
              <button
                type="button"
                className="prs-btn prs-btn-ghost"
                onClick={() => !saving && setShowDrawer(false)}
                disabled={saving}
              >
                İptal
              </button>
              <button
                type="button"
                className="prs-btn prs-btn-primary"
                onClick={handleSave}
                disabled={saving}
              >
                {saving ? <Loader2 size={15} className="prs-spin" /> : null}
                <span>{saving ? "Kaydediliyor…" : "Kaydet"}</span>
              </button>
            </div>
          </div>
        </>
      ) : null}

      <PersonelConfirmModal
        open={Boolean(deletingItem)}
        title="Görevlendirmeyi Sil"
        description={
          deletingItem
            ? `"${deletingItem.personel_ad}" personelinin "${deletingItem.rol_ad || "Görev"}" görevlendirmesi silinecektir. Devam etmek istiyor musunuz?`
            : ""
        }
        confirmLabel="Sil"
        cancelLabel="Vazgeç"
        variant="danger"
        loading={saving}
        error={deleteError}
        onConfirm={handleDelete}
        onCancel={() => {
          if (!saving) {
            setDeletingItem(null);
            setDeleteError(null);
          }
        }}
      />
    </div>
  );
}
