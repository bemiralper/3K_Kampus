"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useOgrenciPath } from "@/components/ogrenci/OgrenciPathProvider";
import { getOdemeTakipBasePath, odemeTakipHref } from "@/lib/muhasebe-routes";
import { useKurum } from "@/lib/contexts/KurumContext";
import { useUnsavedChangesGuard } from "@/lib/hooks/useUnsavedChangesGuard";
import UnsavedChangesModal from "@/components/UnsavedChangesModal";
import { 
  WizardData, 
  MetadataResponse, 
  DistrictOption, 
  PackageInfo, 
  EkHizmetInfo,
  DenemePaketiInfo,
  YayinPaketiInfo,
  StepType,
  RenewalState,
  TcCheckResponse,
  GunuBirlikSinav,
} from "./types";
import {
  calculateAge,
  formatPhone,
  isValidEmail,
  validateTcKimlik,
  hasWizardUserInput,
  clearResolvedWizardErrors,
  normalizeTrPhoneDigits,
} from "./utils";
import "../[id]/ogrenci-drawers-aura.css";
import "./yeni-kayit-aura.css";
import { apiFetch, getContextHeaders } from "@/lib/api";
import { downloadPdfBlob } from "@/lib/download-file";
import { ensureTelefonlar } from "@/components/ogrenci/VeliTelefonEditor";
import { isKimlikConflictCode } from "@/hooks/useKimlikLookup";
import type { KimlikResolveResponse } from "@/lib/kimlik-api";
import SinavStep from "./steps/SinavStep";
import UcretStep, { WalkMaliHesap, WalkOdemeYontemi } from "./steps/UcretStep";
import KimlikStep from "./steps/KimlikStep";
import KurumsalStep from "./steps/KurumsalStep";
import AdresStep from "./steps/AdresStep";
import VeliStep from "./steps/VeliStep";
import PaketStep from "./steps/PaketStep";
import LiveSummaryPanel from "./components/LiveSummaryPanel";

const STANDARD_STEPS: { id: StepType; label: string; icon: JSX.Element }[] = [
  {
    id: "ogrenci_adres",
    label: "Öğrenci & Adres",
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    ),
  },
  {
    id: "kurumsal",
    label: "Eğitim",
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
        <path d="M6 12v5c3 3 9 3 12 0v-5" />
      </svg>
    ),
  },
  {
    id: "veli",
    label: "Veli & Bildirim",
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    id: "paket",
    label: "Paket & Onay",
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
        <line x1="12" y1="22.08" x2="12" y2="12" />
      </svg>
    ),
  },
];

const WALK_BASE_STEPS: { id: StepType; label: string; icon: JSX.Element }[] = [
  STANDARD_STEPS[0],
  {
    id: "kurumsal",
    label: "Kurumsal",
    icon: STANDARD_STEPS[1].icon,
  },
  {
    id: "veli",
    label: "Veli",
    icon: STANDARD_STEPS[2].icon,
  },
];

const DRAFT_SESSION_KEY = "oyk_wizard_draft_v1";

const WALK_EXAM_STEPS: { id: StepType; label: string; icon: JSX.Element }[] = [
  {
    id: "sinav",
    label: "Sınav",
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
    ),
  },
  {
    id: "ucret",
    label: "Ücret",
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <line x1="12" y1="1" x2="12" y2="23" />
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </svg>
    ),
  },
];

function wizardSteps(mode: "standard" | "gunu_birlik", hasInitialExam = false) {
  if (mode !== "gunu_birlik") return STANDARD_STEPS;
  return hasInitialExam ? [...WALK_BASE_STEPS, ...WALK_EXAM_STEPS] : WALK_BASE_STEPS;
}

const initialData: WizardData = {
  student: {
    kayit_turu: undefined,
    tc_kimlik_no: "",
    ad: "",
    soyad: "",
    dogum_tarihi: "",
    cinsiyet: undefined,
    email: "",
    telefon: "",
    whatsapp_uygun: true,
  },
  enrollment: {
    ogrenci_no: "",
    egitim_yili: undefined,
    sinif_seviyesi: undefined,
    alan: undefined,
    sube: undefined,
    giris_tarihi: new Date().toISOString().split("T")[0],
    giris_turu: undefined,
    geldigi_okul: "",
    school_id: null,
    school_ad: "",
    referans: "",
  },
  address: {
    adres_turu: undefined,
    il: undefined,
    ilce: undefined,
    posta_kodu: "",
    acik_adres: "",
  },
  guardians: [],
  package: {
    paketler: [],
    ek_hizmet_ids: [],
    deneme_paketi_id: null,
    yayin_paketi_ids: [],
  },
  veliSecimi: null,
};

export default function OgrenciKayitClient({
  mode = "standard",
  initialExamId = "",
}: {
  mode?: "standard" | "gunu_birlik";
  initialExamId?: string;
}) {
  const isWalkIn = mode === "gunu_birlik";
  const hasInitialExam = Boolean(initialExamId.trim());
  const steps = wizardSteps(mode, hasInitialExam);
  const metadataUrl = isWalkIn
    ? "/api/ogrenci-kayit/metadata/?kapsam=gunu_birlik"
    : "/api/ogrenci-kayit/metadata/";
  const pathname = usePathname();
  const { href: ogrenciHref } = useOgrenciPath();
  const { activeSube, activeEgitimYili } = useKurum();
  const router = useRouter();

  const sozlesmeOlusturHref = (ogrenciId: number | string) => {
    const base = getOdemeTakipBasePath(pathname);
    return `${odemeTakipHref(base, "sozlesme-olustur")}?ogrenci_id=${ogrenciId}`;
  };
  const [currentStep, setCurrentStep] = useState(0);
  const [examId, setExamId] = useState(initialExamId);
  const [sessionId, setSessionId] = useState("");
  const [walkExams, setWalkExams] = useState<GunuBirlikSinav[]>([]);
  const [walkExamsLoading, setWalkExamsLoading] = useState(false);
  const [walkExamSeviye, setWalkExamSeviye] = useState<number | null>(null);
  const [belgeBusy, setBelgeBusy] = useState<null | "download" | "print" | "whatsapp">(null);
  const [belgeNote, setBelgeNote] = useState("");
  const [belgeOgrenci, setBelgeOgrenci] = useState(true);
  const [belgeVeli, setBelgeVeli] = useState(false);
  const [denemeUcreti, setDenemeUcreti] = useState("");
  const [ucretTouched, setUcretTouched] = useState(false);
  const [odemeYontemiId, setOdemeYontemiId] = useState("");
  const [maliHesapId, setMaliHesapId] = useState("");
  const [walkOdemeYontemleri, setWalkOdemeYontemleri] = useState<WalkOdemeYontemi[]>([]);
  const [walkMaliHesaplar, setWalkMaliHesaplar] = useState<WalkMaliHesap[]>([]);
  const [data, setData] = useState<WizardData>(initialData);
  const [metadata, setMetadata] = useState<MetadataResponse | null>(null);
  const [districts, setDistricts] = useState<DistrictOption[]>([]);
  const [packages, setPackages] = useState<PackageInfo[]>([]);
  const [ekHizmetler, setEkHizmetler] = useState<EkHizmetInfo[]>([]);
  const [denemePaketleri, setDenemePaketleri] = useState<DenemePaketiInfo[]>([]);
  const [yayinPaketleri, setYayinPaketleri] = useState<YayinPaketiInfo[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadingPackages, setLoadingPackages] = useState(false);
  const [packageLoadError, setPackageLoadError] = useState<string | null>(null);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [registeredStudent, setRegisteredStudent] = useState<any>(null);
  const [renewalState, setRenewalState] = useState<RenewalState>({
    isRenewal: false,
  });
  const [kimlikConflictNonce, setKimlikConflictNonce] = useState(0);
  const [savedDraft, setSavedDraft] = useState<{ data: WizardData; step: number } | null>(null);
  const isDirty = useMemo(() => hasWizardUserInput(data), [data]);

  // Mevcut sessionStorage taslağını yalnızca ilk açılışta (boşken) kontrol et
  useEffect(() => {
    if (isWalkIn) return;
    try {
      const raw = sessionStorage.getItem(DRAFT_SESSION_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { data?: WizardData; step?: number };
      if (parsed?.data && hasWizardUserInput(parsed.data)) {
        setSavedDraft({
          data: parsed.data,
          step: typeof parsed.step === "number" ? parsed.step : 0,
        });
      }
    } catch {
      // ignore invalid JSON
    }
  }, [isWalkIn]);

  // Anlamlı değişiklikte taslağı sessionStorage'a kaydet (DB'yi kirletmeden)
  useEffect(() => {
    if (isWalkIn || showSuccessModal) return;
    if (!isDirty) return;
    const t = window.setTimeout(() => {
      try {
        sessionStorage.setItem(
          DRAFT_SESSION_KEY,
          JSON.stringify({ data, step: currentStep, updatedAt: Date.now() }),
        );
      } catch {
        // quota / private mode
      }
    }, 350);
    return () => window.clearTimeout(t);
  }, [data, currentStep, isDirty, isWalkIn, showSuccessModal]);

  const clearSavedDraft = useCallback(() => {
    setSavedDraft(null);
    try {
      sessionStorage.removeItem(DRAFT_SESSION_KEY);
    } catch {
      // ignore
    }
  }, []);

  const { leaveDialogProps, markClean, requestNavigation } = useUnsavedChangesGuard({
    // Başarı modalı açıkken form verisi hâlâ dolu olsa bile koruma kapanır;
    // aksi halde «Sözleşme Oluştur» sert yönlendirmesi tarayıcıda takılı kalabiliyor.
    isDirty: isDirty && !showSuccessModal,
    enabled: !showSuccessModal,
    title: "Kayıt Tamamlanmadı",
    message: isWalkIn
      ? "Ayrılırsanız bu deneme kaydındaki bilgiler silinir; otomatik taslak saklanmaz."
      : "Ayrılırsanız girdiğiniz bilgiler ve geçici taslak silinir.",
  });

  const leaveMeta = useMemo(() => {
    const { student, enrollment, address, guardians, package: pkg, veliSecimi } = data;
    const parts: string[] = [];
    const studentName = `${student.ad} ${student.soyad}`.trim();
    if (studentName) parts.push(studentName);
    parts.push(`Adım ${currentStep + 1}/${steps.length}`);

    const sections: string[] = [];
    if (
      student.kayit_turu != null ||
      student.tc_kimlik_no.trim() ||
      student.ad.trim() ||
      student.soyad.trim() ||
      student.dogum_tarihi ||
      student.cinsiyet != null ||
      student.email.trim() ||
      student.telefon.trim()
    ) {
      sections.push("Kimlik");
    }
    if (
      enrollment.sinif_seviyesi != null ||
      enrollment.alan != null ||
      enrollment.ogrenci_no.trim() ||
      enrollment.school_id != null ||
      enrollment.referans.trim()
    ) {
      sections.push("Eğitim");
    }
    if (
      address.adres_turu != null ||
      address.posta_kodu.trim() ||
      address.acik_adres.trim() ||
      address.ilce_adi?.trim()
    ) {
      sections.push("Adres");
    }
    if (veliSecimi != null || guardians.length > 0) sections.push("Veli");
    if (isWalkIn && (examId || sessionId)) sections.push("Sınav");
    if (
      !isWalkIn &&
      (pkg.paketler.length > 0 ||
        pkg.ek_hizmet_ids.length > 0 ||
        pkg.deneme_paketi_id != null ||
        pkg.yayin_paketi_ids.length > 0)
    ) {
      sections.push("Paket");
    }
    if (isWalkIn && ucretTouched && denemeUcreti.trim()) sections.push("Ücret");

    if (sections.length > 0) parts.push(sections.join(", "));
    return parts.join(" · ");
  }, [data, currentStep, steps, isWalkIn, examId, sessionId, ucretTouched, denemeUcreti]);

  const handleConfirmLeave = useCallback(() => {
    clearSavedDraft();
    markClean();
    leaveDialogProps.onConfirm();
  }, [clearSavedDraft, leaveDialogProps.onConfirm, markClean]);

  const handleDataChange = useCallback((value: WizardData | ((prev: WizardData) => WizardData)) => {
    setData((prev) => {
      const next = typeof value === "function" ? value(prev) : value;
      setErrors((errs) => {
        if (!errs || Object.keys(errs).length === 0) return errs;
        return clearResolvedWizardErrors(errs, next);
      });
      return next;
    });
  }, []);

  // Metadata yükle
  useEffect(() => {
    const fetchMetadata = async () => {
      try {
        const result = await apiFetch<MetadataResponse>(metadataUrl);
        if (!result.success || !result.data) throw new Error(result.error || "Metadata yüklenemedi");
        const meta = result.data;
        setMetadata(meta);
        
        const activeYear = meta.egitim_yillari?.find((y) => y.aktif_mi);
        const contextYearId = activeEgitimYili?.id;
        const defaultEntryType = meta.lookups.entry_type?.find((e) => e.code === "yeni_kayit");
        const defaultCity = meta.cities?.find((c) => c.is_default) || meta.cities?.[0];

        let defaultDistrictId: number | undefined;
        if (defaultCity) {
          try {
            const districtResult = await apiFetch<{ districts?: DistrictOption[] } | DistrictOption[]>(
              `/api/ogrenci-kayit/districts/?city_id=${defaultCity.id}`
            );
            if (districtResult.success && districtResult.data) {
              const raw = districtResult.data;
              const list = Array.isArray(raw) ? raw : raw.districts || [];
              const normalized = list.map((item) => ({
                id: item.id,
                ad: item.ad || "",
              }));
              setDistricts(normalized);
              defaultDistrictId = normalized.find((d) => d.ad === "Yakutiye")?.id;
            }
          } catch (districtError) {
            console.error("Varsayılan ilçe yükleme hatası:", districtError);
          }
        }

        const walkInType = meta.lookups.registration_type?.find((item) => item.code === "gunu_birlik");
        setData((prev) => ({
          ...prev,
          student: isWalkIn
            ? { ...prev.student, kayit_turu: walkInType?.id || prev.student.kayit_turu }
            : prev.student,
          enrollment: {
            ...prev.enrollment,
            egitim_yili: contextYearId || activeYear?.id || meta.egitim_yillari?.[0]?.id,
            giris_turu: defaultEntryType?.id || meta.lookups.entry_type?.[0]?.id,
          },
          address: defaultCity
            ? {
                ...prev.address,
                il: defaultCity.id,
                ilce: defaultDistrictId,
                ilce_adi: "",
              }
            : prev.address,
        }));
      } catch (error) {
        console.error("Metadata yükleme hatası:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchMetadata();
  }, [metadataUrl, isWalkIn]);

  // Üst bardaki eğitim yılı = kayıt eğitim yılı (Eğitim Paketleri modülü ile aynı kapsam)
  useEffect(() => {
    if (!activeEgitimYili?.id) return;
    setData((prev) => {
      if (prev.enrollment.egitim_yili === activeEgitimYili.id) return prev;
      return {
        ...prev,
        enrollment: {
          ...prev.enrollment,
          egitim_yili: activeEgitimYili.id,
        },
      };
    });
  }, [activeEgitimYili?.id]);

  const sinavStepActive = isWalkIn && steps[currentStep]?.id === "sinav";

  useEffect(() => {
    if (!isWalkIn) return;
    const seviye = data.enrollment.sinif_seviyesi;
    if (!seviye) {
      setWalkExams([]);
      setWalkExamSeviye(null);
      return;
    }
    let cancel = false;
    setWalkExamsLoading(true);
    apiFetch<MetadataResponse>(`/api/ogrenci-kayit/metadata/?kapsam=gunu_birlik&sinif_seviyesi=${seviye}`)
      .then((result) => {
        if (cancel) return;
        if (!result.success || !result.data) {
          setWalkExams([]);
          setWalkExamSeviye(seviye);
          return;
        }
        setWalkExams(result.data.sinavlar || []);
        setWalkExamSeviye(seviye);
      })
      .catch(() => {
        if (!cancel) {
          setWalkExams([]);
          setWalkExamSeviye(seviye);
        }
      })
      .finally(() => {
        if (!cancel) setWalkExamsLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, [isWalkIn, data.enrollment.sinif_seviyesi, sinavStepActive]);

  useEffect(() => {
    if (!isWalkIn || walkExamSeviye == null) return;
    if (walkExamSeviye !== data.enrollment.sinif_seviyesi) return;
    if (walkExamsLoading) return;
    if (examId && walkExams.some((item) => String(item.id) === examId)) {
      const currentExam = walkExams.find((item) => String(item.id) === examId);
      if (currentExam?.sessions.length === 1 && !sessionId) {
        setSessionId(String(currentExam.sessions[0].id));
      }
      return;
    }
    if (!examId && initialExamId && walkExams.some((item) => String(item.id) === initialExamId)) {
      const exam = walkExams.find((item) => String(item.id) === initialExamId);
      setExamId(initialExamId);
      setSessionId(exam?.sessions.length === 1 ? String(exam.sessions[0].id) : "");
      return;
    }
    if (examId) {
      setExamId("");
      setSessionId("");
    }
  }, [isWalkIn, walkExamSeviye, walkExams, walkExamsLoading, examId, sessionId, initialExamId, data.enrollment.sinif_seviyesi]);

  useEffect(() => {
    if (!isWalkIn || !hasInitialExam) return;
    let cancel = false;
    apiFetch<{ odeme_yontemleri?: WalkOdemeYontemi[]; mali_hesaplar?: WalkMaliHesap[] }>(
      "/api/ogrenci-kayit/gunu-birlik/secenekler/"
    )
      .then((result) => {
        if (cancel || !result.success || !result.data) return;
        const yontemler = result.data.odeme_yontemleri || [];
        const hesaplar = result.data.mali_hesaplar || [];
        setWalkOdemeYontemleri(yontemler);
        setWalkMaliHesaplar(hesaplar);
        const firstYontem = yontemler[0];
        if (firstYontem) {
          setOdemeYontemiId((prev) => prev || String(firstYontem.id));
          setMaliHesapId((prev) =>
            prev || String(firstYontem.mali_hesap_id || hesaplar[0]?.id || "")
          );
        } else if (hesaplar[0]) {
          setMaliHesapId((prev) => prev || String(hesaplar[0].id));
        }
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [isWalkIn, hasInitialExam, activeSube?.id]);

  const ucretStepActive = isWalkIn && steps[currentStep]?.id === "ucret";
  useEffect(() => {
    if (!ucretStepActive || ucretTouched) return;
    const tc = data.student.tc_kimlik_no;
    if (!tc) return;
    let cancel = false;
    apiFetch<{ tutar: number | null }>(`/api/ogrenci-kayit/gunu-birlik/ucret/?tc=${encodeURIComponent(tc)}`)
      .then((result) => {
        if (cancel || !result.success || result.data?.tutar == null) return;
        setDenemeUcreti(String(result.data.tutar));
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [ucretStepActive, ucretTouched, data.student.tc_kimlik_no]);

  // Aktif şube (üst bar) = kayıt şubesi
  const prevSubeRef = useRef<number | undefined>();
  useEffect(() => {
    if (!activeSube?.id) return;
    const subeChanged = prevSubeRef.current !== undefined && prevSubeRef.current !== activeSube.id;
    prevSubeRef.current = activeSube.id;

    setData((prev) => ({
      ...prev,
      enrollment: {
        ...prev.enrollment,
        sube: activeSube.id,
        ...(subeChanged ? { sinif: undefined } : {}),
      },
      ...(subeChanged
        ? { package: { paketler: [], ek_hizmet_ids: [], deneme_paketi_id: null, yayin_paketi_ids: [] } }
        : {}),
    }));

    if (subeChanged) {
      apiFetch<MetadataResponse>(metadataUrl).then((result) => {
        if (result.success && result.data) setMetadata(result.data);
      });
    }
  }, [activeSube?.id, metadataUrl]);

  // Paketleri yükle (standard modda canlı özet ve hızlı seçim için şube+yıl hazır olunca önceden de yükle)
  useEffect(() => {
    if (isWalkIn || !activeSube?.id || !activeEgitimYili?.id) return;
    if (steps[currentStep]?.id !== "paket" && packages.length > 0) return;

    const fetchPackages = async () => {
      if (!activeSube?.id) {
        setPackageLoadError("Paket listesi için üst menüden şube seçin.");
        setPackages([]);
        setEkHizmetler([]);
        setDenemePaketleri([]);
        setYayinPaketleri([]);
        return;
      }

      setLoadingPackages(true);
      setPackageLoadError(null);
      try {
        const params = new URLSearchParams();
        if (data.enrollment.sinif_seviyesi) {
          params.append("sinif_seviyesi", data.enrollment.sinif_seviyesi.toString());
        }
        if (data.enrollment.alan) {
          params.append("alan", data.enrollment.alan.toString());
        }
        const result = await apiFetch<{
          packages?: PackageInfo[];
          ek_hizmetler?: EkHizmetInfo[];
          deneme_paketleri?: DenemePaketiInfo[];
          yayin_paketleri?: YayinPaketiInfo[];
          warnings?: string[];
        }>(`/api/ogrenci-kayit/packages/?${params}`);
        if (!result.success) {
          throw new Error(result.error || "Paketler yüklenemedi");
        }
        const payload = (result.data || result) as {
          packages?: PackageInfo[];
          ek_hizmetler?: EkHizmetInfo[];
          deneme_paketleri?: DenemePaketiInfo[];
          yayin_paketleri?: YayinPaketiInfo[];
          warnings?: string[];
        };
        const uniquePackages = Array.from(
          new Map((payload.packages || []).map((p) => [p.id, p])).values()
        );
        const uniqueEkHizmetler = Array.from(
          new Map((payload.ek_hizmetler || []).map((h) => [h.id, h])).values()
        );
        const uniqueDenemeler = Array.from(
          new Map((payload.deneme_paketleri || []).map((d) => [d.id, d])).values()
        );
        const uniqueYayinlar = Array.from(
          new Map((payload.yayin_paketleri || []).map((y) => [y.id, y])).values()
        );
        setPackages(uniquePackages);
        setEkHizmetler(uniqueEkHizmetler);
        setDenemePaketleri(uniqueDenemeler);
        setYayinPaketleri(uniqueYayinlar);

        const warningText = (payload.warnings || []).filter(Boolean).join(" ");
        const hasAnyCatalog =
          uniquePackages.length > 0 ||
          uniqueEkHizmetler.length > 0 ||
          uniqueDenemeler.length > 0 ||
          uniqueYayinlar.length > 0;

        if (warningText) {
          setPackageLoadError(warningText);
        } else if (!hasAnyCatalog) {
          const yilLabel = activeEgitimYili
            ? `${activeEgitimYili.baslangic_yil}-${activeEgitimYili.bitis_yil}`
            : "seçili eğitim yılı";
          const subeLabel = activeSube?.ad || "seçili şube";
          setPackageLoadError(
            `Bu şube (${subeLabel}) ve eğitim yılı (${yilLabel}) için tanımlı paket bulunamadı. Eğitim Paketleri modülünde üst bardaki şube ve eğitim yılının aynı olduğundan, paketlerin aktif ve (varsa) sınıf seviyesi eşleştiğinden emin olun.`
          );
        } else {
          setPackageLoadError(null);
        }

        const validPackageIds = new Set(uniquePackages.map((p) => p.id));
        setData((prev) => {
          const currentPaketler = prev.package.paketler || [];
          const filteredPaketler = currentPaketler.filter((id) => validPackageIds.has(id));
          if (filteredPaketler.length === currentPaketler.length) {
            return prev;
          }
          return {
            ...prev,
            package: {
              ...prev.package,
              paketler: filteredPaketler,
            },
          };
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Paketler yüklenemedi";
        setPackageLoadError(message);
        setPackages([]);
        setEkHizmetler([]);
        setDenemePaketleri([]);
        setYayinPaketleri([]);
        console.error("Paket yükleme hatası:", error);
      } finally {
        setLoadingPackages(false);
      }
    };

    fetchPackages();
  }, [
    currentStep,
    activeSube?.id,
    data.enrollment.sinif_seviyesi,
    data.enrollment.alan,
    activeEgitimYili?.id,
  ]);

  // İlçeleri yükle
  const fetchDistricts = useCallback(async (cityId: number): Promise<DistrictOption[]> => {
    try {
      const result = await apiFetch<{ districts?: DistrictOption[] } | DistrictOption[]>(
        `/api/ogrenci-kayit/districts/?city_id=${cityId}`
      );
      if (!result.success || !result.data) throw new Error(result.error || "İlçeler yüklenemedi");
      const raw = result.data;
      const list = Array.isArray(raw) ? raw : raw.districts || [];
      const normalized = list.map((item) => ({
        id: item.id,
        ad: item.ad || "",
      }));
      setDistricts(normalized);
      return normalized;
    } catch (error) {
      console.error("İlçe yükleme hatası:", error);
      setDistricts([]);
      return [];
    }
  }, []);

  const fetchStudentNumber = useCallback(async (sinifSeviyesiId?: number) => {
    if (!sinifSeviyesiId) return;
    try {
      const result = await apiFetch<{ next_number?: string }>(
        `/api/ogrenci-kayit/next-student-number/?sinif_seviyesi=${sinifSeviyesiId}`
      );
      if (!result.success || !result.data?.next_number) {
        throw new Error(result.error || "Numara üretilemedi");
      }
      setData((prev) => ({
        ...prev,
        enrollment: {
          ...prev.enrollment,
          ogrenci_no: result.data!.next_number!,
        },
      }));
    } catch (error) {
      console.error("Numara üretme hatası:", error);
    }
  }, []);

  // Kayıt Yenileme kararı
  const handleRenewalDecision = useCallback((decision: "renew" | "new" | "cancel", tcResult: TcCheckResponse) => {
    if (decision === "renew" && tcResult.ogrenci) {
      const ogr = tcResult.ogrenci;
      const cinsiyetOpt = metadata?.lookups.gender?.find((g) => g.code === ogr.cinsiyet);
      const reopenWalkIn = isWalkIn && ogr.aktif_mi === false;
      const sameYearWalkInUpgrade =
        !isWalkIn &&
        ogr.kayit_turu === "gunu_birlik" &&
        Boolean(tcResult.aktif_yilda_kayitli || !tcResult.son_kayit?.egitim_yili_id);
      const keepCurrentSeviye = reopenWalkIn || sameYearWalkInUpgrade;
      const selectedSeviye = keepCurrentSeviye
        ? metadata?.sinif_seviyeleri?.find((item) => item.id === tcResult.son_kayit?.sinif_seviyesi_id)
        : tcResult.sonraki_seviye;
      const targetEntryType = sameYearWalkInUpgrade
        ? metadata?.lookups.entry_type?.find((e) => e.code === "yeni_kayit")
        : metadata?.lookups.entry_type?.find((e) => e.code === "kayit_yenileme");
      const existingSameYearNo =
        sameYearWalkInUpgrade && tcResult.aktif_yilda_kayitli
          ? (tcResult.son_kayit?.okul_no || "").trim()
          : "";

      const hasSelfGuardian = (tcResult.veliler || []).some((v) => v.ogrenci_kendi_velisi);
      const guardians = hasSelfGuardian
        ? []
        : (tcResult.veliler || []).map((v) => {
            const formattedTel = formatPhone(v.telefon || "");
            const rawPhones = (v.telefonlar || []).map((row) => ({
              ...row,
              numara: formatPhone(row.numara || ""),
            }));
            const channels =
              v.sms_tercih_kayitli && Array.isArray(v.sms_bildirimleri)
                ? v.sms_bildirimleri
                : ["duyuru", "devamsizlik", "odeme"];
            return {
              yakinlik_turu: metadata?.lookups.guardian_type?.find((g) => g.code === v.veli_turu)?.id,
              tc_kimlik_no: v.tc_kimlik_no || "",
              ad: v.ad,
              soyad: v.soyad,
              email: v.email || "",
              telefon: formattedTel,
              telefonlar: ensureTelefonlar(rawPhones, formattedTel),
              meslek: v.meslek || "",
              is_sms_enabled: channels.length > 0,
              is_email_enabled: true,
              sms_bildirimleri: channels,
              adres_ayni_mi: true,
            };
          });

      const targetKayitTuruOpt =
        !isWalkIn && ogr.kayit_turu && ogr.kayit_turu !== "gunu_birlik"
          ? metadata?.lookups.registration_type?.find((rt) => rt.code === ogr.kayit_turu)
          : undefined;

      let addressPatch: Partial<WizardData["address"]> = {};
      if (tcResult.adres) {
        const city = metadata?.cities?.find(
          (c) =>
            c.name?.toLocaleLowerCase("tr") === tcResult.adres!.il?.toLocaleLowerCase("tr") ||
            c.ad?.toLocaleLowerCase("tr") === tcResult.adres!.il?.toLocaleLowerCase("tr"),
        );
        const adresTuru = metadata?.lookups.address_type?.find(
          (a) => a.code === tcResult.adres!.adres_turu
        );
        const rawIlce = (tcResult.adres.ilce || "").trim();
        addressPatch = {
          adres_turu: adresTuru?.id,
          il: city?.id,
          ilce: undefined,
          ilce_adi: rawIlce,
          posta_kodu: tcResult.adres.posta_kodu || "",
          acik_adres: tcResult.adres.acik_adres || "",
        };
        if (city?.id) {
          void fetchDistricts(city.id).then((list) => {
            if (!rawIlce || !list.length) return;
            const norm = rawIlce.toLocaleLowerCase("tr");
            const matched = list.find((d) => d.ad.toLocaleLowerCase("tr") === norm);
            if (matched) {
              setData((curr) => ({
                ...curr,
                address: { ...curr.address, ilce: matched.id, ilce_adi: "" },
              }));
            }
          });
        }
      }

      setData((prev) => ({
        ...prev,
        student: {
          ...prev.student,
          ...(targetKayitTuruOpt?.id ? { kayit_turu: targetKayitTuruOpt.id } : {}),
          tc_kimlik_no: ogr.tc_kimlik_no,
          kisi_id: ogr.kisi_id ?? undefined,
          tc_locked: true,
          ad: ogr.ad,
          soyad: ogr.soyad,
          dogum_tarihi: ogr.dogum_tarihi || "",
          cinsiyet: cinsiyetOpt?.id || prev.student.cinsiyet,
          telefon: ogr.telefon ? formatPhone(ogr.telefon) : prev.student.telefon,
          whatsapp_uygun: ogr.whatsapp_uygun !== false,
          email: ogr.email || prev.student.email,
        },
        enrollment: {
          ...prev.enrollment,
          giris_turu: targetEntryType?.id || prev.enrollment.giris_turu,
          sinif_seviyesi: selectedSeviye?.id || prev.enrollment.sinif_seviyesi,
          ...(sameYearWalkInUpgrade && tcResult.son_kayit?.alan_id
            ? { alan: tcResult.son_kayit.alan_id }
            : {}),
          ...(tcResult.son_kayit?.school_id
            ? {
                school_id: tcResult.son_kayit.school_id,
                school_ad: tcResult.son_kayit.school_ad || "",
                geldigi_okul: tcResult.son_kayit.school_ad || "",
              }
            : {}),
          ...(existingSameYearNo ? { ogrenci_no: existingSameYearNo } : {}),
        },
        guardians: hasSelfGuardian ? [] : guardians.length ? guardians : prev.guardians,
        veliSecimi: hasSelfGuardian ? "self" : guardians.length ? "add" : prev.veliSecimi,
        address: tcResult.adres ? { ...prev.address, ...addressPatch } : prev.address,
      }));

      setRenewalState({
        isRenewal: true,
        tcLocked: true,
        existingOgrenciId: ogr.id,
        existingKisiId: ogr.kisi_id ?? undefined,
        previousEnrollment: tcResult.son_kayit,
        suggestedSeviye: keepCurrentSeviye ? selectedSeviye ?? null : tcResult.sonraki_seviye,
        existingVeliler: tcResult.veliler,
        existingAdres: tcResult.adres,
      });

      if (selectedSeviye && !existingSameYearNo) {
        fetchStudentNumber(selectedSeviye.id);
      }

    } else if (decision === "new" && tcResult.ogrenci) {
      // Yeni kayıt — sadece TC kalsın, diğer alanlar boş
      setRenewalState({ isRenewal: false });
    } else {
      // İptal
      clearSavedDraft();
      setRenewalState({ isRenewal: false });
      setData((prev) => ({
        ...prev,
        student: {
          ...initialData.student,
          ...(isWalkIn ? { kayit_turu: prev.student.kayit_turu } : {}),
        },
        enrollment: {
          ...prev.enrollment,
          giris_turu: metadata?.lookups.entry_type?.find((e) => e.code === "yeni_kayit")?.id || prev.enrollment.giris_turu,
        },
      }));
    }
  }, [metadata, fetchStudentNumber, fetchDistricts, isWalkIn]);

  const handleUseExistingStudent = useCallback(
    (tcResult: TcCheckResponse, kimlikResult: KimlikResolveResponse | null) => {
      const ogr = tcResult.ogrenci;
      const upgradeDeneme = !isWalkIn && ogr?.kayit_turu === "gunu_birlik";
      if (tcResult.aktif_yilda_kayitli && ogr?.id && !upgradeDeneme && !(isWalkIn && ogr.aktif_mi === false)) {
        markClean();
        requestNavigation(ogrenciHref(String(ogr.id)), { hard: true });
        return;
      }
      handleRenewalDecision("renew", tcResult);
      const kisiId = kimlikResult?.kisi?.id || tcResult.ogrenci?.kisi_id;
      if (kisiId) {
        setData((prev) => ({
          ...prev,
          student: { ...prev.student, kisi_id: kisiId, tc_locked: true },
        }));
        setRenewalState((prev) => ({ ...prev, existingKisiId: kisiId, tcLocked: true }));
      }
    },
    [handleRenewalDecision, isWalkIn, markClean, ogrenciHref, requestNavigation],
  );

  // Validasyon
  const validateStep = (step: number): boolean => {
    const newErrors: Record<string, string> = {};

    switch (steps[step]?.id) {
      case "sinav": {
        if (!examId) {
          newErrors.sinav = "Sınav seçiniz";
          break;
        }
        const exam = walkExams.find((item) => String(item.id) === examId);
        if (exam && exam.sessions.length > 1 && !sessionId) {
          newErrors.sinav = "Oturum seçiniz";
        }
        break;
      }

      case "ucret": {
        const text = denemeUcreti.trim().replace(/\s/g, "").replace("₺", "").replace(/tl/gi, "");
        if (text) {
          const parts = text.split(",");
          const whole = (parts[0] || "").replace(/\./g, "");
          const fractionOk = parts.length === 1 || (parts.length === 2 && /^0+$/.test(parts[1] || ""));
          if (parts.length > 2 || !fractionOk || !/^\d+$/.test(whole)) {
            newErrors.ucret = "Deneme ücreti tam sayı olmalıdır";
          } else if (Number(whole) > 0) {
            if (!odemeYontemiId) {
              newErrors.ucret = "Ücret girildiğinde ödeme şekli seçilmelidir";
            } else if (!maliHesapId) {
              newErrors.ucret = "Ücret girildiğinde mali hesap / kasa seçilmelidir";
            }
          }
        }
        break;
      }

      case "ogrenci_adres":
        if (!data.student.kayit_turu) newErrors.kayit_turu = "Kayıt türü seçiniz";
        if (!data.student.tc_kimlik_no) {
          newErrors.tc_kimlik_no = "TC Kimlik No giriniz";
        } else if (data.student.tc_kimlik_no.length !== 11) {
          newErrors.tc_kimlik_no = "TC Kimlik No 11 haneli olmalıdır";
        } else if (!validateTcKimlik(data.student.tc_kimlik_no)) {
          newErrors.tc_kimlik_no = "Geçersiz TC Kimlik No";
        }
        if (!data.student.ad.trim()) newErrors.ad = "Ad giriniz";
        if (!data.student.soyad.trim()) newErrors.soyad = "Soyad giriniz";
        if (!data.student.dogum_tarihi) newErrors.dogum_tarihi = "Doğum tarihi seçiniz";
        if (!data.student.cinsiyet) newErrors.cinsiyet = "Cinsiyet seçiniz";
        if (!isValidEmail(data.student.email)) newErrors.email = "Geçerli bir e-posta adresi giriniz";
        if (!data.address.adres_turu) newErrors.adres_turu = "Adres türü seçiniz";
        if (!data.address.il) newErrors.il = "İl seçiniz";
        if (districts.length > 0) {
          if (!data.address.ilce) newErrors.ilce = "İlçe seçiniz";
        } else {
          if (!data.address.ilce_adi?.trim()) newErrors.ilce = "İlçe giriniz";
        }
        if (!data.address.acik_adres.trim()) newErrors.acik_adres = "Açık adres giriniz";
        break;

      case "kimlik":
        if (!data.student.kayit_turu) newErrors.kayit_turu = "Kayıt türü seçiniz";
        if (!data.student.tc_kimlik_no) {
          newErrors.tc_kimlik_no = "TC Kimlik No giriniz";
        } else if (data.student.tc_kimlik_no.length !== 11) {
          newErrors.tc_kimlik_no = "TC Kimlik No 11 haneli olmalıdır";
        } else if (!validateTcKimlik(data.student.tc_kimlik_no)) {
          newErrors.tc_kimlik_no = "Geçersiz TC Kimlik No";
        }
        if (!data.student.ad.trim()) newErrors.ad = "Ad giriniz";
        if (!data.student.soyad.trim()) newErrors.soyad = "Soyad giriniz";
        if (!data.student.dogum_tarihi) newErrors.dogum_tarihi = "Doğum tarihi seçiniz";
        if (!data.student.cinsiyet) newErrors.cinsiyet = "Cinsiyet seçiniz";
        if (!isValidEmail(data.student.email)) newErrors.email = "Geçerli bir e-posta adresi giriniz";
        break;

      case "kurumsal":
        if (!data.enrollment.ogrenci_no) newErrors.ogrenci_no = "Öğrenci numarası giriniz";
        if (!data.enrollment.egitim_yili) newErrors.egitim_yili = "Eğitim yılı seçiniz";
        if (!data.enrollment.sinif_seviyesi) newErrors.sinif_seviyesi = "Sınıf seviyesi seçiniz";
        // Alan seçimi zorunlu (eğer sınıf seviyesinin alanı varsa)
        const seviye = metadata?.sinif_seviyeleri.find(s => s.id === data.enrollment.sinif_seviyesi);
        if (seviye?.has_alan && !data.enrollment.alan) {
          newErrors.alan = "Alan seçimi zorunludur";
        }
        if (!data.enrollment.giris_tarihi) newErrors.giris_tarihi = "Giriş tarihi seçiniz";
        if (!data.enrollment.giris_turu) newErrors.giris_turu = "Giriş türü seçiniz";
        break;

      case "adres":
        if (!data.address.adres_turu) newErrors.adres_turu = "Adres türü seçiniz";
        if (!data.address.il) newErrors.il = "İl seçiniz";
        if (districts.length > 0) {
          if (!data.address.ilce) newErrors.ilce = "İlçe seçiniz";
        } else {
          if (!data.address.ilce_adi?.trim()) newErrors.ilce = "İlçe giriniz";
        }
        if (!data.address.acik_adres.trim()) newErrors.acik_adres = "Açık adres giriniz";
        break;

      case "veli":
        // Eğer öğrenci kendi velisi ise 18+ kontrolü yap
        if (data.veliSecimi === "self") {
          const age = calculateAge(data.student.dogum_tarihi);
          if (age !== null && age < 18) {
            newErrors.veli_secimi = "18 yaşından küçük öğrenci kendi velisi olarak kaydedilemez. Lütfen veli ekleyin.";
          }
          break;
        }
        // Veli seçimi yapılmamışsa hata ver
        if (data.veliSecimi === null) {
          newErrors.veli_secimi = "Veli durumunu seçiniz";
          break;
        }
        // Veli ekleme seçildiyse validasyon yap
        data.guardians.forEach((guardian, index) => {
          if (!guardian.yakinlik_turu) {
            newErrors[`guardian_${index}_yakinlik_turu`] = "Yakınlık türü seçiniz";
          }
          if (!guardian.tc_kimlik_no) {
            newErrors[`guardian_${index}_tc_kimlik_no`] = "TC Kimlik No giriniz";
          } else if (guardian.tc_kimlik_no.length !== 11) {
            newErrors[`guardian_${index}_tc_kimlik_no`] = "TC Kimlik No 11 haneli olmalıdır";
          } else if (!validateTcKimlik(guardian.tc_kimlik_no)) {
            newErrors[`guardian_${index}_tc_kimlik_no`] = "Geçersiz TC Kimlik No";
          }
          if (!guardian.ad.trim()) {
            newErrors[`guardian_${index}_ad`] = "Ad giriniz";
          }
          if (!guardian.soyad.trim()) {
            newErrors[`guardian_${index}_soyad`] = "Soyad giriniz";
          }
          const phoneDigits = normalizeTrPhoneDigits(guardian.telefon);
          if (!phoneDigits) {
            newErrors[`guardian_${index}_telefon`] = "Telefon giriniz";
          } else if (phoneDigits.length !== 10) {
            newErrors[`guardian_${index}_telefon`] = "Geçerli bir 10 haneli telefon numarası giriniz";
          }
          if (!isValidEmail(guardian.email)) {
            newErrors[`guardian_${index}_email`] = "Geçerli bir e-posta adresi giriniz";
          }
          // Farklı adres seçildiyse adres validasyonu
          if (!guardian.adres_ayni_mi && guardian.adres) {
            if (!guardian.adres.il) {
              newErrors[`guardian_${index}_adres_il`] = "İl seçiniz";
            }
            if (!guardian.adres.acik_adres?.trim()) {
              newErrors[`guardian_${index}_adres_acik_adres`] = "Açık adres giriniz";
            }
          }
        });
        break;

      case "paket":
        {
          const hasPaket = (data.package.paketler || []).length > 0;
          const hasEkHizmet = (data.package.ek_hizmet_ids || []).length > 0;
          const hasDenemePaketi = data.package.deneme_paketi_id != null;
          const hasYayinPaketi = (data.package.yayin_paketi_ids || []).length > 0;
          if (!hasPaket && !hasEkHizmet && !hasDenemePaketi && !hasYayinPaketi) {
            newErrors.paket = "En az bir grup/özel ders paketi, ek hizmet, deneme veya yayın paketi seçiniz";
          }
        }
        break;
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // İleri git
  const handleNext = () => {
    if (validateStep(currentStep)) {
      setCurrentStep((prev) => Math.min(prev + 1, steps.length - 1));
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  // Geri git
  const handleBack = () => {
    setCurrentStep((prev) => Math.max(prev - 1, 0));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Kaydet — tüm adımları kontrol et
  const handleSubmit = async () => {
    for (let i = 0; i < steps.length; i++) {
      if (!validateStep(i)) {
        setCurrentStep(i);
        return;
      }
    }

    setSaving(true);
    try {
      const { sube: _sube, ...enrollmentPayload } = data.enrollment;
      const payload = {
        student: {
          ...data.student,
          telefon: data.student.telefon || undefined,
        },
        enrollment: enrollmentPayload,
        address: data.address,
        guardians: data.guardians,
        package: isWalkIn
          ? { paketler: [], ek_hizmet_ids: [], deneme_paketi_id: null, yayin_paketi_ids: [] }
          : data.package,
        veliSecimi: data.veliSecimi,
        ...(isWalkIn
          ? {
              gunu_birlik: {
                kayit: true,
                ...(examId ? { exam_id: Number(examId) } : {}),
                ...(examId && sessionId ? { exam_session_id: Number(sessionId) } : {}),
                ...(examId && denemeUcreti.trim() ? { deneme_ucreti: denemeUcreti.trim() } : {}),
                ...(examId && denemeUcreti.trim() && odemeYontemiId
                  ? { odeme_yontemi_id: Number(odemeYontemiId) }
                  : {}),
                ...(examId && denemeUcreti.trim() && maliHesapId
                  ? { mali_hesap_id: Number(maliHesapId) }
                  : {}),
              },
            }
          : {}),
      };

      const result = await apiFetch<Record<string, unknown>>("/api/ogrenci-kayit/register/", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      if (!result.success || !result.data) {
        const code = (result as { code?: string }).code;
        if (isKimlikConflictCode(code)) {
          setKimlikConflictNonce((n) => n + 1);
          setCurrentStep(0);
          setErrors({
            submit: result.error || "Kimlik çakışması tespit edildi. Lütfen mevcut kişiyi kullanın.",
          });
          return;
        }
        throw new Error(result.error || "Kayıt başarısız");
      }

      clearSavedDraft();
      const payloadData = result.data as Record<string, unknown>;
      const ogrenciId = payloadData.id ?? payloadData.ogrenci_id;
      setRegisteredStudent({
        ...payloadData,
        id: ogrenciId,
        ad: payloadData.ad ?? data.student.ad,
        soyad: payloadData.soyad ?? data.student.soyad,
        tam_ad:
          payloadData.tam_ad ??
          `${data.student.ad} ${data.student.soyad}`.trim(),
        ogrenci_no: payloadData.ogrenci_no ?? data.enrollment.ogrenci_no,
        telefon: payloadData.telefon ?? data.student.telefon,
      });
      markClean();
      setShowSuccessModal(true);
    } catch (error: any) {
      console.error("Kayıt hatası:", error);
      setErrors({ submit: error.message || "Kayıt sırasında bir hata oluştu" });
    } finally {
      setSaving(false);
    }
  };

  const loadGirisBelgesi = async () => {
    const ogrenciId = registeredStudent?.id ?? registeredStudent?.ogrenci_id;
    const belgeExamId = registeredStudent?.exam_id;
    const belgeParticipantId = registeredStudent?.participant_id;
    if (!ogrenciId || !belgeExamId) {
      throw new Error("Giriş belgesi için kayıt bilgisi eksik.");
    }
    const qs = new URLSearchParams({
      exam_id: String(belgeExamId),
      ogrenci_id: String(ogrenciId),
    });
    if (belgeParticipantId) {
      qs.set("participant_id", String(belgeParticipantId));
    }
    const response = await fetch(
      `/api/ogrenci-kayit/gunu-birlik/giris-belgesi/?${qs.toString()}`,
      { credentials: "include", headers: getContextHeaders() },
    );
    if (!response.ok) {
      let detail = "Giriş belgesi alınamadı.";
      try {
        const body = await response.json();
        detail = body.detail || body.error || detail;
      } catch {
        // PDF dışı hata gövdesi olmayabilir.
      }
      throw new Error(detail);
    }
    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^";]+)"?/i);
    return { blob, filename: match?.[1] || "sinav-giris-belgesi.pdf" };
  };

  const handleBelgeDownload = async () => {
    setBelgeBusy("download");
    setBelgeNote("");
    try {
      const { blob, filename } = await loadGirisBelgesi();
      await downloadPdfBlob(blob, filename);
    } catch (error) {
      setBelgeNote(error instanceof Error ? error.message : "Giriş belgesi indirilemedi.");
    } finally {
      setBelgeBusy(null);
    }
  };

  const handleBelgePrint = async () => {
    setBelgeBusy("print");
    setBelgeNote("");
    try {
      const { blob } = await loadGirisBelgesi();
      const url = URL.createObjectURL(blob);
      const iframe = document.createElement("iframe");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      iframe.src = url;
      iframe.onload = () => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      };
      document.body.appendChild(iframe);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      setBelgeNote(error instanceof Error ? error.message : "Giriş belgesi yazdırılamadı.");
    } finally {
      setBelgeBusy(null);
    }
  };

  const handleBelgeWhatsapp = async () => {
    const ogrenciId = registeredStudent?.id ?? registeredStudent?.ogrenci_id;
    const belgeExamId = registeredStudent?.exam_id;
    if (!ogrenciId || !belgeExamId) {
      setBelgeNote("Giriş belgesi için kayıt bilgisi eksik.");
      return;
    }
    const alicilar = [
      ...(belgeOgrenci ? ["ogrenci"] : []),
      ...(belgeVeli ? ["veli"] : []),
    ];
    if (alicilar.length === 0) {
      setBelgeNote("Öğrenci veya veli seçin.");
      return;
    }
    setBelgeBusy("whatsapp");
    setBelgeNote("");
    try {
      const result = await apiFetch<{ detail?: string; sent?: number }>(
        "/api/ogrenci-kayit/gunu-birlik/giris-belgesi/whatsapp/",
        {
          method: "POST",
          body: JSON.stringify({
            exam_id: Number(belgeExamId),
            ogrenci_id: Number(ogrenciId),
            ...(registeredStudent?.participant_id
              ? { participant_id: Number(registeredStudent.participant_id) }
              : {}),
            alicilar,
          }),
        },
      );
      if (!result.success) {
        throw new Error(result.error || "WhatsApp gönderilemedi.");
      }
      setBelgeNote(result.data?.detail || "Giriş belgesi WhatsApp ile gönderildi.");
    } catch (error) {
      setBelgeNote(error instanceof Error ? error.message : "WhatsApp gönderilemedi.");
    } finally {
      setBelgeBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="wizard-loading-screen">
        <div className="spinner-large"></div>
        <p>Yükleniyor...</p>
      </div>
    );
  }

  if (!metadata) {
    return (
      <div className="wizard-error-screen">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
        <h3>Veriler Yüklenemedi</h3>
        <p>Lütfen sayfayı yenileyin veya daha sonra tekrar deneyin.</p>
        <button onClick={() => window.location.reload()} className="wizard-btn-primary">
          Sayfayı Yenile
        </button>
      </div>
    );
  }

  return (
    <>
      <UnsavedChangesModal
        {...leaveDialogProps}
        meta={leaveMeta}
        cancelLabel="Forma Dön"
        confirmLabel="Kaydetmeden Ayrıl"
        onConfirm={handleConfirmLeave}
      />
    <div className="wizard-container oyk-page">
      {/* Header */}
      <div className="wizard-header">
        <div className="wizard-title">
          <h1>{isWalkIn ? "Tek deneme kayıt" : "Yeni Öğrenci Kaydı"}</h1>
          <p>
            {isWalkIn
              ? "Öğrenci, adres ve veli bilgilerini girin. Deneme seçimi, listedeki Kayıt düğmesinden yapılır."
              : "Adım adım öğrenci kayıt işlemini tamamlayın"}
          </p>
        </div>
        {(activeSube?.ad || activeEgitimYili) && (
          <div className="oyk-context-pills">
            {activeSube?.ad && <span className="oyk-context-pill">{activeSube.ad}</span>}
            {activeEgitimYili && (
              <span className="oyk-context-pill">
                {activeEgitimYili.baslangic_yil}-{activeEgitimYili.bitis_yil}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Taslak Geri Yükleme Bandı */}
      {savedDraft && !isWalkIn && !isDirty && (
        <div className="oyk-draft-banner" role="status">
          <div className="oyk-draft-copy">
            <strong>Yarım kalan bir kayıt taslağınız var</strong>
            <span>Önceki oturumda girdiğiniz bilgiler tarayıcıda saklandı.</span>
          </div>
          <div className="oyk-draft-actions">
            <button
              type="button"
              className="wizard-btn-secondary"
              style={{ height: 34, padding: "0 14px", fontSize: 12.5 }}
              onClick={clearSavedDraft}
            >
              Temizle
            </button>
            <button
              type="button"
              className="wizard-btn-primary"
              style={{ height: 34, padding: "0 16px", fontSize: 12.5 }}
              onClick={() => {
                setData(savedDraft.data);
                setCurrentStep(Math.min(savedDraft.step, steps.length - 1));
                if (savedDraft.data.address.il) {
                  void fetchDistricts(savedDraft.data.address.il);
                }
                setSavedDraft(null);
              }}
            >
              Taslağı Geri Yükle
            </button>
          </div>
        </div>
      )}

      {/* Steps Navigation */}
      <div className={`wizard-steps-nav${steps.length === 4 ? " is-4" : steps.length === 3 ? " is-3" : ""}`}>
        {steps.map((step, index) => (
          <div
            key={step.id}
            className={`wizard-step-item ${
              index === currentStep
                ? "active"
                : index < currentStep
                ? "completed"
                : renewalState.isRenewal
                ? "completed"
                : "pending"
            }`}
            onClick={() => {
              if (index === currentStep) return;
              if (index < currentStep || renewalState.isRenewal) {
                setCurrentStep(index);
                return;
              }
              if (validateStep(currentStep)) {
                setCurrentStep(index);
              }
            }}
          >
            <div className="step-indicator">
              {index < currentStep ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : (
                <span>{index + 1}</span>
              )}
            </div>
            <div className="step-info">
              {step.icon}
              <span className="step-label">{step.label}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="oyk-mobile-step-caption">
        <span>{steps[currentStep]?.label}</span>
        <span>Adım {currentStep + 1} / {steps.length}</span>
      </div>

      {/* Main Workspace (Form + Sticky Live Summary Panel on Desktop) */}
      <div className={`oyk-workspace${isWalkIn ? " is-single" : ""}`}>
      <div className="oyk-workspace-main">
      {/* Step Content */}
      <div className="wizard-content">
        {steps[currentStep]?.id === "ucret" && (
          <UcretStep
            value={denemeUcreti}
            odemeYontemiId={odemeYontemiId}
            maliHesapId={maliHesapId}
            odemeYontemleri={walkOdemeYontemleri}
            maliHesaplar={walkMaliHesaplar}
            error={errors.ucret}
            onChange={(value) => {
              setUcretTouched(true);
              setDenemeUcreti(value);
              setErrors((prev) => {
                if (!prev.ucret) return prev;
                const next = { ...prev };
                delete next.ucret;
                return next;
              });
            }}
            onOdemeChange={(nextYontemId, nextHesapId) => {
              setOdemeYontemiId(nextYontemId);
              setMaliHesapId(nextHesapId);
              setErrors((prev) => {
                if (!prev.ucret) return prev;
                const next = { ...prev };
                delete next.ucret;
                return next;
              });
            }}
          />
        )}

        {steps[currentStep]?.id === "sinav" && (
          <SinavStep
            exams={walkExams}
            examId={examId}
            sessionId={sessionId}
            error={errors.sinav}
            loading={walkExamsLoading}
            emptyMessage={
              data.enrollment.sinif_seviyesi
                ? "Bu sınıf seviyesi için tarihi gelmemiş deneme yok."
                : "Önce sınıf seviyesi seçin."
            }
            onChange={(nextExamId, nextSessionId) => {
              setExamId(nextExamId);
              setSessionId(nextSessionId);
            }}
          />
        )}
        {steps[currentStep]?.id === "ogrenci_adres" && (
          <div className="oyk-combined-step">
            <KimlikStep
              data={data}
              metadata={metadata}
              errors={errors}
              onChange={handleDataChange}
              renewalState={renewalState}
              conflictNonce={kimlikConflictNonce}
              onRenewalDecision={handleRenewalDecision}
              onUseExistingStudent={handleUseExistingStudent}
              registrationLocked={isWalkIn}
            />
            <div className="oyk-step-divider" />
            <AdresStep
              data={data}
              metadata={metadata}
              districts={districts}
              errors={errors}
              onChange={handleDataChange}
              onCityChange={fetchDistricts}
            />
          </div>
        )}
        {steps[currentStep]?.id === "kurumsal" && (
          <KurumsalStep
            data={data}
            metadata={metadata}
            errors={errors}
            onChange={handleDataChange}
            onStudentNumberRefresh={fetchStudentNumber}
          />
        )}
        {steps[currentStep]?.id === "veli" && (
          <VeliStep
            data={data}
            metadata={metadata}
            districts={districts}
            errors={errors}
            onChange={handleDataChange}
            renewalState={renewalState}
          />
        )}
        {steps[currentStep]?.id === "paket" && (
          <div className="oyk-combined-step">
            <PaketStep
              data={data}
              errors={errors}
              onChange={handleDataChange}
              packages={packages}
              ekHizmetler={ekHizmetler}
              denemePaketleri={denemePaketleri}
              yayinPaketleri={yayinPaketleri}
              loadingPackages={loadingPackages}
              packageLoadError={packageLoadError}
            />
            <div className="oyk-inline-summary-wrap">
              <LiveSummaryPanel
                data={data}
                metadata={metadata}
                districts={districts}
                packages={packages}
                ekHizmetler={ekHizmetler}
                denemePaketleri={denemePaketleri}
                yayinPaketleri={yayinPaketleri}
                variant="inline"
                onJumpToStep={(idx) => setCurrentStep(idx)}
              />
            </div>
          </div>
        )}

        {/* Submit Error */}
        {errors.submit && (
          <div className="wizard-submit-error">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            {errors.submit}
          </div>
        )}
      </div>

      {/* ═══ Başarılı Kayıt Modal (Modern Aura Soft Glass) ═══ */}
      {showSuccessModal && registeredStudent && (
        <div className="oyk-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="oyk-success-title">
          <div className="oyk-modal-card">
            {/* Header — Subtle Ambient Glow */}
            <div className="oyk-modal-header">
              <div className="oyk-modal-check" aria-hidden="true">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <h2 id="oyk-success-title">
                {isWalkIn ? (registeredStudent.exam_id ? "Sınava Eklendi" : "Öğrenci Eklendi") : "Kayıt Tamamlandı"}
              </h2>
              <p>
                {isWalkIn
                  ? registeredStudent.exam_id
                    ? registeredStudent.message || "Öğrenci seçilen sınava eklendi."
                    : "Öğrenci deneme listesine eklendi. Denemeyi listedeki Kayıt düğmesinden seçin."
                  : "Öğrenci sisteme başarıyla kaydedildi."}
              </p>
            </div>

            {/* Öğrenci Kimlik Kartı */}
            <div className="oyk-modal-body">
              <div className="oyk-modal-student">
                <div className="oyk-modal-avatar">
                  {(() => {
                    const ad = String(registeredStudent.ad || "").trim();
                    const soyad = String(registeredStudent.soyad || "").trim();
                    const two = `${ad.charAt(0)}${soyad.charAt(0)}`.toLocaleUpperCase("tr-TR");
                    return two || (registeredStudent.tam_ad || "Ö").charAt(0).toLocaleUpperCase("tr-TR");
                  })()}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="oyk-modal-student-name">
                    {registeredStudent.tam_ad || `${registeredStudent.ad || ""} ${registeredStudent.soyad || ""}`}
                  </div>
                  <div className="oyk-modal-pills">
                    {registeredStudent.ogrenci_no && (
                      <span className="oyk-modal-pill">No: {registeredStudent.ogrenci_no}</span>
                    )}
                    {registeredStudent.sinif && (
                      <span className="oyk-modal-pill">{registeredStudent.sinif}</span>
                    )}
                    {registeredStudent.sinav_adi && (
                      <span className="oyk-modal-pill">{registeredStudent.sinav_adi}</span>
                    )}
                    {registeredStudent.telefon && (
                      <span className="oyk-modal-pill">{formatPhone(registeredStudent.telefon)}</span>
                    )}
                  </div>
                </div>
              </div>
              {isWalkIn && registeredStudent.seat_detail && registeredStudent.seat_status !== "assigned" && (
                <div className="oyk-banner is-warn" style={{ marginTop: 10 }}>
                  {registeredStudent.seat_detail}
                </div>
              )}
            </div>

            {/* Aksiyon Butonları */}
            <div className="oyk-modal-actions">
              {isWalkIn && registeredStudent.exam_id && (
                <>
                  <div className="oyk-modal-section-label">Sınav giriş belgesi hazır</div>
                  <button
                    type="button"
                    className="oyk-modal-action is-primary"
                    onClick={handleBelgeDownload}
                    disabled={belgeBusy !== null}
                  >
                    <div>
                      <div className="oyk-modal-action-title">
                        {belgeBusy === "download" ? "İndiriliyor…" : "Giriş belgesini indir"}
                      </div>
                      <div className="oyk-modal-action-sub">PDF olarak kaydet</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="oyk-modal-action"
                    onClick={handleBelgePrint}
                    disabled={belgeBusy !== null}
                  >
                    <div>
                      <div className="oyk-modal-action-title">
                        {belgeBusy === "print" ? "Hazırlanıyor…" : "Yazdır"}
                      </div>
                      <div className="oyk-modal-action-sub">Belgeyi yazıcıya gönder</div>
                    </div>
                  </button>
                  <div className="oyk-modal-checks">
                    <label>
                      <input
                        type="checkbox"
                        checked={belgeOgrenci}
                        onChange={(event) => setBelgeOgrenci(event.target.checked)}
                      />
                      Öğrenci
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={belgeVeli}
                        onChange={(event) => setBelgeVeli(event.target.checked)}
                      />
                      Veli
                    </label>
                  </div>
                  <button
                    type="button"
                    className="oyk-modal-action is-whatsapp"
                    onClick={handleBelgeWhatsapp}
                    disabled={belgeBusy !== null}
                  >
                    <div>
                      <div className="oyk-modal-action-title">
                        {belgeBusy === "whatsapp" ? "Gönderiliyor…" : "WhatsApp ile gönder"}
                      </div>
                      <div className="oyk-modal-action-sub">
                        Seçilen alıcının sohbetine gider. Metin, Bildirim şablonlarındaki Sınav giriş belgesinden gelir.
                      </div>
                    </div>
                  </button>
                  {belgeNote && <div className="oyk-banner">{belgeNote}</div>}
                </>
              )}
              {/* Sözleşme Oluştur — Ana buton */}
              <button
                type="button"
                className={`oyk-modal-action${isWalkIn ? "" : " is-primary"}`}
                onClick={() => {
                  if (isWalkIn) {
                    markClean();
                    requestNavigation(ogrenciHref("misafir"), { hard: true });
                    return;
                  }
                  const ogrenciId = registeredStudent.id ?? registeredStudent.ogrenci_id;
                  if (!ogrenciId) {
                    setShowSuccessModal(false);
                    setErrors({
                      submit:
                        "Öğrenci kaydı oluştu ancak yönlendirme kimliği alınamadı. Öğrenci listesinden sözleşmeye devam edin.",
                    });
                    return;
                  }
                  try {
                    sessionStorage.setItem(
                      "sozlesme_ogrenci_prefill",
                      JSON.stringify({
                        id: ogrenciId,
                        ad: registeredStudent.ad,
                        soyad: registeredStudent.soyad,
                        tam_ad: registeredStudent.tam_ad,
                        ogrenci_no: registeredStudent.ogrenci_no,
                      }),
                    );
                  } catch {
                    // private mode vb. — prefill olmadan da URL ile devam edilir
                  }
                  markClean();
                  window.location.assign(sozlesmeOlusturHref(ogrenciId));
                }}
              >
                <div className="oyk-modal-action-icon">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <line x1="12" y1="18" x2="12" y2="12" />
                    <line x1="9" y1="15" x2="15" y2="15" />
                  </svg>
                </div>
                <div>
                  <div className="oyk-modal-action-title">
                    {isWalkIn ? "Tek deneme kayda dön" : "Sözleşme Oluştur"}
                  </div>
                  <div className="oyk-modal-action-sub">
                    {isWalkIn ? "Listeden deneme kaydı açın" : "Hemen ödeme planı ve sözleşme oluştur"}
                  </div>
                </div>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="oyk-modal-chevron">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </button>

              {/* İkincil Hızlı İşlemler — Yan Yana Modern Kartlar */}
              <div className="oyk-modal-secondary-grid">
                <a
                  className="oyk-modal-tile"
                  href={(() => {
                    const ogrenciId = registeredStudent.id ?? registeredStudent.ogrenci_id;
                    return ogrenciId ? ogrenciHref(String(ogrenciId)) : "#";
                  })()}
                  onClick={(event) => {
                    const ogrenciId = registeredStudent.id ?? registeredStudent.ogrenci_id;
                    if (!ogrenciId) {
                      event.preventDefault();
                      return;
                    }
                    event.preventDefault();
                    markClean();
                    window.location.assign(ogrenciHref(String(ogrenciId)));
                  }}
                >
                  <span className="oyk-modal-tile-icon">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                      <circle cx="12" cy="7" r="4" />
                    </svg>
                  </span>
                  <span>Öğrenci Detayı</span>
                </a>

                <button
                  type="button"
                  className="oyk-modal-tile"
                  onClick={() => {
                    setShowSuccessModal(false);
                    setRegisteredStudent(null);
                    setData(initialData);
                    setCurrentStep(0);
                    setExamId("");
                    setSessionId("");
                    setDenemeUcreti("");
                    setUcretTouched(false);
                    setBelgeNote("");
                    setErrors({});
                    setRenewalState({ isRenewal: false });
                    clearSavedDraft();
                    markClean();
                  }}
                >
                  <span className="oyk-modal-tile-icon">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <line x1="12" y1="5" x2="12" y2="19" />
                      <line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                  </span>
                  <span>Yeni Kayıt</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal animation */}
      <style>{`
        @keyframes modalSlideIn {
          from { opacity: 0; transform: scale(0.9) translateY(20px); }
          to { opacity: 1; transform: scale(1) translateY(0); }
        }
      `}</style>

      {/* Footer */}
      <div className="wizard-footer">
        <button
          type="button"
          className="wizard-btn-secondary"
          onClick={handleBack}
          disabled={currentStep === 0}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="19" y1="12" x2="5" y2="12" />
            <polyline points="12 19 5 12 12 5" />
          </svg>
          Geri
        </button>

        <div className="wizard-step-counter">
          {currentStep + 1} / {steps.length}
        </div>

        {currentStep < steps.length - 1 ? (
          <button type="button" className="wizard-btn-primary" onClick={handleNext}>
            İleri
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="5" y1="12" x2="19" y2="12" />
              <polyline points="12 5 19 12 12 19" />
            </svg>
          </button>
        ) : (
          <button
            type="button"
            className="wizard-btn-success"
            onClick={handleSubmit}
            disabled={saving}
          >
            {saving ? (
              <>
                <div className="spinner-small"></div>
                Kaydediliyor...
              </>
            ) : (
              <>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                Kaydet
              </>
            )}
          </button>
        )}
      </div>
      </div>

      {!isWalkIn && (
        <div className="oyk-workspace-side">
          <LiveSummaryPanel
            data={data}
            metadata={metadata}
            districts={districts}
            packages={packages}
            ekHizmetler={ekHizmetler}
            denemePaketleri={denemePaketleri}
            yayinPaketleri={yayinPaketleri}
            variant="sidebar"
            onJumpToStep={(idx) => setCurrentStep(idx)}
          />
        </div>
      )}
      </div>
    </div>
    </>
  );
}
