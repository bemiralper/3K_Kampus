"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  buildEqualTaksitRows,
  addMonths,
  clampTaksitSayisi,
  rowsMatchEqualPlan,
  spreadTaksitAmountsFromIndex,
  taksitRowsEqual,
  type ManuelTaksitRow,
} from "../utils/taksitPlan";
import Link from "next/link";
import { useOdemePath } from "@/components/odeme-takip/OdemePathProvider";
import { useOgrenciPath } from "@/components/ogrenci/OgrenciPathProvider";
import {
  Sozlesme, Ogrenci, Taksit, TahsilatItem, TahsilatFormData, OdemeYontemi,
  Kalem, Indirim, Gecmis, KalemSecenegi, KalemTuruOption, SozlesmeSubTab,
} from "../types";
import {
  formatCurrency, formatDate, durumLabel, taksitDurumLabel, tahsilatTuruLabel,
  DurumBadge, API_BASE, postHeaders, fetchWithTimeout, egitimTuruLabel, kalemTuruLabel, odemeTuruLabel,
  taksitPeriyoduLabel, tahsilatDurumLabel, gecmisIslemTuruText, islemYapanText,
} from "../helpers";
import Pagination, { paginateList } from "../components/Pagination";
import { FaturaRowButton } from "../components/FaturaModal";
import { textMatches } from "../lib/filterTahsilatlar";
import { extractApiError } from "@/lib/api";
import { isCalendarDateBeforeToday } from "@/lib/calendar-date";
import {
  SozlesmeNot,
  SozlesmeNotTip,
  createEmptyNote,
  parseNotlarJson,
  serializeNotlarForApi,
  formatNoteDate,
} from "@/lib/sozlesme-notlar";
import { useAuth } from "@/lib/contexts/AuthContext";
import { buildTaksitOdemeYontemleri, isCekSenetYontem as isCekSenetYontemTip } from "@/lib/finans/paymentMethodUtils";
import { resolveMediaUrl } from "@/lib/resolve-media-url";

function OgrenciListAvatar({ ogrenci }: { ogrenci: Ogrenci | null }) {
  const photo = resolveMediaUrl(ogrenci?.profil_foto);
  const initials = `${(ogrenci?.ad || "").trim()[0] || ""}${(ogrenci?.soyad || "").trim()[0] || ""}`.toUpperCase() || "?";
  const label = ogrenci ? `${ogrenci.ad} ${ogrenci.soyad}`.trim() : "Öğrenci";

  if (photo) {
    return (
      <img
        src={photo}
        alt={label}
        title={label}
        style={{
          width: 36,
          height: 36,
          borderRadius: "50%",
          objectFit: "cover",
          display: "block",
          border: "1px solid #e2e8f0",
          background: "#f1f5f9",
        }}
      />
    );
  }

  return (
    <div
      title={label}
      aria-label={label}
      style={{
        width: 36,
        height: 36,
        borderRadius: "50%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#e8f1f8",
        color: "#0262a7",
        fontSize: 12,
        fontWeight: 700,
        letterSpacing: 0.02,
        border: "1px solid #dbeafe",
      }}
    >
      {initials}
    </div>
  );
}

// ─── Props ──────────────────────────────────────────────────

interface Props {
  sozlesmeler: Sozlesme[];
  selectedSozlesme: Sozlesme | null;
  searchTerm: string;
  odemeYontemleri: OdemeYontemi[];
  setSearchTerm: (v: string) => void;
  onSelectSozlesme: (id: number) => void;
  onCloseDetail: () => void;
  onStatusChange: (sozlesmeId: number, yeniDurum: string) => void;
  onStatusRevert?: (sozlesmeId: number) => void;
  onTahsilatStart: (form: TahsilatFormData) => void;
  onTahsilatCancel: (tahsilatId: number) => void;
  onDelete: (sozlesmeId: number) => void;
  onMakbuz: (tahsilatId: number) => void;
  onFatura: (tahsilatId: number) => void;
  onOdemePlani: (sozlesmeId: number) => void;
  onSozlesmeBelgesi: (sozlesmeId: number) => void;
  onFesihBelgesi: (sozlesmeId: number) => void;
  onEdit: (sozlesmeId: number) => void;
  onKalemChanged: () => void;
  onWhatsAppPlan: (sozlesmeId: number, studentName?: string) => void;
  onWhatsAppSozlesme: (sozlesmeId: number, studentName?: string) => void;
  onWhatsAppMakbuz: (tahsilatId: number, studentName?: string) => void;
  initialSubTab?: SozlesmeSubTab;
  /** URL kısayolu: ?durum=taslak|aktif|... */
  initialDurum?: string;
  /** URL kısayolu: ?odemesiz=1 — tahsilatı olmayan sözleşmeler */
  initialOdemesiz?: boolean;
}

// ─── Badge Helper ───────────────────────────────────────────

function DurumBadgeModern({ durum, map }: { durum: string; map: Record<string, { label: string; color: string; bg: string }> }) {
  const d = map[durum] || { label: durum, color: "#6b7280", bg: "#f3f4f6" };
  const classMap: Record<string, string> = {
    "#059669": "success",
    "#dc2626": "danger",
    "#d97706": "warning",
    "#991b1b": "danger",
    "#2563eb": "info",
    "#6b7280": "primary",
    "#9ca3af": "primary",
  };
  const cls = classMap[d.color] || "primary";
  return <span className={`badge-modern ${cls}`}>{d.label}</span>;
}

// ─── Main Component ─────────────────────────────────────────

export default function SozlesmelerTab({
  sozlesmeler, selectedSozlesme, searchTerm, odemeYontemleri,
  setSearchTerm, onSelectSozlesme, onCloseDetail, onStatusChange, onStatusRevert,
  onTahsilatStart, onTahsilatCancel, onDelete, onMakbuz, onFatura, onOdemePlani, onSozlesmeBelgesi, onFesihBelgesi, onEdit, onKalemChanged,
  onWhatsAppPlan, onWhatsAppSozlesme, onWhatsAppMakbuz,
  initialSubTab,
  initialDurum = "",
  initialOdemesiz = false,
}: Props) {
  const { href } = useOdemePath();
  const { href: ogrenciHref } = useOgrenciPath();
  const [subTab, setSubTab] = useState<SozlesmeSubTab>(initialSubTab || "genel");
  const [durumFilter, setDurumFilter] = useState(initialDurum);
  const [odemesizOnly, setOdemesizOnly] = useState(initialOdemesiz);
  const [openHeaderMenu, setOpenHeaderMenu] = useState<"belge" | "durum" | null>(null);
  const [phoneCopied, setPhoneCopied] = useState(false);
  const [fesihSummary, setFesihSummary] = useState<{
    fesih_tarihi: string;
    fesih_nedeni_display: string;
    kullanilan_tutar: number;
    kesinti_tutari: number;
    ceza_tutari: number;
    iade_tutari: number;
    iade_yapildi_mi: boolean;
    iptal_edilen_taksit_sayisi: number;
    fesih_eden?: string | null;
  } | null>(null);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openHeaderMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setOpenHeaderMenu(null);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [openHeaderMenu]);

  const selectedId = selectedSozlesme?.id;
  const selectedDurum = selectedSozlesme?.durum;

  useEffect(() => {
    setOpenHeaderMenu(null);
    if (!selectedId || selectedDurum !== "feshedilmis") {
      setFesihSummary(null);
      return;
    }
    let cancelled = false;
    fetch(`${API_BASE}/sozlesmeler/${selectedId}/fesih/`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && d.fesih_tarihi) setFesihSummary(d);
      })
      .catch(() => {
        if (!cancelled) setFesihSummary(null);
      });
    return () => { cancelled = true; };
  }, [selectedId, selectedDurum]);

  // Pagination & Sorting
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [sortField, setSortField] = useState<"ogrenci" | "net" | "odenen" | "kalan" | "ilerleme" | "tarih" | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const handleSort = (field: "ogrenci" | "net" | "odenen" | "kalan" | "ilerleme" | "tarih") => {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir(field === "ogrenci" ? "asc" : "desc");
    }
    setCurrentPage(1);
  };

  useEffect(() => {
    setDurumFilter(initialDurum || "");
  }, [initialDurum]);

  useEffect(() => {
    setOdemesizOnly(!!initialOdemesiz);
  }, [initialOdemesiz]);

  // Kalem ekleme state
  const [showKalemDrawer, setShowKalemDrawer] = useState(false);
  const [kalemTurleri, setKalemTurleri] = useState<KalemTuruOption[]>([]);
  const [seciliKalemTuru, setSeciliKalemTuru] = useState("");
  const [kalemSecenekleri, setKalemSecenekleri] = useState<KalemSecenegi[]>([]);
  const [mevcutGrupDersi, setMevcutGrupDersi] = useState<{ kalem_id: number; kalem_adi: string; ucretsiz?: boolean } | null>(null);
  const [mevcutDeneme, setMevcutDeneme] = useState<{ kalem_id: number; kalem_adi: string; ucretsiz?: boolean } | null>(null);
  const [seciliKalemId, setSeciliKalemId] = useState<number | null>(null);
  const [seciliKalemIds, setSeciliKalemIds] = useState<Set<number>>(new Set());
  const [kalemIndirimOrani, setKalemIndirimOrani] = useState("0");
  const [kalemNetFiyat, setKalemNetFiyat] = useState("");
  const [indirimMode, setIndirimMode] = useState<"oran" | "net">("oran");
  const [kalemLoading, setKalemLoading] = useState(false);
  const [kalemSaving, setKalemSaving] = useState(false);
  const [kalemFiltre, setKalemFiltre] = useState<{ sinif_seviyesi_ad?: string | null; alan_ad?: string | null } | null>(null);
  const [kalemFiltreUyarisi, setKalemFiltreUyarisi] = useState("");

  // Kalem çıkarma
  const [removeKalemId, setRemoveKalemId] = useState<number | null>(null);
  const [removeSaving, setRemoveSaving] = useState(false);

  useEffect(() => { setCurrentPage(1); }, [searchTerm, durumFilter, odemesizOnly]);

  // Arama bazlı alt küme (durum çipleri sayaçları için)
  const searchMatchedSozlesmeler = useMemo(() => {
    if (!searchTerm.trim()) return sozlesmeler;
    return sozlesmeler.filter((s) => {
      const student = s.ogrenci ? `${s.ogrenci.ad} ${s.ogrenci.soyad}` : "";
      return (
        textMatches(s.sozlesme_no, searchTerm) ||
        textMatches(student, searchTerm) ||
        textMatches(s.ogrenci?.ogrenci_no || "", searchTerm) ||
        textMatches(s.paket_adi, searchTerm)
      );
    });
  }, [sozlesmeler, searchTerm]);

  const statusCounts = useMemo(() => {
    let aktif = 0;
    let odemesiz = 0;
    let feshedilmis = 0;
    let taslak = 0;
    let tamamlandi = 0;
    for (const s of searchMatchedSozlesmeler) {
      if (s.durum === "aktif") aktif += 1;
      if (s.durum === "feshedilmis") feshedilmis += 1;
      if (s.durum === "taslak") taslak += 1;
      if (s.durum === "tamamlandi") tamamlandi += 1;
      if (Number(s.toplam_odenen || 0) === 0 && s.durum !== "feshedilmis" && s.durum !== "iptal") {
        odemesiz += 1;
      }
    }
    return {
      all: searchMatchedSozlesmeler.length,
      aktif,
      odemesiz,
      feshedilmis,
      taslak,
      tamamlandi,
    };
  }, [searchMatchedSozlesmeler]);

  // Filtreleme + Sıralama
  const filteredSozlesmeler = useMemo(() => {
    const list = searchMatchedSozlesmeler.filter((s) => {
      const matchDurum = !durumFilter || s.durum === durumFilter;
      const matchOdemesiz = !odemesizOnly || (
        Number(s.toplam_odenen || 0) === 0 && s.durum !== "feshedilmis" && s.durum !== "iptal"
      );
      return matchDurum && matchOdemesiz;
    });
    if (!sortField) return list;
    const mult = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortField) {
        case "ogrenci": {
          const na = a.ogrenci ? `${a.ogrenci.ad} ${a.ogrenci.soyad}` : "";
          const nb = b.ogrenci ? `${b.ogrenci.ad} ${b.ogrenci.soyad}` : "";
          return na.localeCompare(nb, "tr") * mult;
        }
        case "net":
          return ((a.net_tutar || 0) - (b.net_tutar || 0)) * mult;
        case "odenen":
          return ((a.toplam_odenen || 0) - (b.toplam_odenen || 0)) * mult;
        case "kalan": {
          const ka = a.durum === "feshedilmis" || a.durum === "iptal" ? -1 : (a.kalan_borc || 0);
          const kb = b.durum === "feshedilmis" || b.durum === "iptal" ? -1 : (b.kalan_borc || 0);
          return (ka - kb) * mult;
        }
        case "ilerleme":
          return ((a.odeme_yuzdesi || 0) - (b.odeme_yuzdesi || 0)) * mult;
        case "tarih": {
          const ta = a.olusturma_tarihi ? new Date(a.olusturma_tarihi).getTime() : 0;
          const tb = b.olusturma_tarihi ? new Date(b.olusturma_tarihi).getTime() : 0;
          return (ta - tb) * mult;
        }
        default:
          return 0;
      }
    });
  }, [searchMatchedSozlesmeler, durumFilter, odemesizOnly, sortField, sortDir]);

  const listSummary = useMemo(() => {
    let aktifCount = 0;
    let odemesizCount = 0;
    let closedCount = 0;
    let netToplam = 0;
    let odenenToplam = 0;
    let acikAlacak = 0;
    for (const s of filteredSozlesmeler) {
      const isClosed = s.durum === "feshedilmis" || s.durum === "iptal";
      if (isClosed) {
        closedCount += 1;
        continue;
      }
      if (s.durum === "aktif") aktifCount += 1;
      if (Number(s.toplam_odenen || 0) === 0) odemesizCount += 1;
      netToplam += Number(s.net_tutar || 0);
      odenenToplam += Number(s.toplam_odenen || 0);
      acikAlacak += Math.max(0, Number(s.kalan_borc || 0));
    }
    const oran = netToplam > 0 ? Math.round((odenenToplam / netToplam) * 100) : 0;
    return { aktifCount, odemesizCount, closedCount, netToplam, odenenToplam, acikAlacak, oran };
  }, [filteredSozlesmeler]);

  const handleExportSozlesmelerCsv = () => {
    const header = ["Sözleşme No", "Öğrenci", "Öğrenci No", "Paket", "Durum", "Net Tutar", "Ödenen", "Kalan", "İlerleme (%)", "Tarih"];
    const esc = (v: string | number) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = filteredSozlesmeler.map((s) => {
      const isClosed = s.durum === "feshedilmis" || s.durum === "iptal";
      return [
        s.sozlesme_no || "",
        s.ogrenci ? `${s.ogrenci.ad} ${s.ogrenci.soyad}`.trim() : "",
        s.ogrenci?.ogrenci_no || "",
        s.paket_adi || "",
        durumLabel[s.durum]?.label || s.durum,
        s.net_tutar ?? 0,
        s.toplam_odenen ?? 0,
        isClosed ? 0 : (s.kalan_borc ?? 0),
        Math.round(s.odeme_yuzdesi || 0),
        formatDate(s.olusturma_tarihi),
      ].map(esc).join(";");
    });
    const csv = "\uFEFF" + [header.map(esc).join(";"), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sozlesmeler-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const pagedSozlesmeler = paginateList(filteredSozlesmeler, currentPage, pageSize);

  useEffect(() => {
    const allowed: SozlesmeSubTab[] = [
      "genel", "kalemler", "odeme-plani", "tahsilatlar", "belgeler", "notlar",
    ];
    if (initialSubTab && allowed.includes(initialSubTab)) {
      setSubTab(initialSubTab);
    } else {
      setSubTab("genel");
    }
  }, [selectedSozlesme?.id, initialSubTab]);

  // ─── Kalem Fonksiyonları ──────────────────────────────────

  const fetchKalemTurleri = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/kalem-turleri/`, { credentials: "include" });
      const data = await res.json();
      setKalemTurleri(Array.isArray(data) ? data : []);
    } catch { setKalemTurleri([]); }
  }, []);

  const fetchKalemSecenekleri = useCallback(async (tur: string) => {
    if (!selectedSozlesme) return;
    setKalemLoading(true);
    try {
      const params = new URLSearchParams({ tur });
      if (selectedSozlesme.ogrenci?.id) params.set("ogrenci_id", String(selectedSozlesme.ogrenci.id));
      if (selectedSozlesme.egitim_yili_id) params.set("egitim_yili_id", String(selectedSozlesme.egitim_yili_id));
      if (selectedSozlesme.kurum_id) params.set("kurum_id", String(selectedSozlesme.kurum_id));
      if (selectedSozlesme.sube_id) params.set("sube_id", String(selectedSozlesme.sube_id));
      params.set("sozlesme_id", String(selectedSozlesme.id));
      const res = await fetch(`${API_BASE}/kalem-secenekleri/?${params}`, { credentials: "include" });
      const data = await res.json();
      setKalemSecenekleri(Array.isArray(data?.secenekler) ? data.secenekler : []);
      setMevcutGrupDersi(data?.mevcut_grup_dersi || null);
      setMevcutDeneme(data?.mevcut_deneme || null);
      setKalemFiltre(data?.filtre || null);
      setKalemFiltreUyarisi(data?.filtre_uyarisi || "");
    } catch {
      setKalemSecenekleri([]);
      setMevcutGrupDersi(null);
      setMevcutDeneme(null);
      setKalemFiltre(null);
      setKalemFiltreUyarisi("");
    }
    setKalemLoading(false);
  }, [selectedSozlesme]);

  const handleKalemTuruChange = (tur: string) => {
    setSeciliKalemTuru(tur);
    setSeciliKalemId(null);
    setSeciliKalemIds(new Set());
    if (tur) fetchKalemSecenekleri(tur);
    else {
      setKalemSecenekleri([]);
      setMevcutGrupDersi(null);
      setMevcutDeneme(null);
      setKalemFiltre(null);
      setKalemFiltreUyarisi("");
    }
  };

  const handleKalemEkle = async (replaceConfirmed = false) => {
    if (!selectedSozlesme || !seciliKalemTuru) return;
    const isOzelDersMulti = seciliKalemTuru === "ozel_ders";
    const targetIds = isOzelDersMulti
      ? Array.from(seciliKalemIds)
      : seciliKalemId != null
        ? [seciliKalemId]
        : [];
    if (targetIds.length === 0) return;

    for (let i = 0; i < targetIds.length; i++) {
      const kalemId = targetIds[i];
      const secenek = kalemSecenekleri.find(k => k.id === kalemId);
      if (!secenek) continue;

      const denemeDegisiyor =
        seciliKalemTuru === "deneme" &&
        mevcutDeneme &&
        mevcutDeneme.kalem_id !== kalemId;

      if (denemeDegisiyor && !replaceConfirmed) {
        const mesaj = mevcutDeneme.ucretsiz
          ? `Mevcut ücretsiz deneme paketi "${mevcutDeneme.kalem_adi}" kaldırılacak. "${secenek.ad}" yeni paket olarak ücretsiz eklenecek. Onaylıyor musunuz?`
          : `Mevcut ücretli deneme paketi "${mevcutDeneme.kalem_adi}" kaldırılacak ve "${secenek.ad}" (${formatCurrency(secenek.kdv_dahil_fiyat || secenek.fiyat)}) ile değiştirilecek. Onaylıyor musunuz?`;
        if (!window.confirm(mesaj)) return;
        replaceConfirmed = true;
      }

      setKalemSaving(true);
      try {
        const secenekFiyat = secenek.kdv_dahil_fiyat || secenek.fiyat;
        const ucretsizDeneme = denemeDegisiyor && !!mevcutDeneme?.ucretsiz;
        const oran = ucretsizDeneme ? 0 : (parseFloat(kalemIndirimOrani) || 0);
        const hedefNet = ucretsizDeneme ? 0 : (parseFloat(kalemNetFiyat) || 0);
        const indirimTutar = ucretsizDeneme
          ? secenekFiyat
          : indirimMode === "net"
            ? Math.max(0, Math.round(secenekFiyat - hedefNet))
            : Math.round(secenekFiyat * oran / 100);
        const netTutar = ucretsizDeneme ? 0 : Math.max(0, secenekFiyat - indirimTutar);

        const res = await fetch(`${API_BASE}/sozlesmeler/${selectedSozlesme.id}/kalem-ekle/`, {
          method: "POST",
          headers: postHeaders(),
          credentials: "include",
          body: JSON.stringify({
            kalem_turu: seciliKalemTuru,
            kalem_id: secenek.id,
            kalem_adi: secenek.ad,
            brut_tutar: secenekFiyat,
            kdv_orani: secenek.kdv_orani,
            indirim_orani: oran,
            indirim_tutari: indirimTutar,
            net_tutar: netTutar,
            replace_confirmed: replaceConfirmed,
          }),
        });
        if (res.ok) {
          if (i === targetIds.length - 1) {
            setShowKalemDrawer(false);
            setSeciliKalemTuru("");
            setSeciliKalemId(null);
            setSeciliKalemIds(new Set());
            setKalemIndirimOrani("0");
            setKalemNetFiyat("");
            setIndirimMode("oran");
            setMevcutGrupDersi(null);
            setMevcutDeneme(null);
            onKalemChanged();
          }
        } else {
          const err = await res.json();
          if (
            !replaceConfirmed &&
            (err.code === "grup_degistirme_onayi_gerekli" || err.code === "deneme_degistirme_onayi_gerekli")
          ) {
            if (window.confirm(err.error || "Mevcut paket değiştirilecek. Onaylıyor musunuz?")) {
              setKalemSaving(false);
              await handleKalemEkle(true);
              return;
            }
          } else {
            alert(err.error || "Kalem eklenemedi");
          }
          setKalemSaving(false);
          return;
        }
      } catch {
        alert("Bağlantı hatası");
        setKalemSaving(false);
        return;
      }
    }
    setKalemSaving(false);
  };

  const handleKalemCikar = async (kalemId: number) => {
    setRemoveSaving(true);
    try {
      const res = await fetch(`${API_BASE}/kalemler/${kalemId}/cikar/`, {
        method: "DELETE",
        headers: postHeaders(),
        credentials: "include",
      });
      if (res.ok) {
        setRemoveKalemId(null);
        onKalemChanged();
      } else {
        const err = await res.json();
        alert(err.error || "Kalem çıkarılamadı");
      }
    } catch { alert("Bağlantı hatası"); }
    setRemoveSaving(false);
  };

  // ═══════════════════════════════════════════════════════════
  // LİSTE GÖRÜNÜMÜ
  // ═══════════════════════════════════════════════════════════

  if (!selectedSozlesme) {
    const sortIcon = (field: "ogrenci" | "net" | "odenen" | "kalan" | "ilerleme" | "tarih") => {
      if (sortField !== field) return <span className="ot-sort-arrow" aria-hidden="true">↕</span>;
      return <span className="ot-sort-arrow is-active" aria-hidden="true">{sortDir === "asc" ? "↑" : "↓"}</span>;
    };

    const activeChipKey = odemesizOnly
      ? "odemesiz"
      : durumFilter || "all";

    const quickChips: { key: string; label: string; count: number; onClick: () => void }[] = [
      {
        key: "all",
        label: "Tümü",
        count: statusCounts.all,
        onClick: () => { setDurumFilter(""); setOdemesizOnly(false); },
      },
      {
        key: "aktif",
        label: "Aktif",
        count: statusCounts.aktif,
        onClick: () => { setDurumFilter("aktif"); setOdemesizOnly(false); },
      },
      {
        key: "odemesiz",
        label: "Ödemesiz",
        count: statusCounts.odemesiz,
        onClick: () => { setDurumFilter(""); setOdemesizOnly(true); },
      },
      {
        key: "feshedilmis",
        label: "Feshedilmiş",
        count: statusCounts.feshedilmis,
        onClick: () => { setDurumFilter("feshedilmis"); setOdemesizOnly(false); },
      },
      ...(statusCounts.taslak > 0 ? [{
        key: "taslak",
        label: "Taslak",
        count: statusCounts.taslak,
        onClick: () => { setDurumFilter("taslak"); setOdemesizOnly(false); },
      }] : []),
      ...(statusCounts.tamamlandi > 0 ? [{
        key: "tamamlandi",
        label: "Tamamlandı",
        count: statusCounts.tamamlandi,
        onClick: () => { setDurumFilter("tamamlandi"); setOdemesizOnly(false); },
      }] : []),
    ];

    return (
      <div className="ot-list-wrap">
        {/* Özet KPI Şeridi */}
        <div className="ot-list-kpi-grid">
          <div className="ot-kpi-card">
            <div className="ot-kpi-label">Aktif Sözleşme</div>
            <div className="ot-kpi-value">{listSummary.aktifCount}</div>
            <div className="ot-kpi-sub">
              {listSummary.odemesizCount > 0
                ? `${listSummary.odemesizCount} ödemesiz · ${filteredSozlesmeler.length} toplam`
                : `${filteredSozlesmeler.length} sözleşme listeleniyor`}
            </div>
          </div>
          <div className="ot-kpi-card">
            <div className="ot-kpi-label">Net Sözleşme Hacmi</div>
            <div className="ot-kpi-value">{formatCurrency(listSummary.netToplam)}</div>
            <div className="ot-kpi-sub">
              {listSummary.closedCount > 0
                ? `${listSummary.closedCount} fesih/iptal hariç`
                : "Açık sözleşmeler toplamı"}
            </div>
          </div>
          <div className="ot-kpi-card is-success">
            <div className="ot-kpi-label">Toplam Tahsilat</div>
            <div className="ot-kpi-value">{formatCurrency(listSummary.odenenToplam)}</div>
            <div className="ot-kpi-progress">
              <div className="ot-kpi-progress-track">
                <div
                  className="ot-kpi-progress-fill"
                  style={{ width: `${Math.min(listSummary.oran, 100)}%` }}
                />
              </div>
              <span>%{listSummary.oran}</span>
            </div>
          </div>
          <div className={`ot-kpi-card${listSummary.acikAlacak > 0 ? " is-danger" : " is-success"}`}>
            <div className="ot-kpi-label">Açık Alacak</div>
            <div className="ot-kpi-value">{formatCurrency(listSummary.acikAlacak)}</div>
            <div className="ot-kpi-sub">
              {listSummary.acikAlacak > 0 ? "Fesih/iptal hariç kalan" : "Açık bakiye yok"}
            </div>
          </div>
        </div>

        <div className="card-modern ot-sozlesme-panel">
          <div className="ot-list-toolbar">
            <div className="ot-list-toolbar-top">
              <div className="search-modern">
                <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="search"
                  aria-label="Sözleşme ara"
                  placeholder="Öğrenci, sözleşme no veya paket ara..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
              <div className="ot-list-toolbar-right">
                <select
                  className="ot-select"
                  aria-label="Durum filtresi"
                  value={durumFilter}
                  onChange={(e) => { setDurumFilter(e.target.value); if (e.target.value) setOdemesizOnly(false); }}
                >
                  <option value="">Tüm durumlar</option>
                  {Object.entries(durumLabel).map(([key, val]) => (
                    <option key={key} value={key}>{val.label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="ot-ghost"
                  onClick={handleExportSozlesmelerCsv}
                  disabled={filteredSozlesmeler.length === 0}
                  title="Listelenen sözleşmeleri CSV olarak indir"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  Dışa aktar
                </button>
              </div>
            </div>

            <div className="ot-filter-chips" role="group" aria-label="Hızlı durum filtreleri">
              {quickChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  className={`ot-filter-chip${activeChipKey === chip.key ? " is-active" : ""}`}
                  onClick={chip.onClick}
                >
                  <span>{chip.label}</span>
                  <em>{chip.count}</em>
                </button>
              ))}
            </div>
          </div>

          <div className="card-modern-body">
            {filteredSozlesmeler.length === 0 ? (
              <div className="ot-modern-empty" style={{ margin: 16 }}>
                <div className="ot-modern-empty-icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>
                <h4>Sözleşme bulunamadı</h4>
                <p>Arama veya durum filtresine uygun sözleşme kaydı yok.</p>
                {(searchTerm || durumFilter || odemesizOnly) ? (
                  <button
                    type="button"
                    className="ot-ghost"
                    style={{ marginTop: 12 }}
                    onClick={() => { setSearchTerm(""); setDurumFilter(""); setOdemesizOnly(false); }}
                  >
                    Filtreleri temizle
                  </button>
                ) : (
                  <Link href={href("sozlesme-olustur")} className="btn-modern btn-primary" style={{ marginTop: 12 }}>
                    Yeni sözleşme oluştur
                  </Link>
                )}
              </div>
            ) : (
              <>
                <div className="ot-sozlesme-list">
                <div className="ot-scroll ot-sozlesme-table">
                <table className="table-modern ot-sortable-table">
                  <thead>
                    <tr>
                      <th>
                        <button type="button" className="ot-sort-btn" onClick={() => handleSort("ogrenci")}>
                          Öğrenci {sortIcon("ogrenci")}
                        </button>
                      </th>
                      <th>Paket</th>
                      <th>Durum</th>
                      <th style={{ textAlign: "right" }}>
                        <button type="button" className="ot-sort-btn is-right" onClick={() => handleSort("net")}>
                          Net Tutar {sortIcon("net")}
                        </button>
                      </th>
                      <th style={{ textAlign: "right" }}>
                        <button type="button" className="ot-sort-btn is-right" onClick={() => handleSort("odenen")}>
                          Ödenen {sortIcon("odenen")}
                        </button>
                      </th>
                      <th style={{ textAlign: "right" }}>
                        <button type="button" className="ot-sort-btn is-right" onClick={() => handleSort("kalan")}>
                          Kalan {sortIcon("kalan")}
                        </button>
                      </th>
                      <th style={{ textAlign: "center" }}>
                        <button type="button" className="ot-sort-btn is-center" onClick={() => handleSort("ilerleme")}>
                          İlerleme {sortIcon("ilerleme")}
                        </button>
                      </th>
                      <th style={{ textAlign: "center" }}>
                        <button type="button" className="ot-sort-btn is-center" onClick={() => handleSort("tarih")}>
                          Tarih {sortIcon("tarih")}
                        </button>
                      </th>
                      <th style={{ width: 32 }} aria-label="Detay" />
                    </tr>
                  </thead>
                  <tbody>
                    {pagedSozlesmeler.map((s) => {
                      const isClosed = s.durum === "feshedilmis" || s.durum === "iptal";
                      const studentName = s.ogrenci ? `${s.ogrenci.ad} ${s.ogrenci.soyad}` : "-";
                      const subMeta = [s.sozlesme_no, s.ogrenci?.ogrenci_no].filter(Boolean).join(" · ");
                      const pct = Math.min(Math.round(s.odeme_yuzdesi || 0), 100);
                      return (
                        <tr
                          key={s.id}
                          onClick={() => onSelectSozlesme(s.id)}
                          className={`ot-sozlesme-row${isClosed ? " is-closed" : ""}`}
                        >
                          <td>
                            <div className="ot-student-cell">
                              <OgrenciListAvatar ogrenci={s.ogrenci} />
                              <div className="cell-info">
                                <span className="cell-primary">{studentName}</span>
                                {subMeta && <span className="cell-secondary">{subMeta}</span>}
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className="ot-paket-pill">{s.paket_adi || "-"}</span>
                          </td>
                          <td><DurumBadgeModern durum={s.durum} map={durumLabel} /></td>
                          <td style={{ textAlign: "right", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                            {formatCurrency(s.net_tutar)}
                          </td>
                          <td style={{ textAlign: "right", color: "#059669", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                            {formatCurrency(s.toplam_odenen)}
                          </td>
                          <td style={{ textAlign: "right", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                            {isClosed ? (
                              <span className="ot-muted-dash" title="Feshedilmiş / iptal sözleşmede açık alacak yoktur">—</span>
                            ) : (
                              <span style={{ color: s.kalan_borc > 0 ? "#dc2626" : "#059669" }}>
                                {formatCurrency(s.kalan_borc)}
                              </span>
                            )}
                          </td>
                          <td style={{ textAlign: "center" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: "center" }}>
                              <div style={{ width: 64, height: 6, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
                                <div style={{
                                  height: "100%", borderRadius: 999,
                                  background: isClosed ? "#94a3b8" : pct >= 100 ? "#059669" : "#2563eb",
                                  width: `${pct}%`,
                                }} />
                              </div>
                              <span style={{ fontSize: 11.5, color: "#64748b", minWidth: 32, fontVariantNumeric: "tabular-nums" }}>%{pct}</span>
                            </div>
                          </td>
                          <td style={{ textAlign: "center", color: "#64748b", whiteSpace: "nowrap" }}>{formatDate(s.olusturma_tarihi)}</td>
                          <td style={{ textAlign: "center", color: "#94a3b8" }}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                            </svg>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                <div className="ot-sozlesme-cards">
                  {pagedSozlesmeler.map((s) => {
                    const isClosed = s.durum === "feshedilmis" || s.durum === "iptal";
                    const ad = s.ogrenci ? `${s.ogrenci.ad} ${s.ogrenci.soyad}` : "-";
                    const alt = [s.sozlesme_no, s.paket_adi].filter(Boolean).join(" · ");
                    const yuzde = Math.min(Math.round(s.odeme_yuzdesi || 0), 100);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className={`ot-sozlesme-card${isClosed ? " is-closed" : ""}`}
                        onClick={() => onSelectSozlesme(s.id)}
                      >
                        <div className="ot-sozlesme-card-top">
                          <OgrenciListAvatar ogrenci={s.ogrenci} />
                          <div className="ot-sozlesme-card-id">
                            <span className="cell-primary">{ad}</span>
                            {alt && <span className="cell-secondary">{alt}</span>}
                          </div>
                          <DurumBadgeModern durum={s.durum} map={durumLabel} />
                        </div>
                        <div className="ot-sozlesme-card-money">
                          <div>
                            <span>Net tutar</span>
                            <strong>{formatCurrency(s.net_tutar)}</strong>
                          </div>
                          <div>
                            <span>Ödenen</span>
                            <strong className="is-pos">{formatCurrency(s.toplam_odenen)}</strong>
                          </div>
                          <div>
                            <span>Kalan</span>
                            {isClosed ? (
                              <strong className="is-muted">—</strong>
                            ) : (
                              <strong className={s.kalan_borc > 0 ? "is-neg" : "is-pos"}>{formatCurrency(s.kalan_borc)}</strong>
                            )}
                          </div>
                        </div>
                        <div className="ot-sozlesme-card-foot">
                          <div className="ot-sozlesme-bar" aria-hidden="true">
                            <i style={{ width: `${yuzde}%`, background: isClosed ? "#94a3b8" : yuzde >= 100 ? "#059669" : "#2563eb" }} />
                          </div>
                          <span>%{yuzde}</span>
                          <time>{formatDate(s.olusturma_tarihi)}</time>
                        </div>
                      </button>
                    );
                  })}
                </div>
                </div>
                <div className="ot-pager">
                  <Pagination
                    currentPage={currentPage}
                    totalItems={filteredSozlesmeler.length}
                    pageSize={pageSize}
                    onPageChange={setCurrentPage}
                    onPageSizeChange={setPageSize}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════
  // DETAY GÖRÜNÜMÜ
  // ═══════════════════════════════════════════════════════════

  const s = selectedSozlesme;
  const parsedNotlar = parseNotlarJson(s.notlar_json, s.notlar);
  const notlarCount = parsedNotlar.length;
  const subTabs: { key: SozlesmeSubTab; label: string; count?: number; icon: React.ReactNode }[] = [
    {
      key: "genel",
      label: "Genel Bilgiler",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      ),
    },
    {
      key: "kalemler",
      label: "Kalemler",
      count: s.kalemler?.length || 0,
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
        </svg>
      ),
    },
    {
      key: "odeme-plani",
      label: "Ödeme Planı",
      count: s.taksitler?.length || 0,
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      ),
    },
    {
      key: "tahsilatlar",
      label: "Tahsilatlar",
      count: s.tahsilatlar?.length || 0,
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
        </svg>
      ),
    },
    {
      key: "notlar",
      label: "Notlar",
      count: notlarCount,
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
        </svg>
      ),
    },
    {
      key: "belgeler",
      label: "Belgeler",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
        </svg>
      ),
    },
  ];

  const durumGecisleri: Record<string, { label: string; color: string; durum: string }[]> = {
    taslak: [
      { label: "Aktifleştir", color: "#059669", durum: "aktif" },
      { label: "İptal Et", color: "#dc2626", durum: "iptal" },
    ],
    aktif: [
      { label: "Dondur", color: "#d97706", durum: "dondurulmus" },
      { label: "Tamamla", color: "#2563eb", durum: "tamamlandi" },
      { label: "Feshet", color: "#991b1b", durum: "feshedilmis" },
      { label: "İptal Et", color: "#dc2626", durum: "iptal" },
    ],
    dondurulmus: [
      { label: "Aktifleştir", color: "#059669", durum: "aktif" },
      { label: "Feshet", color: "#991b1b", durum: "feshedilmis" },
      { label: "İptal Et", color: "#dc2626", durum: "iptal" },
    ],
  };

  const mevcutGecisler = durumGecisleri[s.durum] || [];
  const studentFullName = s.ogrenci ? `${s.ogrenci.ad} ${s.ogrenci.soyad}`.trim() : "—";
  const gecikenTaksitler = (s.taksitler || []).filter(
    (t) => (t.durum === "beklemede" || t.durum === "kismi_odendi" || t.durum === "gecikti")
      && t.kalan_tutar > 0
      && isCalendarDateBeforeToday(t.vade_tarihi),
  );
  const gecikenTutar = gecikenTaksitler.reduce((sum, t) => sum + t.kalan_tutar, 0);
  const siradakiTaksit = (s.taksitler || []).find(
    (t) => t.kalan_tutar > 0 && t.durum !== "iptal" && t.durum !== "odendi",
  );
  const canCollectNow = s.durum === "aktif" && s.kalan_borc > 0;

  const handleQuickTahsilat = () => {
    onTahsilatStart({
      sozlesme_id: String(s.id),
      taksit_id: siradakiTaksit ? String(siradakiTaksit.id) : "",
      odeme_yontemi_id: siradakiTaksit?.odeme_yontemi_id
        ? String(siradakiTaksit.odeme_yontemi_id)
        : s.odeme_yontemi_id
          ? String(s.odeme_yontemi_id)
          : s.odeme_yontemi?.id
            ? String(s.odeme_yontemi.id)
            : "",
      mali_hesap_id: s.mali_hesap_id
        ? String(s.mali_hesap_id)
        : s.mali_hesap?.id
          ? String(s.mali_hesap.id)
          : "",
      tutar: String(siradakiTaksit?.kalan_tutar ?? s.kalan_borc),
      tahsilat_tarihi: new Date().toISOString().slice(0, 10),
      referans_no: "",
      aciklama: "",
    });
  };

  const handleCopyVeliPhone = async (tel?: string) => {
    if (!tel) return;
    try {
      await navigator.clipboard.writeText(tel);
      setPhoneCopied(true);
      setTimeout(() => setPhoneCopied(false), 1800);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="ot-detail-wrap">
      {/* Üst Kimlik & Aksiyon Kartı */}
      <header className="ot-detail-card">
        <div className="ot-detail-top">
          <button type="button" className="ot-back" onClick={onCloseDetail}>
            ← Listeye dön
          </button>
          <div className="ot-quick-links">
            {s.ogrenci?.id && (
              <>
                <Link href={ogrenciHref(String(s.ogrenci.id))} className="ot-quick-link">
                  Öğrenci Profili
                </Link>
                <Link href={`${ogrenciHref(String(s.ogrenci.id))}?tab=finans`} className="ot-quick-link">
                  Öğrenci Finansı
                </Link>
              </>
            )}
            <button type="button" className="ot-quick-link" onClick={() => onOdemePlani(s.id)}>
              Ödeme Planı PDF
            </button>
            <button type="button" className="ot-quick-link" onClick={() => onSozlesmeBelgesi(s.id)}>
              Sözleşme Belgesi
            </button>
          </div>
        </div>

        <div className="ot-detail-row">
          <div className="ot-detail-identity">
            <OgrenciListAvatar ogrenci={s.ogrenci} />
            <div className="ot-detail-id">
              <div className="ot-detail-title-line">
                {s.ogrenci?.id ? (
                  <Link href={ogrenciHref(String(s.ogrenci.id))} className="ot-detail-student-link">
                    <h2>{studentFullName}</h2>
                  </Link>
                ) : (
                  <h2>{studentFullName}</h2>
                )}
                <DurumBadgeModern durum={s.durum} map={durumLabel} />
                {s.versiyon && s.versiyon > 1 && <span className="ot-ver">v{s.versiyon}</span>}
              </div>
              <p className="ot-detail-meta">
                <span className="ot-no">{s.sozlesme_no}</span>
                {s.paket_adi && <span>{s.paket_adi}</span>}
                {s.veli?.tam_ad && (
                  <span className="ot-detail-veli">
                    Veli: <strong>{s.veli.tam_ad}</strong>
                    {s.veli.telefon && <> · {s.veli.telefon}</>}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="ot-detail-actions" ref={headerMenuRef}>
            {canCollectNow && (
              <button
                type="button"
                className="btn-modern btn-success"
                onClick={handleQuickTahsilat}
              >
                Tahsilat Al
              </button>
            )}
            {s.durum === "feshedilmis" && (
              <button
                type="button"
                className="btn-modern btn-primary"
                onClick={() => onFesihBelgesi(s.id)}
              >
                Fesih Belgesi
              </button>
            )}
            {(s.durum === "taslak" || s.durum === "aktif") && (
              <button type="button" className="btn-modern btn-primary" onClick={() => onEdit(s.id)}>
                Düzenle
              </button>
            )}

            {/* Belgeler & Paylaşım açılır menüsü */}
            <div className="ot-dropdown">
              <button
                type="button"
                className="ot-ghost"
                aria-expanded={openHeaderMenu === "belge"}
                onClick={() => setOpenHeaderMenu((m) => (m === "belge" ? null : "belge"))}
              >
                Belgeler ▾
              </button>
              {openHeaderMenu === "belge" && (
                <div className="ot-dropdown-menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => { setOpenHeaderMenu(null); onSozlesmeBelgesi(s.id); }}>
                    Sözleşme Belgesi
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setOpenHeaderMenu(null); onOdemePlani(s.id); }}>
                    Ödeme Planı PDF
                  </button>
                  {s.durum === "feshedilmis" && (
                    <button type="button" role="menuitem" onClick={() => { setOpenHeaderMenu(null); onFesihBelgesi(s.id); }}>
                      Fesih Belgesi
                    </button>
                  )}
                  <div className="ot-dropdown-sep" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setOpenHeaderMenu(null); onWhatsAppPlan(s.id, studentFullName); }}
                  >
                    WhatsApp · Ödeme Planı
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setOpenHeaderMenu(null); onWhatsAppSozlesme(s.id, studentFullName); }}
                  >
                    WhatsApp · Sözleşme
                  </button>
                </div>
              )}
            </div>

            {/* Durum geçişleri */}
            {(mevcutGecisler.length > 0 || s.durum === "taslak") && (
              <div className="ot-dropdown">
                <button
                  type="button"
                  className="ot-ghost"
                  aria-expanded={openHeaderMenu === "durum"}
                  onClick={() => setOpenHeaderMenu((m) => (m === "durum" ? null : "durum"))}
                >
                  Durum ▾
                </button>
                {openHeaderMenu === "durum" && (
                  <div className="ot-dropdown-menu" role="menu">
                    {mevcutGecisler.map((g) => (
                      <button
                        key={g.durum}
                        type="button"
                        role="menuitem"
                        className={g.durum === "feshedilmis" || g.durum === "iptal" ? "is-danger" : ""}
                        onClick={() => { setOpenHeaderMenu(null); onStatusChange(s.id, g.durum); }}
                      >
                        {g.label}
                      </button>
                    ))}
                    {s.durum === "taslak" && (
                      <button
                        type="button"
                        role="menuitem"
                        className="is-danger"
                        onClick={() => { setOpenHeaderMenu(null); onDelete(s.id); }}
                      >
                        Taslağı Sil
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Fesih / Dondurma / İptal Durum Bandı */}
      {s.durum === "feshedilmis" && (
        <div className="ot-fesih-banner" data-testid="fesih-ozet-bandi">
          <div className="ot-fesih-banner-main">
            <div className="ot-fesih-banner-title">
              Sözleşme Feshedildi
              {fesihSummary?.fesih_tarihi && <span> · {formatDate(fesihSummary.fesih_tarihi)}</span>}
              {fesihSummary?.fesih_nedeni_display && <span> · {fesihSummary.fesih_nedeni_display}</span>}
            </div>
            {fesihSummary ? (
              <div className="ot-fesih-banner-metrics">
                <span>Kullanılan: <strong>{formatCurrency(fesihSummary.kullanilan_tutar)}</strong></span>
                {fesihSummary.kesinti_tutari > 0 && (
                  <span>Kesinti: <strong>{formatCurrency(fesihSummary.kesinti_tutari)}</strong></span>
                )}
                {fesihSummary.ceza_tutari > 0 && (
                  <span>Ceza: <strong>{formatCurrency(fesihSummary.ceza_tutari)}</strong></span>
                )}
                <span>
                  İade: <strong>{formatCurrency(fesihSummary.iade_tutari)}</strong>
                  {" "}({fesihSummary.iade_yapildi_mi ? "Ödendi" : "Bekliyor"})
                </span>
                {fesihSummary.iptal_edilen_taksit_sayisi > 0 && (
                  <span>İptal edilen taksit: <strong>{fesihSummary.iptal_edilen_taksit_sayisi}</strong></span>
                )}
              </div>
            ) : (
              <div className="ot-fesih-banner-metrics">
                Bu sözleşme fesih işlemi ile kapatılmıştır. Detaylar için Fesih Belgesi’ni açabilirsiniz.
              </div>
            )}
          </div>
          <button type="button" className="ot-fesih-btn" onClick={() => onFesihBelgesi(s.id)}>
            Fesih Belgesini Aç
          </button>
        </div>
      )}

      {s.durum === "dondurulmus" && (
        <div className="ot-status-banner is-warning">
          <span>Bu sözleşme dondurulmuş durumda. Taksit tahsilatı için önce aktifleştirin.</span>
        </div>
      )}

      {/* 4 Odaklı Finans Kartı */}
      <div className="ot-kpi-grid" data-testid="sozlesme-kpi-grid">
        <div className="ot-kpi-card">
          <div className="ot-kpi-label">Net Sözleşme</div>
          <div className="ot-kpi-value">{formatCurrency(s.net_tutar)}</div>
          <div className="ot-kpi-sub">
            Brüt {formatCurrency(s.brut_tutar)}
            {s.toplam_indirim_tutari > 0 && (
              <> · <span className="is-discount">İndirim -{formatCurrency(s.toplam_indirim_tutari)}</span></>
            )}
          </div>
        </div>

        <div className="ot-kpi-card">
          <div className="ot-kpi-label">
            <span>Toplam Ödenen</span>
            <span className="ot-kpi-pct">%{Math.round(s.odeme_yuzdesi)}</span>
          </div>
          <div className="ot-kpi-value is-success">{formatCurrency(s.toplam_odenen)}</div>
          <div className="ot-kpi-progress">
            <div
              className="ot-kpi-progress-fill"
              style={{ width: `${Math.min(Math.max(s.odeme_yuzdesi, 0), 100)}%` }}
            />
          </div>
        </div>

        <div className="ot-kpi-card">
          <div className="ot-kpi-label">
            {s.durum === "feshedilmis" ? "Fesih Sonrası Durum" : "Kalan Borç"}
          </div>
          {s.durum === "feshedilmis" ? (
            <>
              <div className="ot-kpi-value is-muted">
                {fesihSummary ? formatCurrency(fesihSummary.iade_tutari) : "Kapalı"}
              </div>
              <div className="ot-kpi-sub">
                {fesihSummary
                  ? (fesihSummary.iade_tutari > 0
                    ? `İade tutarı (${fesihSummary.iade_yapildi_mi ? "ödendi" : "bekliyor"})`
                    : "İade edilecek bakiye yok")
                  : "Fesih ile kapatıldı"}
              </div>
            </>
          ) : (
            <>
              <div className={`ot-kpi-value${s.kalan_borc <= 0 ? " is-success" : ""}`}>
                {formatCurrency(s.kalan_borc)}
              </div>
              <div className="ot-kpi-sub">
                {s.kalan_borc <= 0
                  ? "Tüm borç kapandı"
                  : `${(s.taksitler || []).filter((t) => t.kalan_tutar > 0 && t.durum !== "iptal").length} açık taksit`}
              </div>
            </>
          )}
        </div>

        <div className={`ot-kpi-card${gecikenTutar > 0 ? " is-danger-card" : ""}`}>
          <div className="ot-kpi-label">Gecikmiş</div>
          <div className={`ot-kpi-value${gecikenTutar > 0 ? " is-danger" : " is-muted"}`}>
            {formatCurrency(gecikenTutar)}
          </div>
          <div className="ot-kpi-sub">
            {gecikenTaksitler.length > 0
              ? `${gecikenTaksitler.length} geciken taksit`
              : "Geciken taksit yok"}
          </div>
        </div>
      </div>

      {/* Modern Pill Sub-tabs */}
      <div className="ot-pill-tabs" role="tablist" aria-label="Sözleşme bölümleri">
        {subTabs.map((tab) => {
          const active = subTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(tab.key)}
              className={`ot-pill-tab${active ? " is-active" : ""}`}
            >
              <span className="ot-pill-tab-icon" aria-hidden="true">{tab.icon}</span>
              <span>{tab.label}</span>
              {typeof tab.count === "number" && (
                <span className={`ot-pill-tab-count${active ? " is-active" : ""}`}>{tab.count}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Sub-tab content */}
      <div className="ot-tab-shell">
        <div key={subTab} className="ot-tab-panel" role="tabpanel">
          {subTab === "genel" && (
            <GenelSubTab
              sozlesme={s}
              sonNot={parsedNotlar[0] || null}
              notlarCount={notlarCount}
              phoneCopied={phoneCopied}
              onCopyPhone={handleCopyVeliPhone}
              onGoToNotes={() => setSubTab("notlar")}
              onWhatsAppPlan={() => onWhatsAppPlan(s.id, studentFullName)}
              onStatusRevert={onStatusRevert}
            />
          )}
          {subTab === "kalemler" && (
            <KalemlerSubTab
              sozlesme={s}
              onAddClick={() => { fetchKalemTurleri(); setShowKalemDrawer(true); }}
              onRemoveClick={setRemoveKalemId}
            />
          )}
          {subTab === "odeme-plani" && (
            <OdemePlaniSubTab
              sozlesme={s}
              odemeYontemleri={odemeYontemleri}
              onTahsilatStart={onTahsilatStart}
              onOdemePlani={onOdemePlani}
              onRefresh={onKalemChanged}
              onWhatsAppPlan={() => onWhatsAppPlan(
                s.id,
                s.ogrenci ? `${s.ogrenci.ad} ${s.ogrenci.soyad}`.trim() : undefined,
              )}
            />
          )}
          {subTab === "tahsilatlar" && (
            <TahsilatlarSubTab
              sozlesme={s}
              onTahsilatCancel={onTahsilatCancel}
              onMakbuz={onMakbuz}
              onFatura={onFatura}
              onWhatsAppMakbuz={(id) => onWhatsAppMakbuz(
                id,
                s.ogrenci ? `${s.ogrenci.ad} ${s.ogrenci.soyad}`.trim() : undefined,
              )}
            />
          )}
          {subTab === "notlar" && (
            <NotlarSubTab sozlesme={s} onSaved={onKalemChanged} />
          )}
          {subTab === "belgeler" && (
            <BelgelerSubTab
              sozlesme={s}
              onSozlesmeBelgesi={onSozlesmeBelgesi}
              onOdemePlani={onOdemePlani}
              onFesihBelgesi={onFesihBelgesi}
              onMakbuz={onMakbuz}
              onWhatsAppPlan={() => onWhatsAppPlan(
                s.id,
                s.ogrenci ? `${s.ogrenci.ad} ${s.ogrenci.soyad}`.trim() : undefined,
              )}
              onWhatsAppSozlesme={() => onWhatsAppSozlesme(
                s.id,
                s.ogrenci ? `${s.ogrenci.ad} ${s.ogrenci.soyad}`.trim() : undefined,
              )}
              onWhatsAppMakbuz={(id) => onWhatsAppMakbuz(
                id,
                s.ogrenci ? `${s.ogrenci.ad} ${s.ogrenci.soyad}`.trim() : undefined,
              )}
            />
          )}
        </div>
      </div>

      {/* ─── Kalem Ekleme Drawer ─────────────────────── */}
      {showKalemDrawer && (
        <>
          <div className="odeme-drawer-overlay" onClick={() => setShowKalemDrawer(false)} />
          <div className="odeme-drawer">
            <div className="odeme-drawer-header">
              <h3>📦 Kalem Ekle</h3>
              <button className="odeme-drawer-close" onClick={() => setShowKalemDrawer(false)}>✕</button>
            </div>
            <div className="odeme-drawer-body">
              <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
                <div className="odeme-form-group">
                  <label className="odeme-form-label">Kalem Türü *</label>
                  <select className="odeme-form-control" value={seciliKalemTuru} onChange={(e) => handleKalemTuruChange(e.target.value)}>
                    <option value="">Seçin...</option>
                    {kalemTurleri.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>

                {seciliKalemTuru && (
                  <>
                    {kalemFiltre?.sinif_seviyesi_ad && (
                      <div style={{ fontSize: 13, color: "var(--text-muted)", padding: "8px 12px", background: "#f0f9ff", borderRadius: 8, border: "1px solid #bae6fd" }}>
                        {kalemFiltre.sinif_seviyesi_ad}
                        {kalemFiltre.alan_ad ? ` • ${kalemFiltre.alan_ad}` : ""} sınıf seviyesine uygun paketler listeleniyor.
                      </div>
                    )}
                    {kalemFiltreUyarisi && (
                      <div className="odeme-warning" style={{ marginBottom: 0 }}>
                        <div className="odeme-warning-title">{kalemFiltreUyarisi}</div>
                      </div>
                    )}
                    {seciliKalemTuru === "grup_dersi" && mevcutGrupDersi && (
                      <div className="odeme-warning" style={{ marginBottom: 0 }}>
                        <div className="odeme-warning-title">Mevcut grup dersi: {mevcutGrupDersi.kalem_adi}</div>
                        <p style={{ margin: "6px 0 0", fontSize: 13 }}>
                          Aynı anda yalnızca bir grup dersi olabilir. Yeni seçim mevcut paketin yerini alır.
                        </p>
                      </div>
                    )}
                    {seciliKalemTuru === "deneme" && mevcutDeneme && (
                      <div className="odeme-warning" style={{ marginBottom: 0 }}>
                        <div className="odeme-warning-title">Mevcut deneme: {mevcutDeneme.kalem_adi}</div>
                        <p style={{ margin: "6px 0 0", fontSize: 13 }}>
                          Aynı anda yalnızca bir deneme paketi olabilir.
                          {mevcutDeneme.ucretsiz
                            ? " Mevcut paket ücretsiz; farklı bir paket seçerseniz yeni paket de ücretsiz kaydedilir."
                            : " Mevcut paket ücretli; farklı bir paket seçerseniz değiştirme onayı istenir ve yeni paket fiyatı uygulanır."}
                        </p>
                      </div>
                    )}
                    {seciliKalemTuru === "deneme" && mevcutDeneme && seciliKalemId && seciliKalemId !== mevcutDeneme.kalem_id && (
                      <div className="odeme-warning" style={{ marginBottom: 0, borderColor: "#f59e0b", background: "#fffbeb" }}>
                        <div className="odeme-warning-title" style={{ color: "#b45309" }}>Deneme paketi değişecek</div>
                        <p style={{ margin: "6px 0 0", fontSize: 13 }}>
                          {mevcutDeneme.ucretsiz
                            ? "Seçtiğiniz paket mevcut ücretsiz denemenin yerine ücretsiz olarak geçecek."
                            : "Seçtiğiniz paket mevcut ücretli denemenin yerine geçecek; kaydetmeden önce onay istenecek."}
                        </p>
                      </div>
                    )}
                    {seciliKalemTuru === "ozel_ders" && (
                      <div style={{ fontSize: 13, color: "var(--text-muted)", padding: "8px 12px", background: "#f8fafc", borderRadius: 8 }}>
                        Özel derslerde sınır yoktur; öğrenci sahip olmadığı özel ders paketlerini ekleyebilir (grup dersi ile birlikte de alınabilir).
                      </div>
                    )}
                  <div className="odeme-form-group">
                    <label className="odeme-form-label">Paket / Hizmet Seçimi *</label>
                    {kalemLoading ? (
                      <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)" }}>Yükleniyor...</div>
                    ) : kalemSecenekleri.length === 0 ? (
                      <div className="odeme-warning" style={{ marginBottom: 0 }}>
                        <div className="odeme-warning-title">Bu türde aktif paket/hizmet bulunamadı</div>
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 250, overflowY: "auto" }}>
                        {kalemSecenekleri.map((k) => {
                          const isOzelDersMulti = seciliKalemTuru === "ozel_ders";
                          const isSelected = isOzelDersMulti
                            ? seciliKalemIds.has(k.id)
                            : seciliKalemId === k.id;
                          return (
                          <div
                            key={k.id}
                            onClick={() => {
                              if (isOzelDersMulti) {
                                setSeciliKalemIds((prev) => {
                                  const next = new Set(prev);
                                  next.has(k.id) ? next.delete(k.id) : next.add(k.id);
                                  return next;
                                });
                              } else {
                                setSeciliKalemId(k.id);
                              }
                            }}
                            className={`odeme-kalem-card ${isSelected ? "selected" : ""}`}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                {isOzelDersMulti && (
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    readOnly
                                    style={{ accentColor: "var(--primary)" }}
                                  />
                                )}
                                <span style={{ fontWeight: 600, fontSize: 13 }}>{k.ad}</span>
                              </div>
                              <span style={{ fontWeight: 700, color: "var(--primary)", fontSize: 13 }}>{formatCurrency(k.fiyat)}</span>
                            </div>
                            <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                              KDV: %{k.kdv_orani} • KDV Dahil: {formatCurrency(k.kdv_dahil_fiyat)}
                              {k.kod && ` • Kod: ${k.kod}`}
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  </>
                )}

                {/* İndirim */}
                {(() => {
                  const activeKalemId = seciliKalemTuru === "ozel_ders"
                    ? (seciliKalemIds.size > 0 ? Array.from(seciliKalemIds)[0] : null)
                    : seciliKalemId;
                  if (!activeKalemId) return null;
                  const secenek = kalemSecenekleri.find(k => k.id === activeKalemId);
                  if (!secenek) return null;
                  const kdvDahil = secenek.kdv_dahil_fiyat;
                  const ucretsizDeneme =
                    seciliKalemTuru === "deneme" &&
                    !!mevcutDeneme?.ucretsiz &&
                    mevcutDeneme.kalem_id !== activeKalemId;

                  if (ucretsizDeneme) {
                    return (
                      <div className="odeme-form-group">
                        <div style={{ padding: "12px 14px", background: "#ecfdf5", borderRadius: 8, border: "1px solid #a7f3d0", fontSize: 13 }}>
                          <strong>Ücretsiz deneme korunacak:</strong> Yeni paket katalog fiyatı {formatCurrency(kdvDahil)} olsa da sözleşmeye <strong>₺0</strong> olarak eklenecek.
                        </div>
                      </div>
                    );
                  }

                  const handleOranChange = (val: string) => {
                    setKalemIndirimOrani(val);
                    setIndirimMode("oran");
                    const oran = parseFloat(val) || 0;
                    const net = kdvDahil * (1 - oran / 100);
                    setKalemNetFiyat(net > 0 ? net.toFixed(2) : "0");
                  };

                  const handleNetChange = (val: string) => {
                    setKalemNetFiyat(val);
                    setIndirimMode("net");
                    const net = parseFloat(val) || 0;
                    if (kdvDahil > 0) {
                      const oran = ((1 - net / kdvDahil) * 100);
                      setKalemIndirimOrani(oran >= 0 ? oran.toFixed(2) : "0");
                    }
                  };

                  return (
                    <div className="odeme-form-group">
                      {seciliKalemTuru === "ozel_ders" && seciliKalemIds.size > 1 && (
                        <div style={{ marginBottom: 8, fontSize: 12, color: "var(--text-muted)" }}>
                          {seciliKalemIds.size} özel ders seçildi — aynı indirim tüm seçili paketlere uygulanır.
                        </div>
                      )}
                      <label className="odeme-form-label">İndirim Hesaplama</label>
                      <div className="odeme-mode-switch">
                        <button type="button" className={`odeme-mode-btn ${indirimMode === "oran" ? "active" : ""}`} onClick={() => setIndirimMode("oran")}>% Oran Gir</button>
                        <button type="button" className={`odeme-mode-btn ${indirimMode === "net" ? "active" : ""}`} onClick={() => setIndirimMode("net")}>Net Fiyat Gir</button>
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                        <div>
                          <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>İndirim Oranı (%)</label>
                          <input
                            className="odeme-form-control"
                            type="number" min="0" max="100" step="0.01"
                            value={kalemIndirimOrani}
                            onChange={(e) => handleOranChange(e.target.value)}
                            style={{ borderColor: indirimMode === "oran" ? "var(--primary)" : undefined, background: indirimMode === "oran" ? "#f0f7ff" : undefined }}
                          />
                        </div>
                        <div>
                          <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>Hedef Net Fiyat (₺)</label>
                          <input
                            className="odeme-form-control"
                            type="number" min="0" max={kdvDahil} step="0.01"
                            value={kalemNetFiyat}
                            onChange={(e) => handleNetChange(e.target.value)}
                            style={{ borderColor: indirimMode === "net" ? "var(--primary)" : undefined, background: indirimMode === "net" ? "#f0f7ff" : undefined }}
                          />
                        </div>
                      </div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 6 }}>
                        {indirimMode === "oran"
                          ? `KDV dahil ${formatCurrency(kdvDahil)} üzerinden %${kalemIndirimOrani} indirim`
                          : `KDV dahil ${formatCurrency(kdvDahil)} → Hedef: ${formatCurrency(parseFloat(kalemNetFiyat) || 0)} (%${kalemIndirimOrani} indirim)`
                        }
                      </div>
                    </div>
                  );
                })()}

                {/* Özet */}
                {(() => {
                  const activeKalemId = seciliKalemTuru === "ozel_ders"
                    ? (seciliKalemIds.size > 0 ? Array.from(seciliKalemIds)[0] : null)
                    : seciliKalemId;
                  if (!activeKalemId) return null;
                  const secenek = kalemSecenekleri.find(k => k.id === activeKalemId);
                  if (!secenek) return null;
                  const ind = parseFloat(kalemIndirimOrani) || 0;
                  const indTutar = indirimMode === "net"
                    ? Math.max(0, secenek.kdv_dahil_fiyat - (parseFloat(kalemNetFiyat) || 0))
                    : secenek.kdv_dahil_fiyat * ind / 100;
                  const net = secenek.kdv_dahil_fiyat - indTutar;
                  return (
                    <div className="odeme-preview">
                      <div className="odeme-preview-title">Kalem Özeti</div>
                      <div className="odeme-preview-grid" style={{ fontSize: 13 }}>
                        <span style={{ color: "var(--text-muted)" }}>Brüt:</span>
                        <span style={{ textAlign: "right", fontWeight: 600 }}>{formatCurrency(secenek.fiyat)}</span>
                        <span style={{ color: "var(--text-muted)" }}>KDV ({secenek.kdv_orani}%):</span>
                        <span style={{ textAlign: "right" }}>{formatCurrency(secenek.kdv_tutari)}</span>
                        <span style={{ color: "var(--text-muted)" }}>KDV Dahil:</span>
                        <span style={{ textAlign: "right" }}>{formatCurrency(secenek.kdv_dahil_fiyat)}</span>
                        {ind > 0 && <>
                          <span style={{ color: "#dc2626" }}>İndirim ({ind}%):</span>
                          <span style={{ textAlign: "right", color: "#dc2626" }}>-{formatCurrency(indTutar)}</span>
                        </>}
                        <span style={{ fontWeight: 700, borderTop: "1px solid var(--border-color)", paddingTop: 6 }}>Net Tutar:</span>
                        <span style={{ textAlign: "right", fontWeight: 700, color: "var(--primary)", borderTop: "1px solid var(--border-color)", paddingTop: 6 }}>{formatCurrency(net)}</span>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
            <div className="odeme-drawer-footer">
              <button className="btn-modern btn-secondary" style={{ flex: 1 }} onClick={() => setShowKalemDrawer(false)}>İptal</button>
              <button
                className="btn-modern btn-primary"
                style={{ flex: 1 }}
                onClick={() => handleKalemEkle()}
                disabled={kalemSaving || (seciliKalemTuru === "ozel_ders" ? seciliKalemIds.size === 0 : !seciliKalemId)}
              >{kalemSaving ? "Ekleniyor..." : "Kalem Ekle"}</button>
            </div>
          </div>
        </>
      )}

      {/* Kalem Çıkarma Modal */}
      {removeKalemId && (() => {
        const targetKalem = s.kalemler?.find((k) => k.id === removeKalemId);
        return (
          <>
            <div className="odeme-modal-overlay" onClick={() => setRemoveKalemId(null)} />
            <div className="odeme-modal odeme-modal-sm" role="dialog" aria-modal="true" aria-labelledby="kalem-cikar-title">
              <h3 id="kalem-cikar-title" style={{ color: "#dc2626" }}>⚠️ Kalem Çıkar</h3>
              <p style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 16, lineHeight: 1.6 }}>
                {targetKalem ? (
                  <>
                    <strong>{targetKalem.kalem_adi}</strong> kalemini sözleşmeden çıkarmak istediğinize emin misiniz?
                  </>
                ) : (
                  <>Bu kalemi sözleşmeden çıkarmak istediğinize emin misiniz?</>
                )}{" "}
                Sözleşme tutarı, taksit planı ve bu kaleme bağlı hizmet erişimleri (koçluk, kütüphane, deneme vb.) otomatik güncellenecektir.
              </p>
              <div style={{ display: "flex", gap: 12 }}>
                <button className="btn-modern btn-secondary" style={{ flex: 1 }} onClick={() => setRemoveKalemId(null)}>Vazgeç</button>
                <button
                  className="btn-modern"
                  style={{ flex: 1, background: "#dc2626", color: "#fff" }}
                  onClick={() => handleKalemCikar(removeKalemId)}
                  disabled={removeSaving}
                >{removeSaving ? "Çıkarılıyor..." : "Çıkar"}</button>
              </div>
            </div>
          </>
        );
      })()}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// SUB-TAB COMPONENTS
// ═══════════════════════════════════════════════════════════════

// ─── NOTLAR ─────────────────────────────────────────────────

function NotlarSubTab({
  sozlesme: s,
  onSaved,
}: {
  sozlesme: Sozlesme;
  onSaved: () => void;
}) {
  const { user } = useAuth();
  const createdByName =
    [user?.first_name, user?.last_name].filter(Boolean).join(" ").trim()
    || user?.username
    || undefined;

  const [notes, setNotes] = useState<SozlesmeNot[]>(() =>
    parseNotlarJson(s.notlar_json, s.notlar),
  );
  /** Düzenlenen mevcut not id'si; yeni ekleme için "__new__" */
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SozlesmeNot | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setNotes(parseNotlarJson(s.notlar_json, s.notlar));
    setActiveId(null);
    setDraft(null);
    setError(null);
  }, [s.id, s.notlar_json, s.notlar]);

  const upcoming = notes
    .filter((n) => n.soz_verilen_tarih)
    .map((n) => n.soz_verilen_tarih as string)
    .sort();

  const persist = async (next: SozlesmeNot[]) => {
    setSaving(true);
    setError(null);
    try {
      const payload = serializeNotlarForApi(next, { forceKurumIci: true });
      const res = await fetchWithTimeout(
        `${API_BASE}/sozlesmeler/${s.id}/update/`,
        {
          method: "PUT",
          headers: postHeaders(),
          credentials: "include",
          body: JSON.stringify(payload),
        },
        45_000,
      );
      if (!res.ok) {
        let errBody: unknown = null;
        try {
          errBody = await res.json();
        } catch {
          /* ignore */
        }
        setError(extractApiError(errBody, res, "Not kaydedilemedi."));
        return false;
      }
      setNotes(parseNotlarJson(payload.notlar_json));
      setActiveId(null);
      setDraft(null);
      onSaved();
      return true;
    } catch {
      setError("Not kaydedilemedi.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const startAdd = () => {
    const blank = createEmptyNote({
      tip: "odeme_gorusmesi",
      created_by_name: createdByName,
    });
    blank.veli_ile_paylas = false;
    setActiveId("__new__");
    setDraft(blank);
    setError(null);
  };

  const startEdit = (note: SozlesmeNot) => {
    setActiveId(note.id);
    setDraft({ ...note, veli_ile_paylas: false });
    setError(null);
  };

  const cancelForm = () => {
    setActiveId(null);
    setDraft(null);
    setError(null);
  };

  const saveDraft = async () => {
    if (!draft) return;
    const text = draft.text.trim();
    if (!text) {
      setError("Not metni zorunludur.");
      return;
    }
    const saved: SozlesmeNot = {
      ...draft,
      text,
      veli_ile_paylas: false,
      tip: draft.tip || "odeme_gorusmesi",
    };
    const next =
      activeId === "__new__"
        ? [...notes, saved]
        : notes.map((n) => (n.id === saved.id ? saved : n));
    await persist(next);
  };

  const deleteNote = async (id: string) => {
    if (!window.confirm("Bu not silinsin mi?")) return;
    setDeletingId(id);
    try {
      await persist(notes.filter((n) => n.id !== id));
    } finally {
      setDeletingId(null);
    }
  };

  const formOpen = !!draft && activeId != null;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <div>
          <h4 style={{ margin: "0 0 4px", fontSize: 15, fontWeight: 700 }}>Tahsilat & sözleşme notları</h4>
          <p style={{ margin: 0, fontSize: 13, color: "#64748b" }}>
            Her not ayrı düzenlenir / silinir. Tüm notlar yalnızca kurum içidir.
          </p>
          {upcoming[0] && (
            <div
              style={{
                marginTop: 10,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "4px 10px",
                borderRadius: 8,
                background: "#fff7ed",
                border: "1px solid #fed7aa",
                fontSize: 12,
                fontWeight: 600,
                color: "#c2410c",
              }}
            >
              En yakın söz: {formatNoteDate(upcoming[0])}
            </div>
          )}
        </div>
        {!formOpen && (
          <button type="button" className="btn-modern btn-primary" onClick={startAdd} disabled={saving}>
            + Not Ekle
          </button>
        )}
      </div>

      {error && (
        <div style={{ marginBottom: 12, padding: "8px 12px", borderRadius: 8, background: "#fef2f2", color: "#b91c1c", fontSize: 13 }}>
          {error}
        </div>
      )}

      {formOpen && draft && (
        <div
          style={{
            marginBottom: 14,
            padding: 14,
            borderRadius: 10,
            border: "1px solid #bfdbfe",
            background: "#eff6ff",
          }}
        >
          <strong style={{ display: "block", fontSize: 13, marginBottom: 10, color: "#1e40af" }}>
            {activeId === "__new__" ? "Yeni not" : "Notu düzenle"}
          </strong>
          <textarea
            value={draft.text}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            rows={3}
            placeholder="Örn: Veli ile görüşüldü, 20 Ağustos’ta EFT ile ödeyecekler…"
            style={{
              width: "100%",
              padding: "10px 12px",
              borderRadius: 8,
              border: "1px solid #e2e8f0",
              fontSize: 14,
              resize: "vertical",
              marginBottom: 10,
            }}
          />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: 12, color: "#64748b", marginBottom: 4 }}>
                Söz verilen ödeme tarihi
              </label>
              <input
                type="date"
                value={draft.soz_verilen_tarih || ""}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    soz_verilen_tarih: e.target.value || null,
                    tip: draft.tip || "odeme_gorusmesi",
                  })
                }
                style={{
                  width: "100%",
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid #e2e8f0",
                  fontSize: 13,
                }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, color: "#64748b", marginBottom: 4 }}>Tip</label>
              <select
                value={draft.tip || "odeme_gorusmesi"}
                onChange={(e) => setDraft({ ...draft, tip: e.target.value as SozlesmeNotTip })}
                style={{
                  width: "100%",
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid #e2e8f0",
                  fontSize: 13,
                }}
              >
                <option value="odeme_gorusmesi">Ödeme görüşmesi</option>
                <option value="genel">Genel not</option>
              </select>
            </div>
          </div>
          <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 12 }}>Kurum içi — veli/PDF’de görünmez</div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="btn-modern btn-secondary" onClick={cancelForm} disabled={saving}>
              Vazgeç
            </button>
            <button type="button" className="btn-modern btn-primary" onClick={saveDraft} disabled={saving}>
              {saving ? "Kaydediliyor…" : "Kaydet"}
            </button>
          </div>
        </div>
      )}

      {notes.length === 0 && !formOpen ? (
        <p style={{ margin: 0, fontSize: 13, color: "#94a3b8" }}>
          Henüz not yok. İstediğiniz kadar not ekleyebilirsiniz.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {notes.map((note) => {
            const isEditingThis = activeId === note.id;
            if (isEditingThis) return null;
            return (
              <div
                key={note.id}
                style={{
                  padding: "12px 14px",
                  borderRadius: 10,
                  border: "1px solid #e2e8f0",
                  background: note.tip === "odeme_gorusmesi" ? "#fffbeb" : "#f8fafc",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 13, color: "#334155" }}>
                    {note.tip === "odeme_gorusmesi" ? "Ödeme görüşmesi" : "Not"}
                  </strong>
                  <span style={{ fontSize: 11, color: "#94a3b8" }}>
                    {[formatNoteDate(note.created_at), note.created_by_name].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: "#0f172a", whiteSpace: "pre-wrap" }}>{note.text}</div>
                {note.soz_verilen_tarih && (
                  <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: "#c2410c" }}>
                    Söz verilen ödeme: {formatNoteDate(note.soz_verilen_tarih)}
                  </div>
                )}
                <div style={{ marginTop: 10, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, color: "#94a3b8", marginRight: "auto" }}>Kurum içi</span>
                  <button
                    type="button"
                    className="btn-modern btn-secondary"
                    style={{ padding: "4px 10px", fontSize: 12 }}
                    disabled={formOpen || saving || deletingId === note.id}
                    onClick={() => startEdit(note)}
                  >
                    Düzenle
                  </button>
                  <button
                    type="button"
                    className="btn-modern"
                    style={{ padding: "4px 10px", fontSize: 12, color: "#dc2626", borderColor: "#fecaca" }}
                    disabled={formOpen || saving || deletingId === note.id}
                    onClick={() => deleteNote(note.id)}
                  >
                    {deletingId === note.id ? "Siliniyor…" : "Sil"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── GENEL BİLGİLER ─────────────────────────────────────────

function GenelSubTab({
  sozlesme: s,
  sonNot,
  notlarCount,
  phoneCopied,
  onCopyPhone,
  onGoToNotes,
  onWhatsAppPlan,
  onStatusRevert,
}: {
  sozlesme: Sozlesme;
  sonNot: SozlesmeNot | null;
  notlarCount: number;
  phoneCopied: boolean;
  onCopyPhone: (tel?: string) => void;
  onGoToNotes: () => void;
  onWhatsAppPlan: () => void;
  onStatusRevert?: (sozlesmeId: number) => void;
}) {
  const [showAllHistory, setShowAllHistory] = useState(false);

  const InfoRow = ({ label, value, highlight }: { label: string; value: React.ReactNode; highlight?: boolean }) => (
    <div className="odeme-info-row">
      <span className="odeme-info-label">{label}</span>
      <span className={`odeme-info-value ${highlight ? "highlight" : ""}`}>{value}</span>
    </div>
  );

  // KDV gösterim tutarlılığı: brüt zaten KDV dahil tutardır.
  // Sözleşme oranı %0 ama kalemlerden KDV toplanmışsa "Kalem bazlı KDV" olarak açıkça belirt.
  const kdvLabel =
    s.kdv_orani > 0
      ? `KDV (%${s.kdv_orani})`
      : s.kdv_tutari > 0
        ? "KDV (Kalem bazlı)"
        : "KDV";

  const gecmisList = s.gecmis || [];
  const visibleHistory = showAllHistory ? gecmisList : gecmisList.slice(0, 6);

  return (
    <div className="ot-genel-wrap">
      <div className="ot-genel-grid">
        {/* 1. Sözleşme Bilgileri */}
        <section className="ot-genel-card">
          <h4 className="ot-genel-title">Sözleşme Bilgileri</h4>
          <InfoRow label="Sözleşme No" value={s.sozlesme_no} highlight />
          <InfoRow label="Eğitim Türü" value={egitimTuruLabel[s.egitim_turu || ""] || s.egitim_turu || "—"} />
          <InfoRow label="Ödeme Türü" value={odemeTuruLabel[s.odeme_turu] || s.odeme_turu} />
          <InfoRow label="Taksit Periyodu" value={taksitPeriyoduLabel[s.taksit_periyodu || ""] || s.taksit_periyodu || "—"} />
          <InfoRow label="Taksit Sayısı" value={s.taksit_sayisi} />
          <InfoRow label="Başlangıç Tarihi" value={formatDate(s.baslangic_tarihi || null)} />
          <InfoRow label="Bitiş Tarihi" value={formatDate(s.bitis_tarihi || null)} />
          <InfoRow label="İlk Ödeme Tarihi" value={formatDate(s.ilk_odeme_tarihi || null)} />
          <InfoRow label="Oluşturma Tarihi" value={formatDate(s.olusturma_tarihi)} />
          {s.versiyon && s.versiyon > 1 && (
            <InfoRow label="Versiyon" value={`v${s.versiyon} (${formatDate(s.revizyon_tarihi || null)})`} />
          )}
        </section>

        {/* 2. Mali Özet */}
        <section className="ot-genel-card">
          <h4 className="ot-genel-title">Mali Özet</h4>
          <InfoRow label="Brüt Tutar (KDV Dahil)" value={formatCurrency(s.brut_tutar)} />
          {(s.kdv_tutari > 0 || s.kdv_orani > 0) && (
            <InfoRow label={kdvLabel} value={formatCurrency(s.kdv_tutari)} />
          )}
          <InfoRow
            label="Toplam İndirim"
            value={
              <span style={{ color: s.toplam_indirim_tutari > 0 ? "#dc2626" : "inherit" }}>
                {s.toplam_indirim_tutari > 0 ? `-${formatCurrency(s.toplam_indirim_tutari)}` : formatCurrency(0)}
              </span>
            }
          />
          <InfoRow label="Net Sözleşme Tutarı" value={formatCurrency(s.net_tutar)} highlight />
          <InfoRow
            label="Toplam Ödenen"
            value={<span style={{ color: "#059669" }}>{formatCurrency(s.toplam_odenen)}</span>}
          />
          {s.durum !== "feshedilmis" && (
            <InfoRow label="Kalan Borç" value={formatCurrency(s.kalan_borc)} highlight />
          )}
          {s.odeme_yontemi && <InfoRow label="Varsayılan Ödeme Yöntemi" value={s.odeme_yontemi.ad} />}
          {s.mali_hesap && <InfoRow label="Mali Hesap" value={s.mali_hesap.ad} />}
        </section>

        {/* 3. Veli & İletişim */}
        <section className="ot-genel-card">
          <h4 className="ot-genel-title">Veli & İletişim</h4>
          {s.veli ? (
            <>
              <InfoRow label="Veli Adı" value={s.veli.tam_ad || "—"} highlight />
              {s.veli.veli_turu && <InfoRow label="Yakınlık" value={s.veli.veli_turu} />}
              <InfoRow label="Telefon" value={s.veli.telefon || "Kayıtlı değil"} />
              {s.veli.email && <InfoRow label="E-posta" value={s.veli.email} />}
              <div className="ot-veli-actions">
                {s.veli.telefon && (
                  <>
                    <button
                      type="button"
                      className="ot-mini-btn"
                      onClick={() => onCopyPhone(s.veli?.telefon)}
                    >
                      {phoneCopied ? "Kopyalandı" : "Telefonu Kopyala"}
                    </button>
                    <a
                      href={`tel:${s.veli.telefon.replace(/\s/g, "")}`}
                      className="ot-mini-btn"
                    >
                      Ara
                    </a>
                  </>
                )}
                <button
                  type="button"
                  className="ot-mini-btn is-whatsapp"
                  onClick={onWhatsAppPlan}
                >
                  WhatsApp Plan Gönder
                </button>
              </div>
            </>
          ) : (
            <p className="ot-empty-note">Bu sözleşmeye tanımlı veli bilgisi yok.</p>
          )}
        </section>

        {/* 4. Hukuki & Notlar */}
        <section className="ot-genel-card">
          <h4 className="ot-genel-title">Hukuki Bilgiler & Notlar</h4>
          <InfoRow
            label="Muacceliyet Durumu"
            value={
              <span className={`badge-modern ${s.muacceliyet_durumu ? "danger" : "success"}`} style={{ fontSize: 11, padding: "2px 8px" }}>
                {s.muacceliyet_durumu ? "Aktif" : "Pasif"}
              </span>
            }
          />
          <InfoRow label="Cayma Süresi" value={`${s.cayma_suresi || 14} gün`} />
          {s.yetkili_personel && <InfoRow label="Yetkili Personel" value={s.yetkili_personel} />}

          <div className="ot-note-shortcut">
            <div className="ot-note-shortcut-head">
              <span>Kurum İçi Notlar ({notlarCount})</span>
              <button type="button" className="ot-link-btn" onClick={onGoToNotes}>
                {notlarCount > 0 ? "Tümünü gör →" : "Not ekle →"}
              </button>
            </div>
            {sonNot ? (
              <p className="ot-note-shortcut-text">
                {sonNot.text}
                {sonNot.created_at && <span> · {formatNoteDate(sonNot.created_at)}</span>}
              </p>
            ) : (
              <p className="ot-note-shortcut-empty">Henüz tahsilat veya takip notu eklenmemiş.</p>
            )}
          </div>
        </section>
      </div>

      {/* İndirimler */}
      {s.indirimler && s.indirimler.length > 0 && (
        <section className="ot-genel-card">
          <h4 className="ot-genel-title">Uygulanan İndirimler ({s.indirimler.length})</h4>
          <div className="ot-scroll">
            <table className="table-modern">
              <thead>
                <tr>
                  <th>İndirim Türü</th>
                  <th style={{ textAlign: "right" }}>Oran (%)</th>
                  <th style={{ textAlign: "right" }}>Tutar</th>
                  <th style={{ textAlign: "center" }}>Onay</th>
                  <th>Açıklama</th>
                </tr>
              </thead>
              <tbody>
                {s.indirimler.map((ind) => (
                  <tr key={ind.id}>
                    <td>{ind.indirim_turu?.ad || "—"}</td>
                    <td style={{ textAlign: "right" }}>%{ind.oran}</td>
                    <td style={{ textAlign: "right", fontWeight: 600, color: "#dc2626" }}>-{formatCurrency(ind.tutar)}</td>
                    <td style={{ textAlign: "center" }}>
                      <span className={`badge-modern ${ind.onay_durumu === "onaylandi" ? "success" : ind.onay_durumu === "reddedildi" ? "danger" : "warning"}`}>
                        {ind.onay_durumu === "onaylandi" ? "Onaylandı" : ind.onay_durumu === "reddedildi" ? "Reddedildi" : "Beklemede"}
                      </span>
                    </td>
                    <td>{ind.aciklama || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* İşlem Geçmişi */}
      {gecmisList.length > 0 && (
        <section className="ot-genel-card" data-testid="sozlesme-islem-gecmisi">
          <div className="ot-genel-title-row">
            <h4 className="ot-genel-title">İşlem Geçmişi ({gecmisList.length})</h4>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {onStatusRevert && gecmisList.some((g) => g.islem_turu === "durum_degisikligi") && (
                <button
                  type="button"
                  className="ot-mini-btn"
                  onClick={() => onStatusRevert(s.id)}
                >
                  Son Durumu Geri Al
                </button>
              )}
              {gecmisList.length > 6 && (
                <button
                  type="button"
                  className="ot-link-btn"
                  onClick={() => setShowAllHistory((v) => !v)}
                >
                  {showAllHistory ? "Daha az göster" : `Tümünü göster (${gecmisList.length})`}
                </button>
              )}
            </div>
          </div>
          <ol className="ot-timeline">
            {visibleHistory.map((g) => (
              <li key={g.id} className="ot-timeline-item">
                <span className="ot-timeline-dot" aria-hidden="true" />
                <div className="ot-timeline-body">
                  <div className="ot-timeline-top">
                    <span className="ot-timeline-badge">
                      {g.islem_turu_label || gecmisIslemTuruText(g.islem_turu)}
                    </span>
                    <span className="ot-timeline-meta">
                      {islemYapanText(g.islem_yapan)}
                      {g.islem_tarihi && <> · {formatDate(g.islem_tarihi)}</>}
                    </span>
                  </div>
                  {g.aciklama && <p className="ot-timeline-desc">{g.aciklama}</p>}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

// ─── KALEMLER SUB-TAB ───────────────────────────────────────

function KalemlerSubTab({ sozlesme: s, onAddClick, onRemoveClick }: { sozlesme: Sozlesme; onAddClick: () => void; onRemoveClick: (id: number) => void }) {
  const canEdit = s.durum === "taslak" || s.durum === "aktif";
  const kalemler = s.kalemler || [];
  const toplamBrut = kalemler.reduce((t, k) => t + (k.brut_tutar || 0), 0);
  const toplamIndirim = kalemler.reduce((t, k) => t + (k.indirim_tutari || 0), 0);
  const toplamNet = kalemler.reduce((t, k) => t + (k.net_tutar || 0), 0);

  return (
    <div className="ot-sub-stack">
      <div className="ot-sub-head">
        <div>
          <h4 className="ot-sub-title">Sözleşme Kalemleri</h4>
          <p className="ot-sub-desc">Sözleşmeye dahil edilen eğitim paketi ve ek hizmetler</p>
        </div>
        {canEdit && (
          <button type="button" className="btn-modern btn-primary" onClick={onAddClick}>
            <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
            </svg>
            Kalem Ekle
          </button>
        )}
      </div>

      {kalemler.length > 0 && (
        <div className="ot-summary-strip">
          <div className="ot-summary-chip">
            <span>Kalem Sayısı</span>
            <strong>{kalemler.length}</strong>
          </div>
          <div className="ot-summary-chip">
            <span>Toplam Brüt</span>
            <strong>{formatCurrency(toplamBrut)}</strong>
          </div>
          {toplamIndirim > 0 && (
            <div className="ot-summary-chip is-danger">
              <span>Kalem İndirimi</span>
              <strong>-{formatCurrency(toplamIndirim)}</strong>
            </div>
          )}
          <div className="ot-summary-chip is-accent">
            <span>Toplam Net</span>
            <strong>{formatCurrency(toplamNet)}</strong>
          </div>
        </div>
      )}

      {kalemler.length === 0 ? (
        <div className="ot-modern-empty">
          <div className="ot-modern-empty-icon" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
            </svg>
          </div>
          <h4>Henüz kalem eklenmemiş</h4>
          <p>Sözleşmeye paket veya ek hizmet eklemek için yukarıdaki butonu kullanabilirsiniz.</p>
        </div>
      ) : (
        <div className="ot-table-card">
          <div className="ot-scroll">
            <table className="table-modern">
              <thead>
                <tr>
                  <th>Kalem Adı</th>
                  <th>Tür</th>
                  <th style={{ textAlign: "right" }}>Brüt</th>
                  <th style={{ textAlign: "right" }}>KDV</th>
                  <th style={{ textAlign: "right" }}>İndirim</th>
                  <th style={{ textAlign: "right" }}>Net</th>
                  {canEdit && <th style={{ textAlign: "center", width: 64 }}>İşlem</th>}
                </tr>
              </thead>
              <tbody>
                {kalemler.map((k) => (
                  <tr key={k.id}>
                    <td style={{ fontWeight: 600, color: "#0f172a" }}>{k.kalem_adi}</td>
                    <td><span className="badge-modern primary">{kalemTuruLabel[k.kalem_turu] || k.kalem_turu}</span></td>
                    <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatCurrency(k.brut_tutar)}</td>
                    <td style={{ textAlign: "right", color: "#64748b", fontVariantNumeric: "tabular-nums" }}>
                      {formatCurrency(k.kdv_tutari)} <span style={{ fontSize: 11 }}>(%{k.kdv_orani})</span>
                    </td>
                    <td style={{ textAlign: "right", color: k.indirim_tutari > 0 ? "#dc2626" : "#94a3b8", fontVariantNumeric: "tabular-nums" }}>
                      {k.indirim_tutari > 0 ? `-${formatCurrency(k.indirim_tutari)} (%${k.indirim_orani})` : "—"}
                    </td>
                    <td style={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{formatCurrency(k.net_tutar)}</td>
                    {canEdit && (
                      <td style={{ textAlign: "center" }}>
                        <button type="button" className="row-action-btn danger" title="Kalemi çıkar" onClick={() => onRemoveClick(k.id)}>
                          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── ÖDEME PLANI SUB-TAB ────────────────────────────────────

function OdemePlaniSubTab({
  sozlesme: s, odemeYontemleri, onTahsilatStart, onOdemePlani, onRefresh, onWhatsAppPlan,
}: {
  sozlesme: Sozlesme; odemeYontemleri: OdemeYontemi[];
  onTahsilatStart: (form: TahsilatFormData) => void;
  onOdemePlani: (id: number) => void;
  onRefresh: () => void;
  onWhatsAppPlan: () => void;
}) {
  const [showCreator, setShowCreator] = useState(false);
  const [taksitSayisi, setTaksitSayisi] = useState(String(s.taksit_sayisi || 1));
  const [ilkOdeme, setIlkOdeme] = useState(s.ilk_odeme_tarihi || "");
  const [periyot, setPeriyot] = useState(s.taksit_periyodu || "aylik");
  const [pesinat, setPesinat] = useState("");
  const [taksitPlanDirty, setTaksitPlanDirty] = useState(false);
  const [manuelRows, setManuelRows] = useState<ManuelTaksitRow[]>([{ tutar: "", vade_tarihi: "" }]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [editingTaksitId, setEditingTaksitId] = useState<number | null>(null);
  const [editTutar, setEditTutar] = useState("");
  const [editVade, setEditVade] = useState("");
  const [editYontem, setEditYontem] = useState("");

  const canEdit = s.durum === "taslak" || s.durum === "aktif";
  const isAktif = s.durum === "aktif";
  const isCekSenetSozlesme = s.odeme_turu === "cek_senet";

  const taksitler = s.taksitler || [];
  const odenmisTaksitler = taksitler.filter(t => t.durum === "odendi" || t.durum === "kismi_odendi");
  const toplamOdenmis = odenmisTaksitler.reduce((sum, t) => sum + t.odenen_tutar, 0);
  const pesinatTutar = parseFloat(pesinat) || 0;
  const kalanTutar = s.net_tutar - (isAktif ? toplamOdenmis : pesinatTutar);
  const hedefTutar = s.net_tutar;
  const korunanOdeme = isAktif && odenmisTaksitler.length > 0;
  const taksitSayisiInt = parseInt(taksitSayisi, 10) || 1;
  const effectivePesinat = korunanOdeme ? 0 : pesinatTutar;

  const contractYontemId = s.odeme_yontemi_id || s.odeme_yontemi?.id || "";
  const defaultCekYontemId = useMemo(() => {
    if (!isCekSenetSozlesme) return "" as number | "";
    const cekYontemleri = odemeYontemleri.filter(isCekSenetYontemTip);
    return cekYontemleri.length === 1 ? cekYontemleri[0].id : "";
  }, [isCekSenetSozlesme, odemeYontemleri]);
  const defaultRowYontemId = isCekSenetSozlesme ? defaultCekYontemId : contractYontemId;

  const manuelRowsRef = useRef(manuelRows);
  manuelRowsRef.current = manuelRows;

  const rebuildEqualPlan = useCallback(
    (count: number) => {
      if (hedefTutar <= 0 || !ilkOdeme) return;
      const safeCount = clampTaksitSayisi(count);
      const newRows = buildEqualTaksitRows(hedefTutar, effectivePesinat, safeCount, ilkOdeme, periyot, {
        preserveFrom: manuelRowsRef.current,
        defaultOdemeYontemiId: defaultRowYontemId,
      });
      setManuelRows((prev) => (taksitRowsEqual(prev, newRows) ? prev : newRows));
    },
    [hedefTutar, effectivePesinat, ilkOdeme, periyot, defaultRowYontemId],
  );

  const applyTaksitSayisi = useCallback(
    (raw: number) => {
      const safeCount = clampTaksitSayisi(raw);
      setTaksitSayisi(String(safeCount));
      setTaksitPlanDirty(false);
      rebuildEqualPlan(safeCount);
    },
    [rebuildEqualPlan],
  );

  useEffect(() => {
    if (!showCreator || taksitPlanDirty || hedefTutar <= 0 || !ilkOdeme) return;
    rebuildEqualPlan(taksitSayisiInt);
  }, [showCreator, taksitPlanDirty, hedefTutar, effectivePesinat, taksitSayisiInt, ilkOdeme, periyot, rebuildEqualPlan]);

  const handleManuelDateChange = (index: number, value: string) => {
    setTaksitPlanDirty(true);
    const rows = [...manuelRows];
    rows[index].vade_tarihi = value;
    for (let i = index + 1; i < rows.length; i++) {
      rows[i].vade_tarihi = addMonths(value, i - index);
    }
    setManuelRows(rows);
  };

  const handleManuelTutarChange = (index: number, value: string) => {
    setTaksitPlanDirty(true);
    const rows = [...manuelRows];
    rows[index].tutar = value;
    setManuelRows(spreadTaksitAmountsFromIndex(rows, index, hedefTutar));
  };

  const manuelToplam = manuelRows.reduce((sum, r) => sum + (parseFloat(r.tutar) || 0), 0);
  const validRows = manuelRows.filter(r => r.tutar && r.vade_tarihi);
  const isEqualPlan = rowsMatchEqualPlan(validRows, hedefTutar, effectivePesinat, taksitSayisiInt, ilkOdeme, periyot);

  const handleSave = async () => {
    setSaveError("");
    if (!ilkOdeme) {
      setSaveError("İlk vade tarihi zorunludur.");
      return;
    }
    if (validRows.length === 0) {
      setSaveError("En az bir taksit için tutar ve vade tarihi girin.");
      return;
    }
    if (Math.abs(manuelToplam - hedefTutar) >= 1) {
      setSaveError(`Plan toplamı (${formatCurrency(manuelToplam)}) hedef tutarla (${formatCurrency(hedefTutar)}) uyuşmuyor.`);
      return;
    }

    let yontem: string;
    if (isEqualPlan) {
      yontem = "esit";
    } else {
      yontem = "manuel";
    }

    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        yontem,
        taksit_sayisi: taksitSayisiInt,
        ilk_odeme_tarihi: ilkOdeme,
        periyot,
      };
      if (yontem === "esit") {
        body.pesinat = effectivePesinat;
      } else if (yontem === "manuel" || yontem === "kalani_bol") {
        body.taksitler = validRows.map(r => ({
          tutar: parseFloat(r.tutar),
          vade_tarihi: r.vade_tarihi,
          ...((r.odeme_yontemi_id || defaultRowYontemId)
            ? { odeme_yontemi_id: Number(r.odeme_yontemi_id || defaultRowYontemId) }
            : {}),
        }));
      }

      const oyPlan = buildTaksitOdemeYontemleri(
        validRows.map((r) => ({
          odeme_yontemi_id: r.odeme_yontemi_id || defaultRowYontemId || "",
        })),
      );
      if (oyPlan.length) {
        body.taksit_odeme_yontemleri = oyPlan;
      }

      const res = await fetch(`${API_BASE}/sozlesmeler/${s.id}/taksit-plani/`, {
        method: "POST",
        headers: postHeaders(),
        credentials: "include",
        body: JSON.stringify(body),
      });

      if (res.ok) {
        setShowCreator(false);
        setSaveError("");
        setTaksitPlanDirty(false);
        onRefresh();
      } else {
        const err = await res.json().catch(() => null);
        setSaveError(extractApiError(err, res, "Taksit planı oluşturulamadı"));
      }
    } catch {
      setSaveError("Bağlantı hatası. Lütfen tekrar deneyin.");
    }
    setSaving(false);
  };

  const handleTaksitEdit = async (taksitId: number) => {
    try {
      const res = await fetch(`${API_BASE}/taksitler/${taksitId}/update/`, {
        method: "PUT",
        headers: postHeaders(),
        credentials: "include",
        body: JSON.stringify({
          tutar: parseFloat(editTutar),
          vade_tarihi: editVade,
          odeme_yontemi_id: editYontem ? Number(editYontem) : null,
        }),
      });
      if (res.ok) {
        setEditingTaksitId(null);
        onRefresh();
      } else {
        const err = await res.json();
        alert(err.error || "Taksit güncellenemedi");
      }
    } catch { alert("Bağlantı hatası"); }
  };

  const yontemLabel = (id?: number | null, ad?: string | null) => {
    if (id) {
      const y = odemeYontemleri.find(o => o.id === id);
      if (y) return y.ad;
    }
    if (ad) return ad;
    if (!id) return "—";
    return `#${id}`;
  };
  const isCekSenetYontem = (id?: number | null, tip?: string | null) => {
    if (isCekSenetYontemTip({ tip: tip || "" })) return true;
    if (!id) return false;
    const y = odemeYontemleri.find(o => o.id === id);
    return isCekSenetYontemTip(y);
  };
  const cekSenetYontemVar = odemeYontemleri.some((oy) => isCekSenetYontemTip(oy));

  const planSaveDisabled = saving || !ilkOdeme || validRows.length === 0 || Math.abs(manuelToplam - hedefTutar) >= 1;

  return (
    <div>
      {/* Finans Özeti */}
      <div className="odeme-stats ot-stats-5">
        {[
          { label: "Brüt Tutar", value: formatCurrency(s.brut_tutar), color: "var(--text-color)" },
          { label: "Toplam İndirim", value: `-${formatCurrency(s.toplam_indirim_tutari)}`, color: "#dc2626" },
          { label: "Net Sözleşme", value: formatCurrency(s.net_tutar), color: "var(--primary)" },
          { label: "Toplam Ödenen", value: formatCurrency(toplamOdenmis), color: "#059669" },
          { label: "Kalan Tutar", value: formatCurrency(s.net_tutar - toplamOdenmis), color: (s.net_tutar - toplamOdenmis) > 0 ? "#d97706" : "#059669" },
        ].map((c, i) => (
          <div key={i} className="odeme-stat">
            <div className="odeme-stat-label">{c.label}</div>
            <div className="odeme-stat-value" style={{ color: c.color, fontSize: 16 }}>{c.value}</div>
          </div>
        ))}
      </div>

      {/* Header */}
      <div className="ot-plan-bar">
        <h4>Taksit Planı</h4>
        <div className="ot-plan-actions">
          {canEdit && (
            <button
              className={`btn-modern ${showCreator ? "" : "btn-primary"}`}
              style={showCreator ? { background: "#dc2626", color: "#fff" } : {}}
              onClick={() => {
                if (!showCreator && taksitler.length > 0) {
                  setManuelRows(taksitler.map((t) => ({
                    tutar: String(t.tutar),
                    vade_tarihi: (t.vade_tarihi || "").slice(0, 10),
                    ...(t.odeme_yontemi_id ? { odeme_yontemi_id: t.odeme_yontemi_id } : {}),
                  })));
                  setTaksitSayisi(String(taksitler.length));
                  setTaksitPlanDirty(korunanOdeme);
                }
                setShowCreator(!showCreator);
              }}
            >
              {showCreator ? "Kapat" : "Taksit Planı Oluştur"}
            </button>
          )}
          <button type="button" className="ot-mini-btn" onClick={() => onOdemePlani(s.id)}>Planı Yazdır</button>
          <button
            type="button"
            className="ot-mini-btn is-whatsapp"
            onClick={(e) => { e.stopPropagation(); onWhatsAppPlan(); }}
          >
            WhatsApp Gönder
          </button>
        </div>
      </div>

      {/* Taksit Planı Oluşturucu */}
      {showCreator && (
        <div className="odeme-creator" style={{ borderRadius: 12, border: "1px solid #e5e7eb", padding: 20, marginBottom: 20, background: "#fff" }}>
          {korunanOdeme && (
            <div className="odeme-warning" style={{ marginBottom: 16, padding: 12, borderRadius: 8, background: "#fffbeb", border: "1px solid #fde68a" }}>
              <div className="odeme-warning-title" style={{ fontWeight: 700, color: "#92400e" }}>
                {odenmisTaksitler.length} taksitte {formatCurrency(toplamOdenmis)} tahsilat var
              </div>
              <div className="odeme-warning-text" style={{ fontSize: 13, color: "#78350f", marginTop: 4 }}>
                Alınan para silinmez. Taksit tutarını ödenenin altına indirirseniz fark sonraki taksitlere yazılır.
                Örnek: 25.000 ₺ tahsil edilip taksit 15.000 ₺ yapılırsa 15.000 ₺ bu taksitte kalır, 10.000 ₺ sonraki taksitten düşülür.
                Kalan borç: {formatCurrency(kalanTutar)}.
              </div>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, marginBottom: 16 }}>
            {[
              { label: "Net Sözleşme", value: formatCurrency(hedefTutar), color: "var(--primary)" },
              { label: "Peşinat", value: !korunanOdeme && pesinatTutar > 0 ? formatCurrency(pesinatTutar) : "-", color: "#059669" },
              { label: "Taksitlenecek", value: formatCurrency(Math.max(0, hedefTutar - effectivePesinat)), color: "#d97706" },
            ].map((c, i) => (
              <div key={i} style={{ padding: "12px 14px", borderRadius: 8, background: "#f9fafb", border: "1px solid #e5e7eb" }}>
                <div style={{ fontSize: 11, color: "#6b7280", marginBottom: 3 }}>{c.label}</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: c.color }}>{c.value}</div>
              </div>
            ))}
          </div>

          {!korunanOdeme && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 16, padding: 14, borderRadius: 10, background: "#f9fafb", border: "1px solid #e5e7eb" }}>
              <div className="odeme-form-group">
                <label className="odeme-form-label">Peşinat (₺) <span style={{ color: "#9ca3af", fontWeight: 400 }}>opsiyonel</span></label>
                <input className="odeme-form-control" type="number" min="0" step="1000" value={pesinat}
                  onChange={e => { setPesinat(e.target.value); setTaksitPlanDirty(false); }} placeholder="0" />
              </div>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, marginBottom: 12 }}>
            <div className="odeme-form-group">
              <label className="odeme-form-label">Taksit Sayısı {effectivePesinat > 0 && !korunanOdeme && <span style={{ color: "#9ca3af" }}>(peşinat dahil)</span>}</label>
              <input className="odeme-form-control" type="number" min="1" max="48" value={taksitSayisi}
                onChange={e => applyTaksitSayisi(parseInt(e.target.value, 10) || 1)} />
            </div>
            <div className="odeme-form-group">
              <label className="odeme-form-label">İlk Vade</label>
              <input className="odeme-form-control" type="date" value={ilkOdeme}
                onChange={e => { setIlkOdeme(e.target.value); setTaksitPlanDirty(false); }} />
            </div>
            <div className="odeme-form-group">
              <label className="odeme-form-label">Periyot</label>
              <select className="odeme-form-control" value={periyot}
                onChange={e => { setPeriyot(e.target.value); setTaksitPlanDirty(false); }}>
                {Object.entries(taksitPeriyoduLabel).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div className="odeme-form-group" style={{ display: "flex", alignItems: "flex-end" }}>
              <button type="button" className="btn-modern btn-secondary" style={{ width: "100%" }}
                onClick={() => applyTaksitSayisi(taksitSayisiInt)}>
                ↻ Eşit Böl
              </button>
            </div>
          </div>

          <div style={{ fontSize: 12, color: "#64748b", marginBottom: 12 }}>
            Taksit sayısı girildiğinde plan otomatik oluşur. Satırları düzenlerseniz manuel plan olarak kaydedilir.
            Bir taksiti çek veya senet seçerseniz çek/senet sayfasında görünür.
            {isCekSenetSozlesme && !cekSenetYontemVar && (
              <span style={{ display: "block", marginTop: 6, color: "#b45309" }}>
                Çek/senet seçmek için önce Finans → Tanımlar → Ödeme Yöntemleri&apos;nden tipi Çek veya Senet olan bir yöntem tanımlayın (mali hesap gerekmez).
              </span>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: 16, borderRadius: 12, background: "#fafafa", border: "1px solid #e5e7eb" }}>
            <div style={{ display: "grid", gridTemplateColumns: "40px 1fr 1fr minmax(140px, 1fr) 40px", gap: 8, fontSize: 11, fontWeight: 600, color: "#6b7280" }}>
              <span>#</span><span>Tutar (₺)</span><span>Vade Tarihi</span>
              <span>Ödeme Yöntemi</span>
              <span></span>
            </div>
            {manuelRows.map((row, i) => (
              <div key={i} style={{ display: "grid", gridTemplateColumns: "40px 1fr 1fr minmax(140px, 1fr) 40px", gap: 8, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: "#6b7280" }}>{i + 1}</span>
                <input className="odeme-form-control" type="number" min="0" step="1" value={row.tutar}
                  onChange={e => handleManuelTutarChange(i, e.target.value)} placeholder="Tutar" />
                <input className="odeme-form-control" type="date" value={row.vade_tarihi}
                  onChange={e => handleManuelDateChange(i, e.target.value)} />
                <select
                  className="odeme-form-control"
                  value={row.odeme_yontemi_id || defaultRowYontemId || ""}
                  onChange={(e) => {
                    const rows = [...manuelRows];
                    rows[i].odeme_yontemi_id = e.target.value ? Number(e.target.value) : "";
                    setManuelRows(rows);
                    setTaksitPlanDirty(true);
                  }}
                >
                  <option value="">Seçiniz...</option>
                  {odemeYontemleri.map((oy) => (
                    <option key={oy.id} value={oy.id}>
                      {oy.ad}{isCekSenetYontemTip(oy) ? " (çek/senet)" : ""}
                    </option>
                  ))}
                </select>
                <button type="button" onClick={() => {
                  if (manuelRows.length <= 1) return;
                  applyTaksitSayisi(taksitSayisiInt - 1);
                }}
                  disabled={manuelRows.length <= 1}
                  style={{ border: "none", background: "none", cursor: "pointer", color: "#dc2626", fontSize: 16, opacity: manuelRows.length <= 1 ? 0.3 : 1 }}>✕</button>
              </div>
            ))}
            <button type="button" onClick={() => applyTaksitSayisi(taksitSayisiInt + 1)}
              className="btn-modern btn-secondary" style={{ justifyContent: "center", border: "1px dashed var(--border-color)" }}>
              + Taksit Ekle
            </button>
            <div className="odeme-preview" style={{ background: Math.abs(manuelToplam - hedefTutar) < 1 ? "#ecfdf5" : "#fef2f2", borderColor: Math.abs(manuelToplam - hedefTutar) < 1 ? "#bbf7d0" : "#fecaca" }}>
              <div className="odeme-preview-grid">
                <span>Plan Toplamı:</span><span style={{ fontWeight: 700, textAlign: "right" }}>{formatCurrency(manuelToplam)}</span>
                <span>Hedef:</span><span style={{ fontWeight: 700, textAlign: "right" }}>{formatCurrency(hedefTutar)}</span>
              </div>
              {Math.abs(manuelToplam - hedefTutar) >= 1 && (
                <div style={{ fontSize: 11, color: "#dc2626", marginTop: 4 }}>⚠️ Fark: {formatCurrency(Math.abs(manuelToplam - hedefTutar))}</div>
              )}
            </div>
          </div>

          {/* Kaydet */}
          {saveError && (
            <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 8, background: "#fef2f2", border: "1px solid #fecaca", color: "#dc2626", fontSize: 13 }}>
              {saveError}
            </div>
          )}
          <div style={{ display: "flex", gap: 10, marginTop: 16, justifyContent: "flex-end" }}>
            <button className="btn-modern btn-secondary" onClick={() => { setShowCreator(false); setSaveError(""); }}>Vazgeç</button>
            <button
              className="btn-modern btn-primary"
              onClick={handleSave}
              disabled={planSaveDisabled}
            >{saving ? "Oluşturuluyor..." : "✅ Planı Oluştur"}</button>
          </div>
        </div>
      )}

      {/* Taksit Tablosu */}
      {!taksitler || taksitler.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">📅</div>
          <h4>Taksit planı oluşturulmamış</h4>
          <p>{canEdit ? "Yukarıdaki \"Taksit Planı Oluştur\" butonunu kullanın" : ""}</p>
        </div>
      ) : (
        <div className="ot-scroll">
        <table className="table-modern">
          <thead>
            <tr>
              <th style={{ width: 50 }}>#</th>
              <th>Vade Tarihi</th>
              <th style={{ textAlign: "right" }}>Tutar</th>
              <th style={{ textAlign: "right" }}>Ödenen</th>
              <th style={{ textAlign: "right" }}>Kalan</th>
              <th>Ödeme Yöntemi</th>
              <th style={{ textAlign: "center" }}>Durum</th>
              <th style={{ textAlign: "center", width: 140 }}>İşlem</th>
            </tr>
          </thead>
          <tbody>
            {taksitler.map((t) => {
              const gecikmisMi = t.durum === "beklemede" && isCalendarDateBeforeToday(t.vade_tarihi);
              const editable = canEdit && (t.durum === "beklemede" || t.durum === "gecikti");
              const isEditing = editingTaksitId === t.id;

              return (
                <tr key={t.id} className={gecikmisMi ? "odeme-taksit-gecikmi" : t.durum === "odendi" ? "odeme-taksit-odendi" : ""}>
                  <td style={{ fontWeight: 700, color: "var(--text-muted)" }}>{t.taksit_no}</td>
                  <td>
                    {isEditing ? (
                      <input className="odeme-form-control" type="date" value={editVade} onChange={e => setEditVade(e.target.value)} style={{ width: 140, padding: "4px 8px" }} />
                    ) : (
                      <>
                        {formatDate(t.vade_tarihi)}
                        {gecikmisMi && <span className="badge-modern danger" style={{ marginLeft: 6, fontSize: 10, padding: "2px 6px" }}>GECİKMİŞ</span>}
                      </>
                    )}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {isEditing ? (
                      <input className="odeme-form-control" type="number" step="0.01" value={editTutar} onChange={e => setEditTutar(e.target.value)} style={{ width: 100, padding: "4px 8px", textAlign: "right" }} />
                    ) : (
                      <span style={{ fontWeight: 600 }}>{formatCurrency(t.tutar)}</span>
                    )}
                  </td>
                  <td style={{ textAlign: "right", color: "#059669" }}>{formatCurrency(t.odenen_tutar)}</td>
                  <td style={{ textAlign: "right", fontWeight: 600, color: t.kalan_tutar > 0 ? "#dc2626" : "#059669" }}>{formatCurrency(t.kalan_tutar)}</td>
                  <td>
                    {isEditing ? (
                      <select
                        className="odeme-form-control"
                        value={editYontem}
                        onChange={(e) => setEditYontem(e.target.value)}
                        style={{ minWidth: 120, padding: "4px 8px" }}
                      >
                        <option value="">Seçiniz...</option>
                        {odemeYontemleri.map((oy) => (
                          <option key={oy.id} value={oy.id}>
                            {oy.ad}{isCekSenetYontemTip(oy) ? " (çek/senet)" : ""}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <>
                        {yontemLabel(t.odeme_yontemi_id || contractYontemId || null, t.odeme_yontemi?.ad)}
                        {isCekSenetYontem(t.odeme_yontemi_id, t.odeme_yontemi?.tip) && (
                          <div style={{ fontSize: 10, color: "#64748b" }}>Çek/senet sayfasında görünür</div>
                        )}
                      </>
                    )}
                  </td>
                  <td style={{ textAlign: "center" }}>
                    <DurumBadgeModern durum={gecikmisMi ? "gecikti" : t.durum} map={taksitDurumLabel} />
                  </td>
                  <td style={{ textAlign: "center" }}>
                    <div style={{ display: "flex", gap: 4, justifyContent: "center" }}>
                      {isEditing ? (
                        <>
                          <button className="btn-modern btn-success" style={{ padding: "3px 10px", fontSize: 11 }} onClick={() => handleTaksitEdit(t.id)}>✓</button>
                          <button className="btn-modern btn-secondary" style={{ padding: "3px 10px", fontSize: 11 }} onClick={() => setEditingTaksitId(null)}>✕</button>
                        </>
                      ) : (
                        <>
                          {editable && (
                            <button
                              className="row-action-btn"
                              onClick={() => {
                                setEditingTaksitId(t.id);
                                setEditTutar(String(t.tutar));
                                setEditVade(t.vade_tarihi || "");
                                setEditYontem(String(t.odeme_yontemi_id || contractYontemId || ""));
                              }}
                              title="Düzenle"
                            >
                              <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                              </svg>
                            </button>
                          )}
                          {t.kalan_tutar > 0 && s.durum === "aktif" && !isCekSenetYontem(t.odeme_yontemi_id, t.odeme_yontemi?.tip) && (
                            <button
                              className="btn-modern btn-success"
                              style={{ padding: "3px 10px", fontSize: 11 }}
                              onClick={() => onTahsilatStart({
                                sozlesme_id: String(s.id),
                                taksit_id: String(t.id),
                                odeme_yontemi_id: t.odeme_yontemi_id
                                  ? String(t.odeme_yontemi_id)
                                  : s.odeme_yontemi_id
                                    ? String(s.odeme_yontemi_id)
                                    : s.odeme_yontemi?.id
                                      ? String(s.odeme_yontemi.id)
                                      : "",
                                mali_hesap_id: s.mali_hesap_id
                                  ? String(s.mali_hesap_id)
                                  : s.mali_hesap?.id
                                    ? String(s.mali_hesap.id)
                                    : "",
                                tutar: String(t.kalan_tutar),
                                tahsilat_tarihi: new Date().toISOString().slice(0, 10),
                                referans_no: "",
                                aciklama: "",
                              })}
                            >Tahsil Et</button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr style={{ background: "linear-gradient(135deg, #f8f9fb 0%, #f1f4f9 100%)" }}>
              <td colSpan={2} style={{ textAlign: "right", fontWeight: 700, padding: "14px 20px" }}>Toplam:</td>
              <td style={{ textAlign: "right", fontWeight: 700, padding: "14px 20px" }}>{formatCurrency(taksitler.reduce((s, t) => s + t.tutar, 0))}</td>
              <td style={{ textAlign: "right", fontWeight: 700, color: "#059669", padding: "14px 20px" }}>{formatCurrency(taksitler.reduce((s, t) => s + t.odenen_tutar, 0))}</td>
              <td style={{ textAlign: "right", fontWeight: 700, color: "#dc2626", padding: "14px 20px" }}>{formatCurrency(taksitler.reduce((s, t) => s + t.kalan_tutar, 0))}</td>
              <td colSpan={3} style={{ padding: "14px 20px" }}></td>
            </tr>
          </tfoot>
        </table>
        </div>
      )}
    </div>
  );
}

// ─── TAHSİLATLAR SUB-TAB ───────────────────────────────────

function TahsilatlarSubTab({
  sozlesme: s, onTahsilatCancel, onMakbuz, onFatura, onWhatsAppMakbuz,
}: {
  sozlesme: Sozlesme;
  onTahsilatCancel: (id: number) => void;
  onMakbuz: (id: number) => void;
  onFatura: (id: number) => void;
  onWhatsAppMakbuz: (tahsilatId: number) => void;
}) {
  const tahsilatlar = s.tahsilatlar || [];
  const aktifler = tahsilatlar.filter((t) => t.durum === "aktif" && t.tahsilat_turu !== "iade");
  const aktifToplam = aktifler.reduce((sum, t) => sum + (t.tutar || 0), 0);
  const iptaller = tahsilatlar.filter((t) => t.durum === "iptal_edildi");

  return (
    <div className="ot-sub-stack">
      <div className="ot-sub-head">
        <div>
          <h4 className="ot-sub-title">Tahsilat Geçmişi</h4>
          <p className="ot-sub-desc">Sözleşmeye ait tüm ödemeler, makbuzlar ve e-belge işlemleri</p>
        </div>
      </div>

      {tahsilatlar.length > 0 && (
        <div className="ot-summary-strip">
          <div className="ot-summary-chip is-success">
            <span>Aktif Tahsilat</span>
            <strong>{formatCurrency(aktifToplam)}</strong>
          </div>
          <div className="ot-summary-chip">
            <span>İşlem Adedi</span>
            <strong>{aktifler.length}</strong>
          </div>
          {iptaller.length > 0 && (
            <div className="ot-summary-chip is-danger">
              <span>İptal Edilen</span>
              <strong>{iptaller.length}</strong>
            </div>
          )}
        </div>
      )}

      {tahsilatlar.length === 0 ? (
        <div className="ot-modern-empty">
          <div className="ot-modern-empty-icon" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
            </svg>
          </div>
          <h4>Henüz tahsilat kaydı yok</h4>
          <p>Üstteki Tahsilat Al butonundan veya Ödeme Planı sekmesinden ödeme alabilirsiniz.</p>
        </div>
      ) : (
        <div className="ot-table-card">
          <div className="ot-scroll">
            <table className="table-modern">
              <thead>
                <tr>
                  <th>Tarih</th>
                  <th style={{ textAlign: "center" }}>Taksit</th>
                  <th style={{ textAlign: "right" }}>Tutar</th>
                  <th>Tür</th>
                  <th>Ödeme Yöntemi</th>
                  <th>Referans</th>
                  <th style={{ textAlign: "center" }}>Durum</th>
                  <th style={{ textAlign: "center" }}>İşlem</th>
                </tr>
              </thead>
              <tbody>
                {tahsilatlar.map((th) => (
                  <tr key={th.id} style={{ opacity: th.durum === "iptal_edildi" ? 0.55 : 1 }}>
                    <td style={{ whiteSpace: "nowrap" }}>{formatDate(th.tahsilat_tarihi)}</td>
                    <td style={{ textAlign: "center", fontWeight: 600 }}>
                      {th.dagitim && th.dagitim.length > 1
                        ? th.dagitim.map((d: any) => `#${d.taksit_no}`).join(", ")
                        : th.dagitim && th.dagitim.length === 1
                          ? `#${th.dagitim[0].taksit_no}`
                          : th.taksit_no ? `#${th.taksit_no}` : "—"
                      }
                    </td>
                    <td style={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{formatCurrency(th.tutar)}</td>
                    <td><span className="badge-modern primary" style={{ fontSize: 11 }}>{tahsilatTuruLabel[th.tahsilat_turu] || th.tahsilat_turu}</span></td>
                    <td>{th.odeme_yontemi?.ad || "—"}</td>
                    <td style={{ fontSize: 12, color: "#64748b" }}>{th.referans_no || "—"}</td>
                    <td style={{ textAlign: "center" }}>
                      <DurumBadgeModern durum={th.durum} map={tahsilatDurumLabel} />
                    </td>
                    <td style={{ textAlign: "center" }}>
                      <div style={{ display: "flex", gap: 4, justifyContent: "center" }}>
                        {th.durum === "aktif" && th.tahsilat_turu !== "iade" && (
                          <FaturaRowButton
                            taslak={th.e_belge?.durum === "uyumsoft_taslak"}
                            onClick={() => onFatura(th.id)}
                          />
                        )}
                        <button type="button" className="row-action-btn" onClick={() => onMakbuz(th.id)} title="Makbuz">
                          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                          </svg>
                        </button>
                        {th.durum === "aktif" && (
                          <button
                            type="button"
                            className="row-action-btn"
                            onClick={() => onWhatsAppMakbuz(th.id)}
                            title="WhatsApp"
                            style={{ color: "#16a34a" }}
                          >
                            <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24">
                              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
                              <path d="M12 0C5.373 0 0 5.373 0 12c0 2.625.846 5.059 2.284 7.034L.789 23.492a.75.75 0 00.917.917l4.458-1.495A11.95 11.95 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.75a9.714 9.714 0 01-4.95-1.35l-.355-.21-3.131 1.05 1.05-3.131-.21-.355A9.714 9.714 0 012.25 12C2.25 6.615 6.615 2.25 12 2.25S21.75 6.615 21.75 12 17.385 21.75 12 21.75z" />
                            </svg>
                          </button>
                        )}
                        {th.durum === "aktif" && (
                          <button type="button" className="row-action-btn danger" onClick={() => onTahsilatCancel(th.id)} title="İptal Et">
                            <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── BELGELER SUB-TAB ───────────────────────────────────────

function BelgelerSubTab({
  sozlesme: s, onSozlesmeBelgesi, onOdemePlani, onFesihBelgesi, onMakbuz,
  onWhatsAppPlan, onWhatsAppSozlesme, onWhatsAppMakbuz,
}: {
  sozlesme: Sozlesme;
  onSozlesmeBelgesi: (id: number) => void;
  onOdemePlani: (id: number) => void;
  onFesihBelgesi: (id: number) => void;
  onMakbuz: (tahsilatId: number) => void;
  onWhatsAppPlan: () => void;
  onWhatsAppSozlesme: () => void;
  onWhatsAppMakbuz: (tahsilatId: number) => void;
}) {
  const aktifTahsilatlar = (s.tahsilatlar || [])
    .filter((t: any) => t.durum === 'aktif')
    .sort((a: any, b: any) => {
      const da = a.tahsilat_tarihi || ''; const db = b.tahsilat_tarihi || '';
      return db.localeCompare(da);
    });

  const belgeler = [
    {
      tone: "blue",
      label: "Sözleşme Belgesi",
      desc: "Resmi sözleşme metni, kalem dökümü ve imza alanları",
      action: () => onSozlesmeBelgesi(s.id),
      whatsapp: onWhatsAppSozlesme,
      always: true,
      icon: (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      ),
    },
    {
      tone: "emerald",
      label: "Ödeme Planı PDF",
      desc: "Taksit tablosu, vade tarihleri ve ödeme takvimi",
      action: () => onOdemePlani(s.id),
      whatsapp: onWhatsAppPlan,
      always: true,
      icon: (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
          <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      ),
    },
    {
      tone: "red",
      label: "Fesih Belgesi",
      desc: "Fesih tutanağı, kesinti dökümü ve iade hesabı",
      action: () => onFesihBelgesi(s.id),
      always: s.durum === "feshedilmis",
      icon: (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M5 19h14a2 2 0 001.732-3l-7-12a2 2 0 00-3.464 0l-7 12A2 2 0 005 19z" />
        </svg>
      ),
    },
  ];

  return (
    <div className="ot-sub-stack">
      <div className="ot-sub-head">
        <div>
          <h4 className="ot-sub-title">Sözleşme Belgeleri</h4>
          <p className="ot-sub-desc">Belgeleri önizleyin, yazdırın veya veliye WhatsApp ile gönderin</p>
        </div>
      </div>

      <div className="ot-doc-grid">
        {belgeler.filter((b) => b.always).map((b, i) => (
          <div key={i} className="ot-doc-card">
            <div className="ot-doc-card-top">
              <span className={`ot-doc-icon is-${b.tone}`} aria-hidden="true">{b.icon}</span>
              <div className="ot-doc-copy">
                <div className="ot-doc-title">{b.label}</div>
                <div className="ot-doc-desc">{b.desc}</div>
              </div>
            </div>
            <div className="ot-doc-actions">
              <button type="button" className="ot-mini-btn is-primary" onClick={b.action}>
                Görüntüle / Yazdır
              </button>
              {b.whatsapp && (
                <button
                  type="button"
                  className="ot-mini-btn is-whatsapp"
                  onClick={b.whatsapp}
                >
                  WhatsApp
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="ot-sub-head" style={{ marginTop: 8 }}>
        <div>
          <h4 className="ot-sub-title">Tahsilat Makbuzları ({aktifTahsilatlar.length})</h4>
          <p className="ot-sub-desc">Aktif ödemelere ait yazdırılabilir makbuzlar</p>
        </div>
      </div>

      {aktifTahsilatlar.length === 0 ? (
        <div className="ot-modern-empty is-compact">
          <h4>Henüz aktif tahsilat makbuzu yok</h4>
          <p>Tahsilat alındığında makbuzlar burada otomatik listelenir.</p>
        </div>
      ) : (
        <div className="ot-receipt-list">
          {aktifTahsilatlar.map((th: any) => (
            <div key={th.id} className="ot-receipt-row">
              <div onClick={() => onMakbuz(th.id)} className="ot-receipt-main" role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onMakbuz(th.id); }}>
                <span className="ot-doc-icon is-blue" style={{ width: 34, height: 34 }} aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </span>
                <div className="ot-receipt-info">
                  <div className="ot-receipt-no">
                    MKB-{String(th.id).padStart(6, '0')}
                    {th.dagitim && th.dagitim.length > 0
                      ? <span> · Taksit {th.dagitim.map((d: any) => `#${d.taksit_no}`).join(", ")}</span>
                      : th.taksit_no && <span> · Taksit #{th.taksit_no}</span>
                    }
                  </div>
                  <div className="ot-receipt-meta">
                    {th.tahsilat_tarihi ? new Date(th.tahsilat_tarihi).toLocaleDateString("tr-TR") : "—"}
                    {th.odeme_yontemi?.ad && ` · ${th.odeme_yontemi.ad}`}
                  </div>
                </div>
              </div>
              <div className="ot-receipt-right">
                <span className="ot-receipt-amount">{formatCurrency(th.tutar)}</span>
                <button type="button" className="ot-mini-btn" onClick={() => onMakbuz(th.id)}>
                  Makbuz
                </button>
                <button
                  type="button"
                  className="ot-mini-btn is-whatsapp"
                  onClick={() => onWhatsAppMakbuz(th.id)}
                >
                  WhatsApp
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
