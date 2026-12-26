"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { AlertCircle, AlertTriangle, Building2, MapPin, Plus, Save, Search, X } from "lucide-react";
import { useKurum } from "@/lib/contexts/KurumContext";
import { apiFetch } from "@/lib/api";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import { formatAddressInputTr, formatNameInputTr, trFold } from "@/lib/text-format";
import {
  OKUL_TURU_OPTIONS,
  createOkul,
  fetchOkulAutocomplete,
  type OkulAutocompleteItem,
  type OkulFormData,
} from "@/lib/okul-api";
import "./school-autocomplete.css";

type CityItem = {
  id: number;
  name: string;
  ad?: string;
  is_default?: boolean;
};

type DistrictItem = {
  id: number;
  ad: string;
};

type SchoolAutocompleteProps = {
  value: number | null;
  displayValue: string;
  label: string;
  placeholder?: string;
  onChange: (schoolId: number | null, schoolAd: string) => void;
  disabled?: boolean;
};

const EMPTY_FORM: OkulFormData = {
  ad: "",
  okul_turu: "",
  il: "",
  ilce: "",
  not_metni: "",
  aktif_mi: true,
};

export default function SchoolAutocomplete({
  value,
  displayValue,
  label,
  placeholder = "Okul adı yazarak arayın",
  onChange,
  disabled = false,
}: SchoolAutocompleteProps) {
  const { activeSube } = useKurum();
  const [query, setQuery] = useState(displayValue);
  const [results, setResults] = useState<OkulAutocompleteItem[]>([]);
  const [allKnown, setAllKnown] = useState<OkulAutocompleteItem[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Quick-add drawer state
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickSaving, setQuickSaving] = useState(false);
  const [quickError, setQuickError] = useState("");
  const [form, setForm] = useState<OkulFormData>(EMPTY_FORM);
  const [cities, setCities] = useState<CityItem[]>([]);
  const [districts, setDistricts] = useState<DistrictItem[]>([]);
  const [mounted, setMounted] = useState(false);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setQuery(displayValue);
  }, [displayValue]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const loadDistricts = useCallback(async (cityName: string, cityList: CityItem[]) => {
    const norm = cityName.trim().toLocaleLowerCase("tr-TR");
    const matched = cityList.find(
      (c) => (c.name || c.ad || "").toLocaleLowerCase("tr-TR") === norm,
    );
    if (!matched) {
      setDistricts([]);
      return;
    }
    try {
      const res = await apiFetch<{ districts?: DistrictItem[] } | DistrictItem[]>(
        `/api/ogrenci-kayit/districts/?city_id=${matched.id}`,
      );
      if (res.success && res.data) {
        const list = Array.isArray(res.data) ? res.data : res.data.districts || [];
        setDistricts(list.map((d) => ({ id: d.id, ad: d.ad || "" })));
      } else {
        setDistricts([]);
      }
    } catch {
      setDistricts([]);
    }
  }, []);

  // Load city list once when quick-add drawer opens
  useEffect(() => {
    if (!showQuickAdd || cities.length > 0) return;
    let cancelled = false;
    apiFetch<{ cities?: CityItem[] }>("/api/ogrenci-kayit/metadata/")
      .then((res) => {
        if (cancelled || !res.success || !res.data?.cities) return;
        const list = res.data.cities;
        setCities(list);
        const def = list.find((c) => c.is_default) || list[0];
        if (def) {
          const defName = def.name || def.ad || "";
          setForm((prev) => (prev.il ? prev : { ...prev, il: defName }));
          void loadDistricts(defName, list);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [showQuickAdd, cities.length, loadDistricts]);

  // Capture Escape so it closes ONLY Hızlı Okul Ekle, never the parent drawer
  useEffect(() => {
    if (!showQuickAdd) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!quickSaving) setShowQuickAdd(false);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [showQuickAdd, quickSaving]);

  const runSearch = useCallback(
    async (q: string, shouldOpen = true) => {
      if (!activeSube?.id) {
        setResults([]);
        setLoadError("Okul listesi için üst menüden şube seçin.");
        return;
      }
      setLoading(true);
      setLoadError(null);
      try {
        const items = await fetchOkulAutocomplete(q, q ? 20 : 50);
        setResults(items);
        if (!q) setAllKnown(items);
        if (shouldOpen) setOpen(true);
      } catch (err) {
        setResults([]);
        setLoadError(err instanceof Error ? err.message : "Okul listesi yüklenemedi.");
        if (shouldOpen) setOpen(true);
      } finally {
        setLoading(false);
      }
    },
    [activeSube?.id],
  );

  useEffect(() => {
    void runSearch("", false);
  }, [runSearch, activeSube?.id]);

  const handleInputChange = (text: string) => {
    setQuery(text);
    if (value) {
      onChange(null, text);
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void runSearch(text), 240);
  };

  const handleSelect = (item: OkulAutocompleteItem) => {
    onChange(item.id, item.ad);
    setQuery(item.ad);
    setOpen(false);
  };

  const handleClearSelection = () => {
    setQuery("");
    onChange(null, "");
    void runSearch("", false);
  };

  const openQuickAdd = () => {
    // Mevcut seçili bir okul varsa boş aç (mükerrer kaydı teşvik etme!)
    const prefillAd = !value && query.trim() ? formatNameInputTr(query.trim()) : "";
    const defCity = cities.find((c) => c.is_default) || cities[0];
    const defCityName = defCity ? defCity.name || defCity.ad || "" : "";
    setForm({
      ...EMPTY_FORM,
      ad: prefillAd,
      il: defCityName,
    });
    if (defCityName && cities.length > 0) {
      void loadDistricts(defCityName, cities);
    }
    setQuickError("");
    setOpen(false);
    setShowQuickAdd(true);
  };

  const closeQuickAdd = () => {
    if (quickSaving) return;
    setShowQuickAdd(false);
    setQuickError("");
  };

  const duplicateMatch = useMemo(() => {
    const folded = trFold((form.ad || "").trim());
    if (!folded) return null;
    const pool = [...allKnown, ...results];
    return pool.find((item) => trFold(item.ad) === folded) || null;
  }, [form.ad, allKnown, results]);

  const handleQuickSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const adClean = (form.ad || "").trim();
    if (!adClean) {
      setQuickError("Okul adı zorunludur.");
      return;
    }
    if (duplicateMatch) {
      setQuickError("Bu okul zaten kayıtlı. Aşağıdan mevcut okulu seçebilirsiniz.");
      return;
    }

    setQuickSaving(true);
    setQuickError("");
    try {
      const created = await createOkul({
        ad: adClean,
        okul_turu: form.okul_turu || "",
        il: form.il || "",
        ilce: form.ilce || "",
        not_metni: (form.not_metni || "").trim(),
        aktif_mi: form.aktif_mi !== false,
      });
      onChange(created.id, created.ad);
      setQuery(created.ad);
      setShowQuickAdd(false);
      setAllKnown((prev) => [
        {
          id: created.id,
          ad: created.ad,
          okul_turu: created.okul_turu || "",
          il: created.il || "",
          ilce: created.ilce || "",
        },
        ...prev,
      ]);
      void runSearch(created.ad, false);
    } catch (err: unknown) {
      setQuickError(err instanceof Error ? err.message : "Okul eklenemedi.");
    } finally {
      setQuickSaving(false);
    }
  };

  const cityOptions = useMemo(
    () => [
      { value: "", label: "Seçiniz..." },
      ...cities.map((c) => ({ value: c.name || c.ad || "", label: c.name || c.ad || "" })),
    ],
    [cities],
  );

  const districtOptions = useMemo(
    () => [
      { value: "", label: "Seçiniz..." },
      ...districts.map((d) => ({ value: d.ad, label: d.ad })),
    ],
    [districts],
  );

  const drawerPortal =
    showQuickAdd && mounted && typeof document !== "undefined"
      ? ReactDOM.createPortal(
          <div className="sac-root sac-portal">
            <div className="sac-backdrop" onClick={closeQuickAdd} />
            <div
              className="sac-panel"
              role="dialog"
              aria-modal="true"
              aria-labelledby="sac-drawer-title"
            >
              <div className="sac-head">
                <div className="sac-head-left">
                  <span className="sac-head-badge" aria-hidden="true">
                    <Building2 size={20} strokeWidth={2.2} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <h2 id="sac-drawer-title" className="sac-head-title">
                      Hızlı Okul Ekle
                    </h2>
                    <p className="sac-head-sub">
                      <span>Yeni okul kaydı</span>
                      {activeSube?.ad && <span className="sac-sub-pill">{activeSube.ad}</span>}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className="sac-close"
                  onClick={closeQuickAdd}
                  aria-label="Kapat"
                >
                  <X size={16} strokeWidth={2.2} />
                </button>
              </div>

              <form className="sac-body" onSubmit={handleQuickSave}>
                {quickError && (
                  <div className="sac-alert is-danger" role="alert">
                    <AlertCircle size={16} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{quickError}</span>
                  </div>
                )}

                <div className="sac-card">
                  <h3 className="sac-card-title">
                    <Building2 size={14} strokeWidth={2.2} />
                    Okul Bilgileri
                  </h3>

                  <div className="sac-field">
                    <label className="sac-label required" htmlFor="sac-okul-ad">
                      Okul Adı
                    </label>
                    <input
                      id="sac-okul-ad"
                      type="text"
                      autoFocus
                      className={`sac-field-input${quickError && !form.ad.trim() ? " is-error" : ""}`}
                      value={form.ad}
                      placeholder="Örn. Atatürk Anadolu Lisesi"
                      onChange={(e) => {
                        setForm((prev) => ({ ...prev, ad: formatNameInputTr(e.target.value) }));
                        if (quickError) setQuickError("");
                      }}
                    />
                    {duplicateMatch && (
                      <div className="sac-alert is-warn">
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <AlertTriangle size={14} strokeWidth={2.2} />
                          Bu okul bu şubede zaten kayıtlı.
                        </span>
                        <button
                          type="button"
                          className="sac-dup-btn"
                          onClick={() => {
                            handleSelect(duplicateMatch);
                            setShowQuickAdd(false);
                          }}
                        >
                          Mevcut okulu seç: {duplicateMatch.ad}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="sac-field">
                    <label className="sac-label" htmlFor="sac-okul-turu">
                      Okul Türü
                    </label>
                    <AuraSelect
                      id="sac-okul-turu"
                      value={form.okul_turu || ""}
                      placeholder="Tür seçiniz..."
                      options={[...OKUL_TURU_OPTIONS]}
                      onChange={(val) => setForm((prev) => ({ ...prev, okul_turu: val }))}
                    />
                  </div>
                </div>

                <div className="sac-card">
                  <h3 className="sac-card-title">
                    <MapPin size={14} strokeWidth={2.2} />
                    Konum &amp; Durum
                  </h3>

                  <div className="sac-grid-2">
                    <div className="sac-field">
                      <label className="sac-label" htmlFor="sac-okul-il">
                        İl
                      </label>
                      {cities.length > 0 ? (
                        <AuraSelect
                          id="sac-okul-il"
                          value={form.il || ""}
                          placeholder="İl seçiniz..."
                          options={cityOptions}
                          onChange={(val) => {
                            setForm((prev) => ({ ...prev, il: val, ilce: "" }));
                            if (val) void loadDistricts(val, cities);
                            else setDistricts([]);
                          }}
                        />
                      ) : (
                        <input
                          id="sac-okul-il"
                          type="text"
                          className="sac-field-input"
                          value={form.il || ""}
                          placeholder="Erzurum"
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, il: formatAddressInputTr(e.target.value) }))
                          }
                        />
                      )}
                    </div>

                    <div className="sac-field">
                      <label className="sac-label" htmlFor="sac-okul-ilce">
                        İlçe
                      </label>
                      {districts.length > 0 ? (
                        <AuraSelect
                          id="sac-okul-ilce"
                          value={form.ilce || ""}
                          placeholder="İlçe seçiniz..."
                          options={districtOptions}
                          onChange={(val) => setForm((prev) => ({ ...prev, ilce: val }))}
                        />
                      ) : (
                        <input
                          id="sac-okul-ilce"
                          type="text"
                          className="sac-field-input"
                          value={form.ilce || ""}
                          placeholder="Yakutiye"
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, ilce: formatAddressInputTr(e.target.value) }))
                          }
                        />
                      )}
                    </div>
                  </div>

                  <div className="sac-field">
                    <label className="sac-label" htmlFor="sac-okul-not">
                      Not
                    </label>
                    <textarea
                      id="sac-okul-not"
                      rows={2}
                      className="sac-field-textarea"
                      value={form.not_metni || ""}
                      placeholder="İsteğe bağlı açıklama..."
                      onChange={(e) => setForm((prev) => ({ ...prev, not_metni: e.target.value }))}
                    />
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.aktif_mi !== false}
                    className={`sac-toggle${form.aktif_mi !== false ? " is-on" : ""}`}
                    onClick={() =>
                      setForm((prev) => ({ ...prev, aktif_mi: !(prev.aktif_mi !== false) }))
                    }
                  >
                    <div>
                      <div className="sac-toggle-title">
                        {form.aktif_mi !== false ? "Aktif Okul" : "Pasif Okul"}
                      </div>
                      <div className="sac-toggle-desc">
                        {form.aktif_mi !== false
                          ? "Kayıt ve düzenleme formlarında seçilebilir."
                          : "Pasif okullar seçim listesinde gizlenir."}
                      </div>
                    </div>
                    <span className={`sac-switch${form.aktif_mi !== false ? " is-on" : ""}`} aria-hidden />
                  </button>
                </div>
              </form>

              <div className="sac-foot">
                <button
                  type="button"
                  className="sac-btn sac-btn-secondary"
                  disabled={quickSaving}
                  onClick={closeQuickAdd}
                >
                  İptal
                </button>
                <button
                  type="button"
                  className="sac-btn sac-btn-primary"
                  disabled={quickSaving || Boolean(duplicateMatch)}
                  onClick={() => void handleQuickSave()}
                >
                  <Save size={15} strokeWidth={2.2} />
                  {quickSaving ? "Kaydediliyor…" : "Kaydet"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="sac-root wizard-field" ref={wrapperRef}>
      <label className="wizard-label">{label}</label>
      <div className="sac-row">
        <div className="sac-input-box">
          <span className="sac-input-icon" aria-hidden="true">
            <Search size={15} strokeWidth={2.1} />
          </span>
          <input
            type="text"
            className="sac-input"
            value={query}
            placeholder={placeholder}
            disabled={disabled}
            autoComplete="off"
            onChange={(e) => handleInputChange(e.target.value)}
            onFocus={() => void runSearch(query)}
          />
          {!disabled && query && (
            <button
              type="button"
              className="sac-clear-btn"
              aria-label="Okulu temizle"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleClearSelection}
            >
              <X size={13} strokeWidth={2.3} />
            </button>
          )}
          {open && (
            <div className="sac-dropdown" role="listbox" aria-label="Okul sonuçları">
              {loading && <div className="sac-option-empty">Aranıyor…</div>}
              {!loading && results.length === 0 && (
                <>
                  <div className="sac-option-empty">
                    {loadError || "Eşleşen okul bulunamadı."}
                  </div>
                  {!loadError && query.trim() && (
                    <button type="button" className="sac-option-cta" onClick={openQuickAdd}>
                      <Plus size={14} strokeWidth={2.4} />
                      &quot;{query.trim()}&quot; okulunu ekle
                    </button>
                  )}
                </>
              )}
              {!loading &&
                results.map((item) => {
                  const meta = [
                    item.okul_turu,
                    [item.ilce, item.il].filter(Boolean).join(" / "),
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={value === item.id}
                      className={`sac-option${value === item.id ? " is-selected" : ""}`}
                      onClick={() => handleSelect(item)}
                    >
                      <span className="sac-option-name">{item.ad}</span>
                      {meta && <span className="sac-option-meta">{meta}</span>}
                    </button>
                  );
                })}
            </div>
          )}
        </div>
        <button
          type="button"
          className="sac-add-btn"
          onClick={openQuickAdd}
          disabled={disabled}
          title="Yeni Okul Ekle"
          aria-label="Yeni Okul Ekle"
        >
          <Plus size={18} strokeWidth={2.3} />
        </button>
      </div>
      {loadError && <span className="wizard-error">{loadError}</span>}
      {drawerPortal}
    </div>
  );
}
