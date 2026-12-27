"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Ban,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  LayoutGrid,
  List,
  Loader2,
  Mail,
  Pencil,
  Phone,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { usePersonelPath } from "@/components/personel/PersonelPathProvider";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { useKurum } from "@/lib/contexts/KurumContext";
import { resolveMediaUrl } from "@/lib/resolve-media-url";
import KisiBulunduModal from "@/components/kimlik/KisiBulunduModal";
import PersonelConfirmModal from "@/components/personel/PersonelConfirmModal";
import { pickPersonelRol } from "@/lib/kimlik-api";
import { useKimlikLookup } from "@/hooks/useKimlikLookup";
import {
  kimlikFieldClass,
  resolveConflictResetField,
  tcReadonlyClass,
} from "@/lib/kimlik-form-utils";
import AppDatePicker from "@/components/ui/AppDatePicker";
import {
  downloadPersonelExportCsv,
  downloadPersonelExportXlsx,
  downloadPersonelIbanExportCsv,
  downloadPersonelIbanExportXlsx,
} from "@/lib/personel-api";
import { downloadBlob } from "@/lib/download-file";
import { formatPhone } from "@/lib/phone-format";
import { formatAddressInputTr, formatNameInputTr } from "@/lib/text-format";
import "./personel-aura.css";

type PersonelData = {
  id: number;
  kisi_id?: number | null;
  tc_kimlik_no: string;
  ad: string;
  soyad: string;
  tam_ad: string;
  dogum_tarihi: string;
  dogum_tarihi_iso?: string;
  cinsiyet: string;
  cinsiyet_display: string;
  telefon: string;
  cep_telefon: string;
  email: string;
  adres: string;
  il: string;
  ilce: string;
  acil_durum_kisi: string;
  acil_durum_telefon: string;
  iban?: string;
  iban_ad?: string;
  iban_soyad?: string;
  aktif_mi: boolean;
  aktif_display: string;
  has_user_account: boolean;
  user_email: string;
  kurum_id: number;
  kurum_ad: string;
  sube_id: number;
  sube_ad: string;
  notlar: string;
  fotograf: string;
  created_at: string;
};

type FormStep = "personal" | "contact" | "emergency" | "settings";

type NameForm = { ad: string; soyad: string; iban_ad: string; iban_soyad: string };

const formatIbanInput = (value: string): string => {
  const compact = value.replace(/\s+/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 26);
  return compact.replace(/(.{4})/g, "$1 ").trim();
};

const getInitials = (ad: string, soyad: string) =>
  `${ad.charAt(0)}${soyad.charAt(0)}`.toLocaleUpperCase("tr-TR") || "?";

const getAvatarTone = (name: string) => {
  const tones = ["a", "b", "c", "d", "e", "f"] as const;
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash + name.charCodeAt(i)) % tones.length;
  return tones[hash];
};

function withIbanNameDefault<T extends NameForm>(prev: T, patch: Partial<T>): T {
  const next = { ...prev, ...patch };
  if (patch.ad !== undefined && patch.iban_ad === undefined && (prev.iban_ad === "" || prev.iban_ad === prev.ad)) {
    next.iban_ad = next.ad;
  }
  if (patch.soyad !== undefined && patch.iban_soyad === undefined && (prev.iban_soyad === "" || prev.iban_soyad === prev.soyad)) {
    next.iban_soyad = next.soyad;
  }
  return next;
}

const KIMLIK_REUSE_MSG =
  "Bu kişi kurumda zaten personel olarak kayıtlı. Devam etmek için «Mevcut Personeli Kullan» seçeneğini kullanın.";

const PERSONEL_FORM_STEPS: { key: FormStep; label: string }[] = [
  { key: "personal", label: "Kişisel" },
  { key: "contact", label: "İletişim" },
  { key: "emergency", label: "Acil Durum" },
  { key: "settings", label: "Ayarlar" },
];

const EMPTY_FORM = {
  tc_kimlik_no: "",
  ad: "",
  soyad: "",
  dogum_tarihi: "",
  cinsiyet: "",
  telefon: "",
  cep_telefon: "",
  email: "",
  adres: "",
  il: "",
  ilce: "",
  acil_durum_kisi: "",
  acil_durum_telefon: "",
  iban: "",
  iban_ad: "",
  iban_soyad: "",
  notlar: "",
  aktif_mi: true,
  create_user_account: false,
};

export default function PersonelListesiPage() {
  const { href } = usePersonelPath();
  const { user } = useAuth();
  const canWrite = Boolean(
    user?.is_superuser ||
      user?.permissions?.some((p) => ["sistem.admin", "personel.write", "personel.manage"].includes(p)),
  );
  const router = useRouter();
  const { activeKurum, activeSube, activeEgitimYili, initialized } = useKurum();

  const [mounted, setMounted] = useState(false);
  const [personeller, setPersoneller] = useState<PersonelData[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [viewMode, setViewMode] = useState<"table" | "grid">("grid");
  const [stats, setStats] = useState({ toplam: 0, aktif: 0, pasif: 0 });
  const [listError, setListError] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  // Drawer states
  const [showDrawer, setShowDrawer] = useState(false);
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);
  const [editingPersonel, setEditingPersonel] = useState<PersonelData | null>(null);
  const [activeStep, setActiveStep] = useState<FormStep>("personal");
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [newCredentials, setNewCredentials] = useState<{ username: string; temp_password: string } | null>(null);
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  const [formLoading, setFormLoading] = useState(false);

  // Photo states
  const [selectedPhoto, setSelectedPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Quick view & delete confirm
  const [quickViewPersonel, setQuickViewPersonel] = useState<PersonelData | null>(null);
  const [deletingPersonel, setDeletingPersonel] = useState<PersonelData | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  // Kimlik lookup
  const [kimlikLink, setKimlikLink] = useState<{ kisi_id?: number; use_existing_personel_id?: number }>({});
  const [existingPersonelHasAccount, setExistingPersonelHasAccount] = useState(false);
  const [tcLocked, setTcLocked] = useState(false);
  const kimlikDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const drawerRef = useRef<HTMLDivElement>(null);
  const initialFormRef = useRef("");
  const formRef = useRef(formData);
  formRef.current = formData;
  const listRequestRef = useRef(0);

  const kimlik = useKimlikLookup({
    context: "personel",
    enabled: true,
    excludeKisiId: editingPersonel?.kisi_id || kimlikLink.kisi_id,
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  const requestCloseDrawer = useCallback(() => {
    if (formLoading || uploadingPhoto) return;
    if (JSON.stringify(formRef.current) !== initialFormRef.current) {
      setShowUnsavedModal(true);
      return;
    }
    setShowDrawer(false);
  }, [formLoading, uploadingPhoto]);

  const closeDrawerRef = useRef(requestCloseDrawer);
  closeDrawerRef.current = requestCloseDrawer;

  useEffect(() => {
    if (!showDrawer) return;
    initialFormRef.current = JSON.stringify(formRef.current);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const previous = document.activeElement as HTMLElement | null;
    const root = drawerRef.current;
    const focusable = () =>
      Array.from(
        root?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
        ) ?? [],
      ).filter((el) => el.getClientRects().length > 0);
    focusable()[0]?.focus();

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !showUnsavedModal) {
        event.stopPropagation();
        closeDrawerRef.current();
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    root?.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      root?.removeEventListener("keydown", handleKey);
      previous?.focus();
    };
  }, [showDrawer, showUnsavedModal]);

  useEffect(() => {
    if (!quickViewPersonel) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setQuickViewPersonel(null);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [quickViewPersonel]);

  useEffect(() => {
    if (!exportOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [exportOpen]);

  useEffect(() => () => {
    if (photoPreview && photoPreview.startsWith("blob:")) URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  useEffect(() => () => {
    if (kimlikDebounceRef.current) clearTimeout(kimlikDebounceRef.current);
  }, []);

  const pendingKimlikReuse = useMemo(
    () =>
      !editingPersonel &&
      Boolean(
        kimlik.result?.found &&
          pickPersonelRol(kimlik.result.roller) &&
          !kimlikLink.use_existing_personel_id,
      ),
    [editingPersonel, kimlik.result, kimlikLink.use_existing_personel_id],
  );

  const guardKimlikReuse = useCallback((): boolean => {
    if (!pendingKimlikReuse) return false;
    setFormError(KIMLIK_REUSE_MSG);
    kimlik.setShowModal(true);
    return true;
  }, [pendingKimlikReuse, kimlik]);

  const trySetActiveStep = useCallback(
    (step: FormStep) => {
      if (step !== "personal" && guardKimlikReuse()) return;
      setActiveStep(step);
    },
    [guardKimlikReuse],
  );

  const tryAdvanceStep = useCallback(() => {
    if (guardKimlikReuse()) return;
    const idx = PERSONEL_FORM_STEPS.findIndex((s) => s.key === activeStep);
    if (idx < PERSONEL_FORM_STEPS.length - 1) {
      setActiveStep(PERSONEL_FORM_STEPS[idx + 1].key);
    }
  }, [activeStep, guardKimlikReuse]);

  const fetchPersoneller = useCallback(async () => {
    const seq = ++listRequestRef.current;
    if (!initialized || !activeKurum?.id || !activeSube?.id) {
      setPersoneller([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setListError("");
      const result = await apiGet<{
        personeller?: PersonelData[];
        toplam_personel?: number;
        aktif_personel?: number;
      }>(`/personel/api/list/?show_inactive=${showInactive}`);

      if (seq !== listRequestRef.current) return;
      if (result.success) {
        const rows = (result.personeller ?? result.data?.personeller ?? []) as PersonelData[];
        const toplam = (result.toplam_personel ?? result.data?.toplam_personel ?? rows.length) as number;
        const aktif = (result.aktif_personel ?? result.data?.aktif_personel ?? 0) as number;
        setPersoneller(rows);
        setStats({ toplam, aktif, pasif: Math.max(0, toplam - aktif) });
      } else {
        setPersoneller([]);
        setListError(result.error || "Personel listesi alınamadı.");
      }
    } catch {
      if (seq === listRequestRef.current) {
        setPersoneller([]);
        setListError("Personel listesi alınamadı.");
      }
    } finally {
      if (seq === listRequestRef.current) setLoading(false);
    }
  }, [showInactive, initialized, activeKurum?.id, activeSube?.id, activeEgitimYili?.id]);

  useEffect(() => {
    void fetchPersoneller();
  }, [fetchPersoneller]);

  const filteredPersoneller = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase("tr-TR");
    if (!q) return personeller;
    return personeller.filter(
      (p) =>
        p.ad.toLocaleLowerCase("tr-TR").includes(q) ||
        p.soyad.toLocaleLowerCase("tr-TR").includes(q) ||
        p.tam_ad.toLocaleLowerCase("tr-TR").includes(q) ||
        (p.tc_kimlik_no && p.tc_kimlik_no.includes(q)) ||
        (p.email && p.email.toLocaleLowerCase("tr-TR").includes(q)) ||
        (p.cep_telefon && p.cep_telefon.includes(q)),
    );
  }, [searchQuery, personeller]);

  const accountCount = useMemo(
    () => personeller.filter((p) => p.has_user_account).length,
    [personeller],
  );

  async function handleExport(format: "csv" | "xlsx", kind: "liste" | "iban" = "liste") {
    setExportOpen(false);
    setExporting(true);
    try {
      const filters = {
        q: searchQuery.trim() || undefined,
        show_inactive: showInactive,
      };
      const blob =
        kind === "iban"
          ? format === "csv"
            ? await downloadPersonelIbanExportCsv(filters)
            : await downloadPersonelIbanExportXlsx(filters)
          : format === "csv"
            ? await downloadPersonelExportCsv(filters)
            : await downloadPersonelExportXlsx(filters);
      downloadBlob(
        blob,
        kind === "iban" ? `personel_iban_listesi.${format}` : `personel_listesi.${format}`,
      );
    } catch {
      setListError("Dışa aktarma başarısız.");
    } finally {
      setExporting(false);
    }
  }

  const openDrawer = (personel?: PersonelData) => {
    if (!canWrite) return;
    kimlik.resetKimlik();
    setKimlikLink({});
    setExistingPersonelHasAccount(false);
    setTcLocked(false);

    if (personel) {
      setEditingPersonel(personel);
      setFormData({
        tc_kimlik_no: personel.tc_kimlik_no || "",
        ad: personel.ad || "",
        soyad: personel.soyad || "",
        dogum_tarihi:
          personel.dogum_tarihi_iso ||
          (personel.dogum_tarihi?.includes(".")
            ? personel.dogum_tarihi.split(".").reverse().join("-")
            : personel.dogum_tarihi || ""),
        cinsiyet: personel.cinsiyet || "",
        telefon: personel.telefon || "",
        cep_telefon: personel.cep_telefon || "",
        email: personel.email || "",
        adres: personel.adres || "",
        il: personel.il || "",
        ilce: personel.ilce || "",
        acil_durum_kisi: personel.acil_durum_kisi || "",
        acil_durum_telefon: personel.acil_durum_telefon || "",
        iban: formatIbanInput(personel.iban || ""),
        iban_ad: personel.iban_ad || personel.ad || "",
        iban_soyad: personel.iban_soyad || personel.soyad || "",
        notlar: personel.notlar || "",
        aktif_mi: personel.aktif_mi,
        create_user_account: false,
      });
      setPhotoPreview(personel.fotograf ? resolveMediaUrl(personel.fotograf) || "" : "");
    } else {
      setEditingPersonel(null);
      setFormData(EMPTY_FORM);
      setPhotoPreview("");
    }
    setSelectedPhoto(null);
    setFormError("");
    setFormSuccess("");
    setActiveStep("personal");
    setShowDrawer(true);
    setQuickViewPersonel(null);
  };

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setFormError("Fotoğraf boyutu 5 MB'dan küçük olmalıdır.");
      return;
    }
    const allowedTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      setFormError("Yalnızca JPEG, PNG, GIF veya WebP formatları kabul edilir.");
      return;
    }
    setSelectedPhoto(file);
    setPhotoPreview((prev) => {
      if (prev && prev.startsWith("blob:")) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setFormError("");
  };

  const uploadPhoto = async (personelId: number) => {
    if (!selectedPhoto) return;
    setUploadingPhoto(true);
    const fd = new FormData();
    fd.append("fotograf", selectedPhoto);
    try {
      const response = await fetch(`/api/personel/api/${personelId}/upload-foto/`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      const data = await response.json();
      if (!data.success) {
        setFormError(data.error || "Fotoğraf yüklenemedi.");
      }
    } catch {
      setFormError("Fotoğraf yükleme sırasında hata oluştu.");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const deletePhoto = async () => {
    if (!editingPersonel) return;
    try {
      const result = await apiDelete(`/personel/api/${editingPersonel.id}/delete-foto/`);
      if (result.success) {
        setPhotoPreview("");
        setSelectedPhoto(null);
        void fetchPersoneller();
      }
    } catch {
      setFormError("Fotoğraf kaldırılamadı.");
    }
  };

  const applyKimlikToForm = () => {
    if (!kimlik.result) return;
    const ortak = kimlik.result.ortak_alanlar || {};
    const personelRol = pickPersonelRol(kimlik.result.roller);
    const filledFields = [
      "ad",
      "soyad",
      "tc_kimlik_no",
      "telefon",
      "cep_telefon",
      "email",
      "adres",
      "dogum_tarihi",
    ];
    setFormData((prev) =>
      withIbanNameDefault(prev, {
        ad: ortak.ad || personelRol?.ad || prev.ad,
        soyad: ortak.soyad || personelRol?.soyad || prev.soyad,
        tc_kimlik_no: ortak.tc_kimlik_no || prev.tc_kimlik_no,
        telefon: ortak.telefon || prev.telefon,
        cep_telefon: ortak.telefon || prev.cep_telefon,
        dogum_tarihi: ortak.dogum_tarihi || prev.dogum_tarihi,
        cinsiyet: ortak.cinsiyet || prev.cinsiyet,
        email: ortak.email || prev.email,
        adres: ortak.adres || prev.adres,
        il: ortak.il || prev.il,
        ilce: ortak.ilce || prev.ilce,
      }),
    );
    setKimlikLink({
      kisi_id: kimlik.result.kisi?.id,
      use_existing_personel_id: personelRol?.id,
    });
    setExistingPersonelHasAccount(Boolean(personelRol?.has_user_account));
    setTcLocked(true);
    kimlik.setPhoneError("");
    kimlik.markHighlighted(filledFields);
    kimlik.acceptLookup(ortak.telefon || formData.cep_telefon || formData.telefon);
    setFormError("");
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (kimlik.isBlocked) {
      setFormError(
        kimlik.result?.engellenen_mesaj || "Bu kayıt tamamlanamaz. Lütfen bilgileri kontrol edin.",
      );
      kimlik.setShowModal(true);
      return;
    }
    if (!editingPersonel && kimlik.result?.found && !kimlikLink.use_existing_personel_id) {
      if (pickPersonelRol(kimlik.result.roller)) {
        kimlik.setShowModal(true);
        setFormError(KIMLIK_REUSE_MSG);
        return;
      }
    }
    if (!editingPersonel && kimlikLink.use_existing_personel_id && !activeEgitimYili?.id) {
      setFormError("Personeli bu şubede listelemek için üst menüden eğitim yılı seçin.");
      return;
    }

    setFormLoading(true);
    setFormError("");
    setFormSuccess("");

    try {
      const payload: Record<string, unknown> = { ...formData };
      if (!editingPersonel && kimlikLink.use_existing_personel_id) {
        payload.use_existing_personel_id = kimlikLink.use_existing_personel_id;
        payload.create_gorevlendirme = true;
        payload.egitim_yili_id = activeEgitimYili?.id;
        payload.gorev_sube_id = activeSube?.id;
      }
      if (!editingPersonel && kimlikLink.kisi_id) {
        payload.kisi_id = kimlikLink.kisi_id;
      }

      const result = editingPersonel
        ? await apiPut(`/personel/api/${editingPersonel.id}/update/`, formData)
        : await apiPost(`/personel/api/create/`, payload);

      if (result.success) {
        if (result.user_account) {
          setNewCredentials(result.user_account as { username: string; temp_password: string });
        }
        const personelId = editingPersonel
          ? editingPersonel.id
          : (result.personel as { id?: number } | undefined)?.id ??
            (result.data as { personel?: { id?: number } } | undefined)?.personel?.id;
        if (selectedPhoto && personelId) {
          await uploadPhoto(personelId);
        }
        setFormSuccess(
          (result as { reused?: boolean; message?: string }).reused
            ? (result.message as string) || "Mevcut personel bu şubeye bağlandı."
            : editingPersonel
              ? "Personel güncellendi."
              : "Personel oluşturuldu.",
        );
        void fetchPersoneller();
        setTimeout(() => {
          setShowDrawer(false);
        }, 700);
      } else {
        const conflictCode = (result as { code?: string }).code;
        if (
          !editingPersonel &&
          (conflictCode === "duplicate_personel_tc" ||
            conflictCode === "duplicate_tc" ||
            conflictCode === "duplicate_telefon" ||
            conflictCode === "phone_tc_mismatch")
        ) {
          await kimlik.openConflictLookup(
            formData.tc_kimlik_no,
            formData.cep_telefon || formData.telefon,
          );
          setFormError(
            result.error ||
              "Bu kişi sistemde kayıtlı. Açılan pencereden «Mevcut Personeli Kullan» seçeneğini kullanın.",
          );
        } else {
          setFormError(result.error || "Bir hata oluştu.");
        }
      }
    } catch {
      setFormError("İşlem sırasında bir hata oluştu.");
    } finally {
      setFormLoading(false);
    }
  };

  const toggleActiveStatus = async (personel: PersonelData) => {
    setListError("");
    try {
      const result = await apiPost(`/personel/api/${personel.id}/toggle-active/`);
      if (result.success) {
        void fetchPersoneller();
      } else {
        setListError(result.error || "Durum değiştirilemedi.");
      }
    } catch {
      setListError("Durum değiştirilirken hata oluştu.");
    }
  };

  const handleDeactivatePersonel = async () => {
    if (!deletingPersonel) return;
    setDeleteLoading(true);
    setDeleteError("");
    try {
      const result = await apiDelete(`/personel/api/${deletingPersonel.id}/delete/`);
      if (result.success) {
        setDeletingPersonel(null);
        void fetchPersoneller();
      } else {
        setDeleteError(result.error || "Pasife alma işlemi başarısız oldu.");
      }
    } catch {
      setDeleteError("İşlem sırasında bir hata oluştu.");
    } finally {
      setDeleteLoading(false);
    }
  };

  if (!mounted) {
    return (
      <div className="prs-page">
        <div className="prs-state-box">
          <Loader2 size={28} className="prs-spin" />
          <p>Yükleniyor…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="prs-page">
      {/* Hero Banner */}
      <header className="prs-hero">
        <div className="prs-hero-left">
          <div className="prs-hero-icon" aria-hidden="true">
            <Users size={24} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 className="prs-hero-title">Personeller</h1>
            <p className="prs-hero-sub">
              {activeKurum?.ad || "Kurum"}
              {activeSube?.ad ? ` · ${activeSube.ad}` : ""} — personel kartları, hesap ve iletişim yönetimi
            </p>
          </div>
        </div>
        <div className="prs-hero-actions">
          <div className="prs-export-wrap" ref={exportMenuRef}>
            <button
              type="button"
              className="prs-btn prs-btn-ghost"
              disabled={exporting}
              onClick={() => setExportOpen((v) => !v)}
              aria-expanded={exportOpen}
              aria-haspopup="menu"
            >
              {exporting ? <Loader2 size={16} className="prs-spin" /> : <Download size={16} />}
              <span>{exporting ? "Hazırlanıyor…" : "Dışa Aktar"}</span>
            </button>
            {exportOpen ? (
              <div className="prs-dropdown-menu" role="menu">
                <button
                  type="button"
                  className="prs-dropdown-item"
                  role="menuitem"
                  onClick={() => handleExport("xlsx")}
                >
                  <FileSpreadsheet size={15} />
                  <span>Personel Listesi (.xlsx)</span>
                </button>
                <button
                  type="button"
                  className="prs-dropdown-item"
                  role="menuitem"
                  onClick={() => handleExport("csv")}
                >
                  <Download size={15} />
                  <span>Personel Listesi (.csv)</span>
                </button>
                <button
                  type="button"
                  className="prs-dropdown-item"
                  role="menuitem"
                  onClick={() => handleExport("xlsx", "iban")}
                >
                  <FileSpreadsheet size={15} />
                  <span>IBAN Listesi (.xlsx)</span>
                </button>
                <button
                  type="button"
                  className="prs-dropdown-item"
                  role="menuitem"
                  onClick={() => handleExport("csv", "iban")}
                >
                  <Download size={15} />
                  <span>IBAN Listesi (.csv)</span>
                </button>
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className="prs-btn prs-btn-primary"
            disabled={!canWrite}
            onClick={() => openDrawer()}
          >
            <Plus size={17} />
            <span>Yeni Personel</span>
          </button>
        </div>
      </header>

      {/* KPI Strip */}
      <section className="prs-kpi-row" aria-label="Personel özeti">
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-blue" aria-hidden="true">
            <Users size={19} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value">{stats.toplam}</span>
            <span className="prs-kpi-label">Toplam Personel</span>
          </div>
        </div>
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-green" aria-hidden="true">
            <UserCheck size={19} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value">{stats.aktif}</span>
            <span className="prs-kpi-label">Aktif</span>
          </div>
        </div>
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-amber" aria-hidden="true">
            <Ban size={19} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value">{stats.pasif}</span>
            <span className="prs-kpi-label">Pasif</span>
          </div>
        </div>
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-purple" aria-hidden="true">
            <ShieldCheck size={19} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value">{accountCount}</span>
            <span className="prs-kpi-label">Sistem Hesabı Açık</span>
          </div>
        </div>
      </section>

      {/* Toolbar */}
      <div className="prs-toolbar">
        <div className="prs-search-wrap">
          <Search size={16} className="prs-search-icon" aria-hidden="true" />
          <input
            type="text"
            className="prs-search-input"
            aria-label="Personel ara"
            placeholder="Ad, soyad, TC, telefon veya e-posta ara…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery ? (
            <button
              type="button"
              className="prs-search-clear"
              aria-label="Aramayı temizle"
              onClick={() => setSearchQuery("")}
            >
              <X size={13} />
            </button>
          ) : null}
        </div>

        <div className="prs-toolbar-right">
          <label className="prs-switch-pill">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
            />
            <span className="prs-toggle-track" aria-hidden="true" />
            <span>Pasif kayıtlar</span>
          </label>

          <div className="prs-segmented" role="group" aria-label="Görünüm seçimi">
            <button
              type="button"
              className={`prs-seg-btn ${viewMode === "grid" ? "is-active" : ""}`}
              onClick={() => setViewMode("grid")}
              aria-pressed={viewMode === "grid"}
            >
              <LayoutGrid size={14} />
              <span>Kart</span>
            </button>
            <button
              type="button"
              className={`prs-seg-btn ${viewMode === "table" ? "is-active" : ""}`}
              onClick={() => setViewMode("table")}
              aria-pressed={viewMode === "table"}
            >
              <List size={14} />
              <span>Liste</span>
            </button>
          </div>
        </div>
      </div>

      {listError ? (
        <div className="prs-alert is-error" role="alert">
          <AlertTriangle size={17} />
          <span>{listError}</span>
          <button
            type="button"
            className="prs-alert-close"
            onClick={() => setListError("")}
            aria-label="Hata mesajını kapat"
          >
            <X size={15} />
          </button>
        </div>
      ) : null}

      {/* Content */}
      {loading ? (
        <div className="prs-state-box">
          <Loader2 size={28} className="prs-spin" />
          <p>Personeller yükleniyor…</p>
        </div>
      ) : filteredPersoneller.length === 0 ? (
        <div className="prs-state-box">
          <div className="prs-state-icon" aria-hidden="true">
            <Users size={26} />
          </div>
          <h3>Personel Bulunamadı</h3>
          <p>
            {searchQuery
              ? "Arama kriterlerinize uyan personel kaydı bulunamadı."
              : "Bu şubede henüz kayıtlı personel yok."}
          </p>
          {searchQuery ? (
            <button
              type="button"
              className="prs-btn prs-btn-ghost"
              onClick={() => setSearchQuery("")}
            >
              Aramayı Temizle
            </button>
          ) : (
            <button
              type="button"
              className="prs-btn prs-btn-primary"
              disabled={!canWrite}
              onClick={() => openDrawer()}
            >
              <Plus size={16} />
              <span>İlk Personeli Ekle</span>
            </button>
          )}
        </div>
      ) : viewMode === "table" ? (
        <div className="prs-table-card">
          <div className="prs-table-scroll">
            <table className="prs-table">
              <thead>
                <tr>
                  <th>Personel</th>
                  <th>İletişim</th>
                  <th>Şube</th>
                  <th>Hesap</th>
                  <th>Durum</th>
                  <th style={{ textAlign: "right" }}>İşlemler</th>
                </tr>
              </thead>
              <tbody>
                {filteredPersoneller.map((personel) => {
                  const photoUrl = resolveMediaUrl(personel.fotograf);
                  return (
                    <tr
                      key={personel.id}
                      className={!personel.aktif_mi ? "is-inactive" : undefined}
                      onClick={() => router.push(href(String(personel.id)))}
                    >
                      <td>
                        <div className="prs-cell-person">
                          <div className={`prs-avatar is-sm tone-${getAvatarTone(personel.tam_ad)}`}>
                            {photoUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={photoUrl} alt={personel.tam_ad} />
                            ) : (
                              getInitials(personel.ad, personel.soyad)
                            )}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div className="prs-person-name">{personel.tam_ad}</div>
                            <div className="prs-person-meta">
                              {personel.tc_kimlik_no || "TC girilmemiş"}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          <span>{personel.cep_telefon ? formatPhone(personel.cep_telefon) : "—"}</span>
                          <span className="prs-person-meta">{personel.email || "—"}</span>
                        </div>
                      </td>
                      <td>{personel.sube_ad || "—"}</td>
                      <td>
                        {personel.has_user_account ? (
                          <span className="prs-badge is-info">
                            <ShieldCheck size={12} />
                            <span>Açık</span>
                          </span>
                        ) : (
                          <span className="prs-badge is-neutral">Yok</span>
                        )}
                      </td>
                      <td>
                        <span className={`prs-badge ${personel.aktif_mi ? "is-active" : "is-passive"}`}>
                          {personel.aktif_mi ? "Aktif" : "Pasif"}
                        </span>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="prs-row-actions">
                          <button
                            type="button"
                            className="prs-action-btn"
                            title="Hızlı Görüntüle"
                            aria-label={`${personel.tam_ad} hızlı görüntüle`}
                            onClick={() => setQuickViewPersonel(personel)}
                          >
                            <Eye size={15} />
                          </button>
                          <button
                            type="button"
                            className="prs-action-btn"
                            title="Düzenle"
                            aria-label={`${personel.tam_ad} düzenle`}
                            disabled={!canWrite}
                            onClick={() => openDrawer(personel)}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            type="button"
                            className="prs-action-btn"
                            title={personel.aktif_mi ? "Pasife Al" : "Aktife Al"}
                            aria-label={
                              personel.aktif_mi
                                ? `${personel.tam_ad} pasife al`
                                : `${personel.tam_ad} aktife al`
                            }
                            disabled={!canWrite}
                            onClick={() => toggleActiveStatus(personel)}
                          >
                            {personel.aktif_mi ? <Ban size={15} /> : <CheckCircle2 size={15} />}
                          </button>
                          <button
                            type="button"
                            className="prs-action-btn is-danger"
                            title="Pasife Al (Sil)"
                            aria-label={`${personel.tam_ad} pasife al`}
                            disabled={!canWrite}
                            onClick={() => {
                              setDeleteError("");
                              setDeletingPersonel(personel);
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="prs-card-grid">
          {filteredPersoneller.map((personel) => {
            const photoUrl = resolveMediaUrl(personel.fotograf);
            return (
              <article
                key={personel.id}
                className={`prs-person-card ${!personel.aktif_mi ? "is-inactive" : ""}`}
                onClick={() => router.push(href(String(personel.id)))}
              >
                <div className="prs-card-head">
                  <div className={`prs-avatar tone-${getAvatarTone(personel.tam_ad)}`}>
                    {photoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photoUrl} alt={personel.tam_ad} />
                    ) : (
                      getInitials(personel.ad, personel.soyad)
                    )}
                  </div>
                  <div className="prs-card-head-info">
                    <div className="prs-person-name">{personel.tam_ad}</div>
                    <div className="prs-person-meta">
                      {personel.tc_kimlik_no || "TC girilmemiş"}
                    </div>
                  </div>
                  <span className={`prs-badge ${personel.aktif_mi ? "is-active" : "is-passive"}`}>
                    {personel.aktif_mi ? "Aktif" : "Pasif"}
                  </span>
                </div>

                <div className="prs-card-body">
                  <div className="prs-card-detail">
                    <Phone size={14} aria-hidden="true" />
                    <span>{personel.cep_telefon ? formatPhone(personel.cep_telefon) : "—"}</span>
                  </div>
                  <div className="prs-card-detail">
                    <Mail size={14} aria-hidden="true" />
                    <span>{personel.email || "—"}</span>
                  </div>
                </div>

                <div className="prs-card-foot" onClick={(e) => e.stopPropagation()}>
                  <div className="prs-card-badges">
                    {personel.has_user_account ? (
                      <span className="prs-badge is-info" title="Sistem hesabı açık">
                        <ShieldCheck size={12} />
                        <span>Hesap</span>
                      </span>
                    ) : null}
                    {personel.sube_ad ? (
                      <span className="prs-badge is-neutral">{personel.sube_ad}</span>
                    ) : null}
                  </div>
                  <div className="prs-row-actions">
                    <button
                      type="button"
                      className="prs-action-btn"
                      title="Hızlı Görüntüle"
                      aria-label={`${personel.tam_ad} hızlı görüntüle`}
                      onClick={() => setQuickViewPersonel(personel)}
                    >
                      <Eye size={15} />
                    </button>
                    <button
                      type="button"
                      className="prs-action-btn"
                      title="Düzenle"
                      aria-label={`${personel.tam_ad} düzenle`}
                      disabled={!canWrite}
                      onClick={() => openDrawer(personel)}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="prs-action-btn"
                      title={personel.aktif_mi ? "Pasife Al" : "Aktife Al"}
                      aria-label={
                        personel.aktif_mi
                          ? `${personel.tam_ad} pasife al`
                          : `${personel.tam_ad} aktife al`
                      }
                      disabled={!canWrite}
                      onClick={() => toggleActiveStatus(personel)}
                    >
                      {personel.aktif_mi ? <Ban size={15} /> : <CheckCircle2 size={15} />}
                    </button>
                    <button
                      type="button"
                      className="prs-action-btn is-danger"
                      title="Pasife Al (Sil)"
                      aria-label={`${personel.tam_ad} pasife al`}
                      disabled={!canWrite}
                      onClick={() => {
                        setDeleteError("");
                        setDeletingPersonel(personel);
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Quick View Modal */}
      {quickViewPersonel ? (
        <div
          className="prs-qv-backdrop"
          role="presentation"
          onClick={() => setQuickViewPersonel(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${quickViewPersonel.tam_ad} özet bilgileri`}
            className="prs-qv-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="prs-qv-head">
              <div className={`prs-avatar tone-${getAvatarTone(quickViewPersonel.tam_ad)}`}>
                {quickViewPersonel.fotograf ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={resolveMediaUrl(quickViewPersonel.fotograf) || ""}
                    alt={quickViewPersonel.tam_ad}
                  />
                ) : (
                  getInitials(quickViewPersonel.ad, quickViewPersonel.soyad)
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="prs-person-name" style={{ fontSize: 16 }}>
                  {quickViewPersonel.tam_ad}
                </div>
                <span
                  className={`prs-badge ${quickViewPersonel.aktif_mi ? "is-active" : "is-passive"}`}
                  style={{ marginTop: 4 }}
                >
                  {quickViewPersonel.aktif_mi ? "Aktif" : "Pasif"}
                </span>
              </div>
              <button
                type="button"
                className="prs-action-btn"
                aria-label="Kapat"
                onClick={() => setQuickViewPersonel(null)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="prs-qv-body">
              <div className="prs-qv-item">
                <span className="prs-qv-label">TC Kimlik No</span>
                <span className="prs-qv-val">{quickViewPersonel.tc_kimlik_no || "—"}</span>
              </div>
              <div className="prs-qv-item">
                <span className="prs-qv-label">Doğum Tarihi</span>
                <span className="prs-qv-val">{quickViewPersonel.dogum_tarihi || "—"}</span>
              </div>
              <div className="prs-qv-item">
                <span className="prs-qv-label">Cep Telefonu</span>
                <span className="prs-qv-val">
                  {quickViewPersonel.cep_telefon ? formatPhone(quickViewPersonel.cep_telefon) : "—"}
                </span>
              </div>
              <div className="prs-qv-item">
                <span className="prs-qv-label">E-posta</span>
                <span className="prs-qv-val">{quickViewPersonel.email || "—"}</span>
              </div>
              <div className="prs-qv-item is-full">
                <span className="prs-qv-label">IBAN</span>
                <span className="prs-qv-val">
                  {formatIbanInput(quickViewPersonel.iban || "") || "Girilmedi"}
                </span>
              </div>
              {quickViewPersonel.adres ? (
                <div className="prs-qv-item is-full">
                  <span className="prs-qv-label">Adres</span>
                  <span className="prs-qv-val">
                    {quickViewPersonel.adres}
                    {quickViewPersonel.ilce ? `, ${quickViewPersonel.ilce}` : ""}
                    {quickViewPersonel.il ? ` / ${quickViewPersonel.il}` : ""}
                  </span>
                </div>
              ) : null}
            </div>
            <div className="prs-qv-foot">
              <button
                type="button"
                className="prs-btn prs-btn-primary prs-btn-sm"
                onClick={() => {
                  const id = quickViewPersonel.id;
                  setQuickViewPersonel(null);
                  router.push(href(String(id)));
                }}
              >
                <Eye size={14} />
                <span>Detay</span>
              </button>
              <button
                type="button"
                className="prs-btn prs-btn-ghost prs-btn-sm"
                disabled={!canWrite}
                onClick={() => openDrawer(quickViewPersonel)}
              >
                <Pencil size={14} />
                <span>Düzenle</span>
              </button>
              <button
                type="button"
                className="prs-btn prs-btn-danger prs-btn-sm"
                disabled={!canWrite}
                onClick={() => {
                  const p = quickViewPersonel;
                  setQuickViewPersonel(null);
                  setDeleteError("");
                  setDeletingPersonel(p);
                }}
              >
                <Trash2 size={14} />
                <span>Pasife Al</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* New Credentials Dialog */}
      {newCredentials ? (
        <div
          className="prs-confirm-backdrop"
          role="presentation"
          onClick={() => setNewCredentials(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Yeni giriş hesabı bilgileri"
            className="prs-confirm-card"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="prs-confirm-title">Yeni Giriş Hesabı Oluşturuldu</h3>
            <p className="prs-confirm-desc">
              Geçici şifre yalnızca burada gösterilir. Kullanıcı ilk girişte şifresini değiştirmek zorundadır.
            </p>
            <div className="prsd-cred-grid">
              <div className="prsd-cred-box">
                <code>{newCredentials.username}</code>
              </div>
              <div className="prsd-cred-box">
                <code>{newCredentials.temp_password}</code>
              </div>
            </div>
            <div className="prs-confirm-actions">
              <button
                type="button"
                className="prs-btn prs-btn-primary"
                onClick={() => setNewCredentials(null)}
              >
                Bilgileri Aldım
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Create / Edit Slide-over Drawer */}
      {showDrawer ? (
        <>
          <div className="prs-drawer-backdrop" onClick={requestCloseDrawer} />
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label={editingPersonel ? "Personel düzenle" : "Yeni personel"}
            className="prs-drawer"
          >
            <div className="prs-drawer-head">
              <div className="prs-drawer-title-wrap">
                <div className="prs-drawer-icon" aria-hidden="true">
                  {editingPersonel ? <Pencil size={20} /> : <UserPlus size={20} />}
                </div>
                <div style={{ minWidth: 0 }}>
                  <h2>{editingPersonel ? "Personel Düzenle" : "Yeni Personel"}</h2>
                  <p>{editingPersonel ? editingPersonel.tam_ad : "Personel bilgilerini girin"}</p>
                </div>
              </div>
              <button
                type="button"
                className="prs-action-btn"
                onClick={requestCloseDrawer}
                aria-label="Kapat"
              >
                <X size={16} />
              </button>
            </div>

            <div className="prs-drawer-steps" role="tablist" aria-label="Form adımları">
              {PERSONEL_FORM_STEPS.map((step, index) => (
                <button
                  key={step.key}
                  type="button"
                  role="tab"
                  aria-selected={activeStep === step.key}
                  className={`prs-step-btn ${activeStep === step.key ? "is-active" : ""}`}
                  disabled={pendingKimlikReuse && step.key !== "personal"}
                  onClick={() => trySetActiveStep(step.key)}
                >
                  <span className="prs-step-num">{index + 1}</span>
                  <span>{step.label}</span>
                </button>
              ))}
            </div>

            {pendingKimlikReuse ? (
              <div style={{ padding: "10px 22px 0" }}>
                <div className="prs-alert is-warning" role="alert">
                  <AlertTriangle size={16} />
                  <span>
                    <strong>Mevcut personel bulundu.</strong> Formu tamamlamak için «Mevcut Personeli
                    Kullan» seçeneğini onaylayın veya TC numarasını değiştirin.
                  </span>
                </div>
              </div>
            ) : null}

            <form className="prs-drawer-form" onSubmit={handleFormSubmit}>
              <div className="prs-drawer-body">
                {formError ? (
                  <div className="prs-alert is-error" role="alert">
                    <AlertTriangle size={16} />
                    <span>{formError}</span>
                  </div>
                ) : null}
                {formSuccess ? (
                  <div className="prs-alert is-success" role="status">
                    <CheckCircle2 size={16} />
                    <span>{formSuccess}</span>
                  </div>
                ) : null}

                {activeStep === "personal" ? (
                  <>
                    <div className="prs-photo-box">
                      <div
                        className="prs-photo-preview"
                        onClick={() => fileInputRef.current?.click()}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            fileInputRef.current?.click();
                          }
                        }}
                        aria-label="Profil fotoğrafı seç"
                      >
                        {photoPreview ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={photoPreview} alt="Profil önizleme" />
                        ) : (
                          <Camera size={24} />
                        )}
                      </div>
                      <input
                        type="file"
                        ref={fileInputRef}
                        accept="image/jpeg,image/png,image/gif,image/webp"
                        onChange={handlePhotoSelect}
                        style={{ display: "none" }}
                      />
                      <div className="prs-photo-actions">
                        <strong style={{ fontSize: 13 }}>Profil Fotoğrafı</strong>
                        <span className="prs-hint">JPEG, PNG, GIF veya WebP · En fazla 5 MB</span>
                        <div className="prs-photo-btns">
                          <button
                            type="button"
                            className="prs-btn prs-btn-ghost prs-btn-sm"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={uploadingPhoto}
                          >
                            <Camera size={14} />
                            <span>{photoPreview ? "Değiştir" : "Fotoğraf Seç"}</span>
                          </button>
                          {photoPreview ? (
                            <button
                              type="button"
                              className="prs-btn prs-btn-danger prs-btn-sm"
                              onClick={() => {
                                if (editingPersonel?.fotograf) {
                                  void deletePhoto();
                                } else {
                                  setSelectedPhoto(null);
                                  setPhotoPreview("");
                                }
                              }}
                            >
                              <Trash2 size={14} />
                              <span>Kaldır</span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="prs-form-grid">
                      <div className="prs-field">
                        <label className="prs-label">
                          Ad<span className="prs-required">*</span>
                        </label>
                        <input
                          type="text"
                          className={kimlikFieldClass("prs-input", "ad", kimlik.highlightedFields)}
                          value={formData.ad}
                          onChange={(e) =>
                            setFormData((prev) =>
                              withIbanNameDefault(prev, { ad: formatNameInputTr(e.target.value) }),
                            )
                          }
                          placeholder="Personelin adı"
                          required
                        />
                      </div>
                      <div className="prs-field">
                        <label className="prs-label">
                          Soyad<span className="prs-required">*</span>
                        </label>
                        <input
                          type="text"
                          className={kimlikFieldClass("prs-input", "soyad", kimlik.highlightedFields)}
                          value={formData.soyad}
                          onChange={(e) =>
                            setFormData((prev) =>
                              withIbanNameDefault(prev, {
                                soyad: formatNameInputTr(e.target.value),
                              }),
                            )
                          }
                          placeholder="Personelin soyadı"
                          required
                        />
                      </div>
                      <div className="prs-field">
                        <label className="prs-label">TC Kimlik No</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          className={`${kimlikFieldClass(
                            "prs-input",
                            "tc_kimlik_no",
                            kimlik.highlightedFields,
                          )}${tcReadonlyClass(tcLocked && !editingPersonel)}`}
                          value={formData.tc_kimlik_no}
                          readOnly={tcLocked && !editingPersonel}
                          onChange={(e) => {
                            if (tcLocked && !editingPersonel) return;
                            const cleaned = e.target.value.replace(/\D/g, "").slice(0, 11);
                            setFormData({ ...formData, tc_kimlik_no: cleaned });
                            setKimlikLink({});
                            setExistingPersonelHasAccount(false);
                            setTcLocked(false);
                            if (kimlikDebounceRef.current) clearTimeout(kimlikDebounceRef.current);
                            if (cleaned.length === 11 && !editingPersonel) {
                              kimlikDebounceRef.current = setTimeout(
                                () =>
                                  kimlik.checkTc(
                                    cleaned,
                                    formData.cep_telefon || formData.telefon,
                                  ),
                                350,
                              );
                            }
                          }}
                          onBlur={() => {
                            if (
                              formData.tc_kimlik_no.length === 11 &&
                              !editingPersonel &&
                              !tcLocked
                            ) {
                              void kimlik.runResolve({
                                tc: formData.tc_kimlik_no,
                                telefon: formData.cep_telefon || formData.telefon,
                              });
                            }
                          }}
                          placeholder="11 haneli TC Kimlik No"
                          maxLength={11}
                        />
                        {tcLocked && !editingPersonel ? (
                          <span className="prs-hint">
                            TC Kimlik No tekil kimlik olduğu için değiştirilemez.
                          </span>
                        ) : null}
                        {kimlik.lookupError ? (
                          <span className="prs-field-error">{kimlik.lookupError}</span>
                        ) : null}
                        {kimlik.checking ? (
                          <span className="prs-hint">Kimlik kontrol ediliyor…</span>
                        ) : null}
                      </div>
                      <div className="prs-field">
                        <label className="prs-label">Doğum Tarihi</label>
                        <AppDatePicker
                          className="prs-input"
                          style={{ height: 40 }}
                          value={formData.dogum_tarihi}
                          onChange={(iso) => setFormData({ ...formData, dogum_tarihi: iso })}
                          disableFuture
                        />
                      </div>
                      <div className="prs-field is-full">
                        <label className="prs-label">Cinsiyet</label>
                        <div className="prs-gender-group">
                          <button
                            type="button"
                            className={`prs-gender-btn ${formData.cinsiyet === "E" ? "is-selected" : ""}`}
                            onClick={() => setFormData({ ...formData, cinsiyet: "E" })}
                          >
                            Erkek
                          </button>
                          <button
                            type="button"
                            className={`prs-gender-btn ${formData.cinsiyet === "K" ? "is-selected" : ""}`}
                            onClick={() => setFormData({ ...formData, cinsiyet: "K" })}
                          >
                            Kadın
                          </button>
                        </div>
                      </div>
                    </div>
                  </>
                ) : null}

                {activeStep === "contact" ? (
                  <div className="prs-form-grid">
                    <div className="prs-field">
                      <label className="prs-label">Cep Telefonu</label>
                      <input
                        type="tel"
                        className={kimlikFieldClass(
                          "prs-input",
                          "cep_telefon",
                          kimlik.highlightedFields,
                        )}
                        value={formData.cep_telefon}
                        onChange={(e) => {
                          setFormData({ ...formData, cep_telefon: e.target.value });
                          kimlik.checkPhone(e.target.value);
                        }}
                        onBlur={() => kimlik.checkPhone(formData.cep_telefon)}
                        placeholder="05XX XXX XX XX"
                      />
                      {kimlik.phoneError ? (
                        <span className="prs-field-error">{kimlik.phoneError}</span>
                      ) : null}
                    </div>
                    <div className="prs-field">
                      <label className="prs-label">Sabit Telefon</label>
                      <input
                        type="tel"
                        className="prs-input"
                        value={formData.telefon}
                        onChange={(e) => setFormData({ ...formData, telefon: e.target.value })}
                        placeholder="0XXX XXX XX XX"
                      />
                    </div>
                    <div className="prs-field is-full">
                      <label className="prs-label">E-posta</label>
                      <input
                        type="email"
                        className={kimlikFieldClass("prs-input", "email", kimlik.highlightedFields)}
                        value={formData.email}
                        onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                        placeholder="ornek@kurum.com"
                      />
                    </div>
                    <div className="prs-field is-full">
                      <label className="prs-label">IBAN</label>
                      <input
                        type="text"
                        className="prs-input"
                        value={formData.iban}
                        onChange={(e) =>
                          setFormData({ ...formData, iban: formatIbanInput(e.target.value) })
                        }
                        placeholder="TR00 0000 0000 0000 0000 0000 00"
                        spellCheck={false}
                        autoComplete="off"
                      />
                    </div>
                    <div className="prs-field">
                      <label className="prs-label">Hesap Sahibi Adı</label>
                      <input
                        type="text"
                        className="prs-input"
                        value={formData.iban_ad}
                        onChange={(e) =>
                          setFormData({ ...formData, iban_ad: formatNameInputTr(e.target.value) })
                        }
                        placeholder="Personel adı"
                      />
                    </div>
                    <div className="prs-field">
                      <label className="prs-label">Hesap Sahibi Soyadı</label>
                      <input
                        type="text"
                        className="prs-input"
                        value={formData.iban_soyad}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            iban_soyad: formatNameInputTr(e.target.value),
                          })
                        }
                        placeholder="Personel soyadı"
                      />
                    </div>
                    <p className="prs-hint prs-field is-full">
                      Hesap sahibi personelle aynıysa IBAN listesinde ayrıca gösterilmez.
                    </p>
                    <div className="prs-field is-full">
                      <label className="prs-label">Adres</label>
                      <textarea
                        className={kimlikFieldClass(
                          "prs-textarea",
                          "adres",
                          kimlik.highlightedFields,
                        )}
                        value={formData.adres}
                        onChange={(e) =>
                          setFormData({ ...formData, adres: formatAddressInputTr(e.target.value) })
                        }
                        placeholder="Açık adres"
                        rows={3}
                      />
                    </div>
                    <div className="prs-field">
                      <label className="prs-label">İl</label>
                      <input
                        type="text"
                        className="prs-input"
                        value={formData.il}
                        onChange={(e) =>
                          setFormData({ ...formData, il: formatNameInputTr(e.target.value) })
                        }
                        placeholder="İl"
                      />
                    </div>
                    <div className="prs-field">
                      <label className="prs-label">İlçe</label>
                      <input
                        type="text"
                        className="prs-input"
                        value={formData.ilce}
                        onChange={(e) =>
                          setFormData({ ...formData, ilce: formatNameInputTr(e.target.value) })
                        }
                        placeholder="İlçe"
                      />
                    </div>
                  </div>
                ) : null}

                {activeStep === "emergency" ? (
                  <>
                    <div className="prs-alert is-warning">
                      <AlertTriangle size={17} />
                      <span>
                        Personele ulaşılamadığı durumlarda aranacak acil durum iletişim kişisi.
                      </span>
                    </div>
                    <div className="prs-form-grid">
                      <div className="prs-field">
                        <label className="prs-label">Kişi Adı Soyadı</label>
                        <input
                          type="text"
                          className="prs-input"
                          value={formData.acil_durum_kisi}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              acil_durum_kisi: formatNameInputTr(e.target.value),
                            })
                          }
                          placeholder="Yakınının adı soyadı"
                        />
                      </div>
                      <div className="prs-field">
                        <label className="prs-label">Telefon Numarası</label>
                        <input
                          type="tel"
                          className="prs-input"
                          value={formData.acil_durum_telefon}
                          onChange={(e) =>
                            setFormData({ ...formData, acil_durum_telefon: e.target.value })
                          }
                          placeholder="05XX XXX XX XX"
                        />
                      </div>
                    </div>
                  </>
                ) : null}

                {activeStep === "settings" ? (
                  <div className="prs-form-grid">
                    <div className="prs-field is-full">
                      <label className="prs-label">Notlar</label>
                      <textarea
                        className="prs-textarea"
                        value={formData.notlar}
                        onChange={(e) => setFormData({ ...formData, notlar: e.target.value })}
                        placeholder="Personel hakkında notlar…"
                        rows={4}
                      />
                    </div>
                    <div className="prs-field is-full">
                      <label className="prs-form-switch">
                        <div>
                          <span className="prs-switch-title">Aktif Personel</span>
                          <span className="prs-switch-desc">
                            Personel sistemde aktif olarak listelensin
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
                    {!editingPersonel &&
                    kimlikLink.use_existing_personel_id &&
                    existingPersonelHasAccount ? (
                      <div className="prs-field is-full">
                        <div className="prs-alert is-info">
                          <Settings size={16} />
                          <span>
                            Bu personelin kurum genelinde aktif bir giriş hesabı var. Yeni şube
                            görevlendirmesi mevcut kullanıcı adı ve şifreyi değiştirmez.
                          </span>
                        </div>
                      </div>
                    ) : null}
                    {!editingPersonel && formData.email && !kimlikLink.use_existing_personel_id ? (
                      <div className="prs-field is-full">
                        <label className="prs-form-switch">
                          <div>
                            <span className="prs-switch-title">Sistem Hesabı Oluştur</span>
                            <span className="prs-switch-desc">
                              Rastgele geçici şifre ile giriş hesabı otomatik oluşturulur
                            </span>
                          </div>
                          <input
                            type="checkbox"
                            checked={formData.create_user_account}
                            onChange={(e) =>
                              setFormData({ ...formData, create_user_account: e.target.checked })
                            }
                          />
                          <span className="prs-toggle-track" aria-hidden="true" />
                        </label>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="prs-drawer-foot">
                <button
                  type="button"
                  className="prs-btn prs-btn-ghost"
                  onClick={requestCloseDrawer}
                  disabled={formLoading}
                >
                  İptal
                </button>
                <div className="prs-drawer-foot-right">
                  {activeStep !== "personal" ? (
                    <button
                      type="button"
                      className="prs-btn prs-btn-ghost"
                      onClick={() => {
                        const idx = PERSONEL_FORM_STEPS.findIndex((s) => s.key === activeStep);
                        if (idx > 0) setActiveStep(PERSONEL_FORM_STEPS[idx - 1].key);
                      }}
                    >
                      <ChevronLeft size={15} />
                      <span>Geri</span>
                    </button>
                  ) : null}
                  {activeStep !== "settings" ? (
                    <button
                      type="button"
                      className="prs-btn prs-btn-primary"
                      disabled={pendingKimlikReuse}
                      onClick={tryAdvanceStep}
                    >
                      <span>İleri</span>
                      <ChevronRight size={15} />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      className="prs-btn prs-btn-primary"
                      disabled={formLoading}
                    >
                      {formLoading ? <Loader2 size={15} className="prs-spin" /> : null}
                      <span>
                        {formLoading
                          ? "Kaydediliyor…"
                          : editingPersonel
                            ? "Güncelle"
                            : "Kaydet"}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </>
      ) : null}

      {/* Kimlik Found Modal */}
      {kimlik.showModal && kimlik.result ? (
        <KisiBulunduModal
          open={kimlik.showModal}
          result={kimlik.result}
          context="personel"
          onClose={() => kimlik.setShowModal(false)}
          onChangeNumber={() => {
            const resetField = resolveConflictResetField(kimlik.result);
            setFormData((prev) =>
              resetField === "telefon"
                ? { ...prev, cep_telefon: "", telefon: "" }
                : { ...prev, tc_kimlik_no: "" },
            );
            setKimlikLink({});
            setExistingPersonelHasAccount(false);
            setTcLocked(false);
            kimlik.resetKimlik();
          }}
          onApply={() => applyKimlikToForm()}
        />
      ) : null}

      {/* Unsaved Changes Confirm Modal */}
      <PersonelConfirmModal
        open={showUnsavedModal}
        title="Kaydedilmemiş Değişiklikler"
        description="Formda kaydedilmemiş değişiklikler var. Kapatırsanız bu değişiklikler kaybolacaktır."
        confirmLabel="Değişiklikleri At"
        cancelLabel="Düzenlemeye Dön"
        variant="warning"
        onConfirm={() => {
          setShowUnsavedModal(false);
          setShowDrawer(false);
        }}
        onCancel={() => setShowUnsavedModal(false)}
      />

      {/* Deactivate (Soft-delete) Confirm Modal */}
      <PersonelConfirmModal
        open={Boolean(deletingPersonel)}
        title="Personeli Pasife Al"
        description={
          deletingPersonel
            ? `"${deletingPersonel.tam_ad}" adlı personel pasife alınacak ve sistem hesabı devre dışı bırakılacaktır. Geçmiş kayıtlar korunur ve daha sonra yeniden aktif edilebilir.`
            : ""
        }
        confirmLabel="Pasife Al"
        cancelLabel="Vazgeç"
        variant="danger"
        loading={deleteLoading}
        error={deleteError || null}
        onConfirm={handleDeactivatePersonel}
        onCancel={() => {
          if (!deleteLoading) {
            setDeletingPersonel(null);
            setDeleteError("");
          }
        }}
      />
    </div>
  );
}
