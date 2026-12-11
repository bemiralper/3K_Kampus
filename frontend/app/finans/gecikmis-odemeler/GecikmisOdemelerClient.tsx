"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  App as AntApp,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Dropdown,
  Empty,
  Grid,
  Input,
  InputNumber,
  Pagination,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
} from "antd";
import type { ColumnsType, TablePaginationConfig } from "antd/es/table";
import type { SorterResult } from "antd/es/table/interface";
import {
  DollarOutlined,
  MoreOutlined,
  PhoneOutlined,
  SettingOutlined,
  WhatsAppOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { useKurum } from "@/lib/contexts/KurumContext";
import { useFinansPath } from "@/components/finans/FinansPathProvider";
import { useOdemePath } from "@/components/odeme-takip/OdemePathProvider";
import ExportDropdown from "@/components/finans/ExportDropdown";
import TopluGecikmeMesajModal from "@/components/finans/TopluGecikmeMesajModal";
import { fmtDate, fmtTL } from "@/components/finans/FinansFilterBar";
import TahsilatAlModal from "../para-hareketleri/modals/TahsilatAlModal";
import GGProvider from "../gelir-gider-v2/GGProvider";
import { overdueService } from "../services/overdue-api";
import {
  GECIKEN_COLUMN_EXPORT_KEYS,
  type GecikenColumnKey,
  type GecikmeAraligi,
  type OverdueAgingBucket,
  type OverdueDurumFilter,
  type OverduePaymentDetail,
  type OverduePaymentItem,
  type OverduePaymentsSummary,
} from "../types/overdue-types";
import GecikenDetayDrawer from "./GecikenDetayDrawer";

const { RangePicker } = DatePicker;
const COLUMN_STORAGE_KEY = "geciken_taksitler_columns_v6";

const MUTED = "#64748b";
const INK = "#0f172a";
const DANGER = "#b91c1c";

const AGING: { key: GecikmeAraligi; label: string; color: string }[] = [
  { key: "1-7", label: "1-7 gün", color: "#f59e0b" },
  { key: "8-15", label: "8-15 gün", color: "#f97316" },
  { key: "16-30", label: "16-30 gün", color: "#ef4444" },
  { key: "30+", label: "30+ gün", color: "#991b1b" },
];

function gecikmeTagColor(gun: number): string {
  if (gun > 30) return "red";
  if (gun >= 16) return "volcano";
  if (gun >= 8) return "orange";
  return "gold";
}

function GecikmeCell({ item }: { item: OverduePaymentItem }) {
  if (item.gecikme_gun <= 0) {
    return <span style={{ fontSize: 12, color: MUTED }}>Vade {fmtDate(item.vade_tarihi)}</span>;
  }
  return (
    <div style={{ lineHeight: 1.25 }}>
      <Tag color={gecikmeTagColor(item.gecikme_gun)} style={{ marginInlineEnd: 0, fontWeight: 600 }}>
        {item.gecikme_gun} gün
      </Tag>
      <div style={{ fontSize: 11, color: MUTED, marginTop: 3 }}>İlk vade {fmtDate(item.vade_tarihi)}</div>
    </div>
  );
}

function SonTahsilatCell({ item }: { item: OverduePaymentItem }) {
  if (!item.son_tahsilat_tarihi) return <span style={{ color: MUTED }}>Hiç ödeme yok</span>;
  return (
    <div style={{ lineHeight: 1.25 }}>
      <div>{fmtDate(item.son_tahsilat_tarihi)}</div>
      {item.son_tahsilat_tutari != null && (
        <div style={{ fontSize: 11, color: MUTED }}>{fmtTL(item.son_tahsilat_tutari)}</div>
      )}
    </div>
  );
}

type ColDef = {
  key: GecikenColumnKey;
  label: string;
  sortField?: string;
  render: (item: OverduePaymentItem) => React.ReactNode;
  align?: "left" | "right" | "center";
};

const ALL_COLUMNS: ColDef[] = [
  {
    key: "ogrenci",
    label: "Öğrenci",
    sortField: "ogrenci_adi",
    render: (i) => (
      <div style={{ lineHeight: 1.3 }}>
        <span style={{ fontWeight: 600, color: INK }}>{i.ogrenci_adi}</span>
        {(i.taksit_sayisi ?? 1) > 1 && (
          <Tag style={{ marginLeft: 6, fontSize: 11 }}>{i.taksit_sayisi} taksit</Tag>
        )}
        <div style={{ fontSize: 12, color: MUTED }}>
          {[i.veli_adi, i.veli_telefon].filter(Boolean).join(" · ") || "Veli bilgisi yok"}
        </div>
      </div>
    ),
  },
  { key: "gecikme", label: "Gecikme", sortField: "gecikme_gun", render: (i) => <GecikmeCell item={i} /> },
  {
    key: "toplam_gecikmis",
    label: "Geciken Tutar",
    sortField: "kalan_tutar",
    align: "right",
    render: (i) => <span style={{ fontWeight: 700, color: DANGER }}>{fmtTL(i.toplam_gecikmis_tutar)}</span>,
  },
  {
    key: "toplam_kalan",
    label: "Toplam Kalan Borç",
    sortField: "toplam_kalan_borc",
    align: "right",
    render: (i) => <span style={{ fontWeight: 600, color: INK }}>{fmtTL(i.toplam_kalan_borc)}</span>,
  },
  { key: "son_tahsilat", label: "Son Tahsilat", render: (i) => <SonTahsilatCell item={i} /> },
  { key: "veli", label: "Veli", render: (i) => i.veli_adi || "—" },
  { key: "telefon", label: "Telefon", render: (i) => i.veli_telefon || "—" },
  { key: "sube", label: "Şube", render: (i) => i.sube_ad || "—" },
  { key: "sinif", label: "Sınıf", render: (i) => i.sinif_ad || "—" },
  { key: "rehber", label: "Rehber Öğretmen", render: (i) => i.rehber_ogretmen || "—" },
  { key: "taksit_tutari", label: "Geciken Taksitlerin Tutarı", align: "right", render: (i) => fmtTL(i.taksit_tutari) },
  { key: "sozlesme_tutari", label: "Sözleşme Tutarı", align: "right", render: (i) => fmtTL(i.sozlesme_tutari) },
  { key: "durum", label: "Durum", render: (i) => <Tag color={durumRenkToAntd(i.durum_renk)}>{i.durum_label}</Tag> },
];

const DEFAULT_VISIBLE: GecikenColumnKey[] = [
  "ogrenci", "gecikme", "toplam_gecikmis", "toplam_kalan", "son_tahsilat",
];

const VALID_KEYS = new Set<GecikenColumnKey>(ALL_COLUMNS.map((c) => c.key));

function durumRenkToAntd(renk: string): string {
  if (renk === "red") return "red";
  if (renk === "orange") return "orange";
  if (renk === "blue") return "blue";
  return "gold";
}

function KpiCard({ label, value, color = INK, hint }: { label: string; value: React.ReactNode; color?: string; hint?: string }) {
  return (
    <Card size="small" style={{ height: "100%" }}>
      <div style={{ fontSize: 12, color: MUTED }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>{value}</div>
      {hint && <div style={{ fontSize: 11, color: MUTED, marginTop: 2 }}>{hint}</div>}
    </Card>
  );
}

function AgingBar({
  buckets,
  active,
  onSelect,
}: {
  buckets: OverdueAgingBucket[];
  active: GecikmeAraligi | "";
  onSelect: (key: GecikmeAraligi | "") => void;
}) {
  const byKey = new Map(buckets.map((b) => [b.aralik, b]));
  const total = buckets.reduce((s, b) => s + b.tutar, 0);
  return (
    <Card size="small" style={{ marginBottom: 16 }} styles={{ body: { padding: "12px 14px" } }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8, gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: INK }}>Gecikme dağılımı</span>
        {active ? (
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => onSelect("")}>Tümünü göster</Button>
        ) : (
          <span style={{ fontSize: 11, color: MUTED }}>Filtrelemek için bir aralığa tıklayın</span>
        )}
      </div>
      <div style={{ display: "flex", height: 10, borderRadius: 999, overflow: "hidden", background: "#f1f5f9" }}>
        {total > 0 && AGING.map((a) => {
          const tutar = byKey.get(a.key)?.tutar ?? 0;
          if (!tutar) return null;
          return (
            <div
              key={a.key}
              style={{
                width: `${(tutar / total) * 100}%`,
                background: a.color,
                opacity: active && active !== a.key ? 0.25 : 1,
                transition: "opacity .15s",
              }}
            />
          );
        })}
      </div>
      <div className="aging-legend" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 6, marginTop: 10 }}>
        {AGING.map((a) => {
          const b = byKey.get(a.key);
          const selected = active === a.key;
          return (
            <button
              key={a.key}
              type="button"
              aria-pressed={selected}
              data-testid={`aging-${a.key}`}
              onClick={() => onSelect(selected ? "" : a.key)}
              style={{
                textAlign: "left",
                border: `1px solid ${selected ? a.color : "#e2e8f0"}`,
                background: selected ? `${a.color}14` : "#fff",
                borderRadius: 8,
                padding: "6px 10px",
                cursor: "pointer",
                opacity: active && !selected ? 0.6 : 1,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: MUTED }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: a.color, display: "inline-block" }} />
                {a.label}
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: INK, fontVariantNumeric: "tabular-nums" }}>{fmtTL(b?.tutar ?? 0)}</div>
              <div style={{ fontSize: 11, color: MUTED }}>{b?.ogrenci_sayisi ?? 0} öğrenci</div>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function loadVisibleColumns(): GecikenColumnKey[] {
  if (typeof window === "undefined") return DEFAULT_VISIBLE;
  try {
    const raw = localStorage.getItem(COLUMN_STORAGE_KEY);
    if (raw) {
      const parsed = (JSON.parse(raw) as string[]).filter((k): k is GecikenColumnKey => VALID_KEYS.has(k as GecikenColumnKey));
      if (parsed.length) return parsed;
    }
  } catch { /* ignore */ }
  return DEFAULT_VISIBLE;
}

function rowSelectKey(item: OverduePaymentItem): number {
  return item.ogrenci_id ?? item.taksit_id;
}

function exportKeysFromVisible(visible: GecikenColumnKey[]): string[] {
  const keys: string[] = [];
  for (const col of ALL_COLUMNS) {
    if (!visible.includes(col.key)) continue;
    for (const k of GECIKEN_COLUMN_EXPORT_KEYS[col.key]) {
      if (!keys.includes(k)) keys.push(k);
    }
  }
  for (const extra of ["taksit_no", "vade_tarihi", "gecikme_gun", "taksit_tutari", "kalan_tutar"]) {
    if (!keys.includes(extra)) keys.push(extra);
  }
  return keys;
}

function GecikmisOdemelerInner({ embedded = false }: { embedded?: boolean }) {
  const { message } = AntApp.useApp();
  const { activeKurum, activeSube, activeEgitimYili } = useKurum();
  const { homeHref } = useFinansPath();
  const { href: odemeHref } = useOdemePath();
  const screens = Grid.useBreakpoint();
  const isMobile = screens.md === false;
  // Finans düzeni 900px altındaki tabloları genel kart görünümüne çevirip başlıkları gizler.
  const cardView = screens.lg === false;

  const [items, setItems] = useState<OverduePaymentItem[]>([]);
  const [ozet, setOzet] = useState<OverduePaymentsSummary | null>(null);
  const [listeToplam, setListeToplam] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [ordering, setOrdering] = useState("-gecikme_gun");

  const [durum, setDurum] = useState<OverdueDurumFilter>("gecikmis");
  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs] | null>(null);
  const [gecikmeAraligi, setGecikmeAraligi] = useState<GecikmeAraligi | "">("");
  const [minTutar, setMinTutar] = useState<number | null>(null);
  const [maxTutar, setMaxTutar] = useState<number | null>(null);
  const [arama, setArama] = useState("");

  const [selectedKeys, setSelectedKeys] = useState<number[]>([]);
  const [visibleCols, setVisibleCols] = useState<GecikenColumnKey[]>(DEFAULT_VISIBLE);

  const [detailItem, setDetailItem] = useState<OverduePaymentItem | null>(null);
  const [detailData, setDetailData] = useState<OverduePaymentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [tahsilatHedef, setTahsilatHedef] = useState<{ sozlesmeId: number; taksitId: number } | null>(null);

  useEffect(() => { setVisibleCols(loadVisibleColumns()); }, []);

  const filterParams = useMemo(() => {
    if (!activeKurum) return null;
    return {
      kurum_id: activeKurum.id,
      sube_id: activeSube?.id,
      egitim_yili_id: activeEgitimYili?.id,
      durum,
      baslangic: range?.[0]?.format("YYYY-MM-DD") || undefined,
      bitis: range?.[1]?.format("YYYY-MM-DD") || undefined,
      gecikme_araligi: gecikmeAraligi || undefined,
      min_tutar: minTutar ?? undefined,
      max_tutar: maxTutar ?? undefined,
      arama: arama || undefined,
      page,
      page_size: pageSize,
      ordering,
    };
  }, [activeKurum, activeSube, activeEgitimYili, durum, range, gecikmeAraligi, minTutar, maxTutar, arama, page, pageSize, ordering]);

  const load = useCallback(async () => {
    if (!filterParams) return;
    setLoading(true);
    setError(null);
    try {
      const data = await overdueService.list(filterParams);
      setItems(data.results || []);
      setOzet(data.ozet);
      setListeToplam(
        data.liste_toplam_geciken_tutar
          ?? data.ozet?.toplam_geciken_tutar
          ?? null,
      );
      setCount(data.count);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Liste yüklenemedi");
    } finally {
      setLoading(false);
    }
  }, [filterParams]);

  useEffect(() => {
    const t = setTimeout(load, arama ? 350 : 0);
    return () => clearTimeout(t);
  }, [load, arama]);

  const openDetail = useCallback(async (item: OverduePaymentItem) => {
    setDetailItem(item);
    setDetailData(null);
    if (!activeKurum) return;
    setDetailLoading(true);
    try {
      setDetailData(await overdueService.detail(item.taksit_id, activeKurum.id));
    } catch {
      setDetailData(null);
    } finally {
      setDetailLoading(false);
    }
  }, [activeKurum]);

  const toggleCol = (key: GecikenColumnKey) => {
    setVisibleCols((prev) => {
      let next: GecikenColumnKey[];
      if (prev.includes(key)) {
        if (prev.length <= 1) return prev;
        next = prev.filter((k) => k !== key);
      } else {
        next = ALL_COLUMNS.filter((c) => prev.includes(c.key) || c.key === key).map((c) => c.key);
      }
      try { localStorage.setItem(COLUMN_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const clearFilters = () => {
    setDurum("gecikmis");
    setRange(null);
    setGecikmeAraligi("");
    setMinTutar(null);
    setMaxTutar(null);
    setArama("");
    setPage(1);
  };

  const handleCall = (phone: string | null) => {
    if (!phone) { message.error("Telefon numarası yok"); return; }
    window.open(`tel:${phone.replace(/\s/g, "")}`, "_self");
  };

  const renderActions = (item: OverduePaymentItem) => (
    <Space size={2} onClick={(e) => e.stopPropagation()}>
      <Tooltip title="Tahsilat Al">
        <Button size="small" type="text" aria-label="Tahsilat Al" icon={<DollarOutlined />} onClick={() => setTahsilatHedef({ sozlesmeId: item.sozlesme_id, taksitId: item.taksit_id })} />
      </Tooltip>
      <Tooltip title="WhatsApp">
        <Button size="small" type="text" aria-label="WhatsApp" icon={<WhatsAppOutlined />} style={{ color: "#25D366" }} onClick={() => { setSelectedKeys([rowSelectKey(item)]); setShowBulkModal(true); }} />
      </Tooltip>
      <Tooltip title="Ara">
        <Button size="small" type="text" aria-label="Ara" icon={<PhoneOutlined />} onClick={() => handleCall(item.veli_telefon)} />
      </Tooltip>
      <Tooltip title="Detay">
        <Button size="small" type="text" aria-label="Detay" icon={<MoreOutlined />} onClick={() => openDetail(item)} />
      </Tooltip>
    </Space>
  );

  const sortOrderFor = (field?: string): "ascend" | "descend" | null => {
    if (!field) return null;
    const bare = ordering.replace(/^-/, "");
    if (bare !== field) return null;
    return ordering.startsWith("-") ? "descend" : "ascend";
  };

  const columns: ColumnsType<OverduePaymentItem> = useMemo(() => {
    const base: ColumnsType<OverduePaymentItem> = ALL_COLUMNS
      .filter((c) => visibleCols.includes(c.key))
      .map((c) => ({
        title: c.label,
        key: c.key,
        align: c.align,
        sorter: c.sortField ? true : undefined,
        sortOrder: sortOrderFor(c.sortField),
        showSorterTooltip: false,
        render: (_: unknown, item: OverduePaymentItem) => c.render(item),
      }));
    base.push({
      title: "İşlemler",
      key: "islem",
      align: "center",
      fixed: "right",
      width: 150,
      render: (_: unknown, item: OverduePaymentItem) => renderActions(item),
    });
    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleCols, ordering, openDetail]);

  const onTableChange = (
    pag: TablePaginationConfig,
    _filters: unknown,
    sorter: SorterResult<OverduePaymentItem> | SorterResult<OverduePaymentItem>[],
  ) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    const colDef = ALL_COLUMNS.find((c) => c.key === s?.columnKey);
    if (colDef?.sortField && s?.order) {
      setOrdering((s.order === "ascend" ? "" : "-") + colDef.sortField);
    } else if (s && !s.order) {
      setOrdering("-gecikme_gun");
    }
    if (pag.current) setPage(pag.current);
    if (pag.pageSize) setPageSize(pag.pageSize);
  };

  const selectedItems = items.filter((i) => selectedKeys.includes(rowSelectKey(i)));
  const exportColumnKeys = exportKeysFromVisible(visibleCols);
  const filtersActive = durum !== "gecikmis" || !!range || !!gecikmeAraligi
    || minTutar != null || maxTutar != null || !!arama;
  const toggleSelected = (key: number, checked: boolean) =>
    setSelectedKeys((prev) => (checked ? [...prev, key] : prev.filter((k) => k !== key)));

  if (!activeKurum) {
    return <Card style={{ textAlign: "center", padding: 32 }}><Empty description="Geciken taksitleri görmek için üst menüden bir kurum seçin." /></Card>;
  }

  return (
    <div style={{ padding: embedded ? 0 : "4px 4px 40px" }}>
      {!embedded && (
        <div style={{ background: "linear-gradient(120deg, #dc26260d, #ffffff)", border: "1px solid #eef2f7", borderRadius: 16, padding: "18px 22px", marginBottom: 16 }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: "#0f172a" }}>Gecikmiş Ödemeler</h1>
          <p style={{ margin: "2px 0 0", color: "#64748b", fontSize: 13 }}>Geciken taksitleri filtreleyin, tahsilat alın ve toplu hatırlatma gönderin.</p>
        </div>
      )}

      {ozet && (
        <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
          <Col xs={12} md={8} xl={{ flex: "20%" }}>
            <KpiCard label="Toplam Geciken" value={fmtTL(ozet.toplam_geciken_tutar)} color={DANGER} />
          </Col>
          <Col xs={12} md={8} xl={{ flex: "20%" }}>
            <KpiCard label="Geciken Öğrenci" value={ozet.geciken_ogrenci_sayisi.toLocaleString("tr-TR")} />
          </Col>
          <Col xs={12} md={8} xl={{ flex: "20%" }}>
            <KpiCard label="30 Günü Aşan" value={fmtTL(ozet.otuz_artı_geciken)} />
          </Col>
          <Col xs={12} md={12} xl={{ flex: "20%" }}>
            <KpiCard label="Ort. Gecikme" value={`${Math.round(ozet.ortalama_gecikme_gun)} gün`} />
          </Col>
          <Col xs={24} md={12} xl={{ flex: "20%" }}>
            <KpiCard label="Bugün Vadesi Gelen" value={fmtTL(ozet.bugun_vadesi_gelen)} hint="Henüz gecikmiş sayılmaz" />
          </Col>
        </Row>
      )}

      {ozet?.yaslandirma && durum === "gecikmis" && (
        <AgingBar
          buckets={ozet.yaslandirma}
          active={gecikmeAraligi}
          onSelect={(k) => { setGecikmeAraligi(k); setPage(1); }}
        />
      )}

      <Card size="small" style={{ marginBottom: 16 }} styles={{ body: { padding: 12 } }}>
        <Space
          wrap={!isMobile}
          direction={isMobile ? "vertical" : "horizontal"}
          style={{ width: "100%", justifyContent: "space-between" }}
        >
          <Space wrap={!isMobile} direction={isMobile ? "vertical" : "horizontal"} style={isMobile ? { width: "100%" } : undefined}>
            <Segmented
              block={isMobile}
              value={durum}
              onChange={(v) => { setDurum(v as OverdueDurumFilter); setPage(1); }}
              options={[
                { value: "gecikmis", label: "Gecikmiş" },
                { value: "bugun_vadeli", label: "Bugün Vadeli" },
                { value: "yaklasan", label: "Yaklaşan" },
              ]}
            />
            <RangePicker
              format="DD.MM.YYYY"
              value={range as never}
              onChange={(d) => { setRange(d && d[0] && d[1] ? [d[0], d[1]] : null); setPage(1); }}
              style={isMobile ? { width: "100%" } : undefined}
            />
            <Input.Search allowClear placeholder="Öğrenci / veli / sözleşme…" value={arama} onChange={(e) => { setArama(e.target.value); setPage(1); }} style={{ width: isMobile ? "100%" : 220 }} />
            <Space.Compact block={isMobile}>
              <InputNumber placeholder="Min ₺" aria-label="Öğrenci toplamı en az" value={minTutar} onChange={(v) => { setMinTutar(v); setPage(1); }} style={{ width: isMobile ? "50%" : 100 }} min={0} />
              <InputNumber placeholder="Max ₺" aria-label="Öğrenci toplamı en çok" value={maxTutar} onChange={(v) => { setMaxTutar(v); setPage(1); }} style={{ width: isMobile ? "50%" : 100 }} min={0} />
            </Space.Compact>
            {filtersActive && <Button type="link" onClick={clearFilters} style={{ paddingInline: 4 }}>Filtreleri temizle</Button>}
          </Space>
          <Space wrap>
            {!cardView && <Dropdown
              trigger={["click"]}
              menu={{
                items: ALL_COLUMNS.map((c) => ({
                  key: c.key,
                  label: (
                    <Checkbox checked={visibleCols.includes(c.key)} onClick={(e) => { e.preventDefault(); toggleCol(c.key); }}>
                      {c.label}
                    </Checkbox>
                  ),
                })),
              }}
            >
              <Button icon={<SettingOutlined />}>Kolonlar</Button>
            </Dropdown>}
            {filterParams && (
              <ExportDropdown
                buildPath={(f, orientation) => overdueService.exportUrl(filterParams, f, exportColumnKeys, orientation)}
                filenamePrefix="geciken-taksitler"
                disabled={loading}
              />
            )}
            {selectedKeys.length > 0 && (
              <Button type="primary" icon={<WhatsAppOutlined />} style={{ background: "#25D366", borderColor: "#25D366" }} onClick={() => setShowBulkModal(true)}>
                Toplu WhatsApp ({selectedKeys.length})
              </Button>
            )}
          </Space>
        </Space>
      </Card>

      {filtersActive && listeToplam != null && !loading && !error && (
        <div
          data-testid="filtre-toplam"
          style={{
            marginBottom: 10,
            padding: "8px 14px",
            borderRadius: 10,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 13, color: MUTED }}>
            {durum === "bugun_vadeli"
              ? "Filtreye uyan bugün vadeli toplam"
              : durum === "yaklasan"
                ? "Filtreye uyan yaklaşan toplam"
                : "Filtreye uyan geciken toplam"}
            {" · "}{count.toLocaleString("tr-TR")} öğrenci
          </span>
          <span style={{ fontSize: 15, fontWeight: 700, color: durum === "gecikmis" ? DANGER : INK }}>
            {fmtTL(listeToplam)}
          </span>
        </div>
      )}

      <Card size="small" styles={{ body: { padding: 0 } }}>
        {loading ? (
          <div style={{ padding: 80, textAlign: "center" }}><Spin size="large" /></div>
        ) : error ? (
          <div style={{ padding: 48, textAlign: "center" }}>
            <p style={{ color: "#dc2626", fontWeight: 600, marginBottom: 12 }}>{error}</p>
            <Button danger onClick={load}>Tekrar Dene</Button>
          </div>
        ) : cardView ? (
          <div data-testid="geciken-kart-listesi">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "10px 14px", borderBottom: "1px solid #f1f5f9" }}>
              <span style={{ fontSize: 12, color: MUTED }}>{count.toLocaleString("tr-TR")} öğrenci</span>
              <Select
                size="small"
                className="geciken-sirala"
                aria-label="Sırala"
                value={ordering}
                onChange={(v) => { setOrdering(v); setPage(1); }}
                style={{ minWidth: 190 }}
                options={[
                  { value: "-gecikme_gun", label: "En uzun gecikme" },
                  { value: "-kalan_tutar", label: "En yüksek geciken tutar" },
                  { value: "-toplam_kalan_borc", label: "En yüksek kalan borç" },
                  { value: "ogrenci_adi", label: "Öğrenci adı (A-Z)" },
                ]}
              />
            </div>
            {items.length === 0 ? (
              <div style={{ padding: 32 }}><Empty description="Bu filtrelerde kayıt yok" /></div>
            ) : items.map((item) => {
              const key = rowSelectKey(item);
              return (
                <div
                  key={key}
                  className="geciken-kart"
                  onClick={() => openDetail(item)}
                  style={{ padding: "12px 14px", borderBottom: "1px solid #f1f5f9", cursor: "pointer" }}
                >
                  <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                    <span onClick={(e) => e.stopPropagation()} style={{ paddingTop: 2 }}>
                      <Checkbox
                        aria-label={`${item.ogrenci_adi} seç`}
                        checked={selectedKeys.includes(key)}
                        onChange={(e) => toggleSelected(key, e.target.checked)}
                      />
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <span style={{ fontWeight: 600, color: INK, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {item.ogrenci_adi}
                        </span>
                        <span style={{ fontWeight: 700, color: DANGER, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                          {fmtTL(item.toplam_gecikmis_tutar)}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: MUTED, marginTop: 1 }}>
                        {[item.veli_adi, item.veli_telefon].filter(Boolean).join(" · ") || "Veli bilgisi yok"}
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                        <Space size={6} wrap>
                          {item.gecikme_gun > 0 && (
                            <Tag color={gecikmeTagColor(item.gecikme_gun)} style={{ marginInlineEnd: 0 }}>{item.gecikme_gun} gün</Tag>
                          )}
                          {(item.taksit_sayisi ?? 1) > 1 && <Tag style={{ marginInlineEnd: 0 }}>{item.taksit_sayisi} taksit</Tag>}
                          <span style={{ fontSize: 11, color: MUTED }}>Kalan borç {fmtTL(item.toplam_kalan_borc)}</span>
                        </Space>
                        {renderActions(item)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            {count > pageSize || page > 1 ? (
              <div style={{ display: "flex", justifyContent: "center", padding: 12 }}>
                <Pagination simple current={page} pageSize={pageSize} total={count} onChange={(p) => setPage(p)} />
              </div>
            ) : null}
          </div>
        ) : (
          <Table
            rowKey={(item) => rowSelectKey(item)}
            size="small"
            columns={columns}
            dataSource={items}
            rowSelection={{ selectedRowKeys: selectedKeys, onChange: (keys) => setSelectedKeys(keys as number[]) }}
            onChange={onTableChange}
            onRow={(item) => ({ onClick: () => openDetail(item), style: { cursor: "pointer" } })}
            locale={{ emptyText: <Empty description="Bu filtrelerde kayıt yok" /> }}
            pagination={{
              current: page,
              pageSize,
              total: count,
              showSizeChanger: true,
              pageSizeOptions: [25, 50, 100, 200],
              showTotal: (t) =>
                listeToplam != null
                  ? `Toplam ${t.toLocaleString("tr-TR")} öğrenci · Geciken ${fmtTL(listeToplam)}`
                  : `Toplam ${t.toLocaleString("tr-TR")} öğrenci`,
            }}
            scroll={{ x: "max-content" }}
          />
        )}
      </Card>

      {detailItem && (
        <GecikenDetayDrawer
          item={detailItem}
          detail={detailData}
          loading={detailLoading}
          odemeHref={odemeHref}
          homeHref={homeHref}
          onClose={() => { setDetailItem(null); setDetailData(null); }}
          onTahsilat={() => setTahsilatHedef({ sozlesmeId: detailItem.sozlesme_id, taksitId: detailItem.taksit_id })}
          onWhatsapp={() => { setSelectedKeys([rowSelectKey(detailItem)]); setShowBulkModal(true); }}
          onCall={() => handleCall(detailItem.veli_telefon)}
        />
      )}

      {showBulkModal && (
        <TopluGecikmeMesajModal
          selectedItems={selectedItems.length ? selectedItems : items.filter((i) => selectedKeys.includes(rowSelectKey(i)))}
          kurumAd={activeKurum.ad}
          onClose={() => setShowBulkModal(false)}
          onSent={(sent) => message.success(`${sent} kişiye mesaj gönderildi`)}
        />
      )}

      {tahsilatHedef && (
        <TahsilatAlModal
          prefillSozlesmeId={tahsilatHedef.sozlesmeId}
          prefillTaksitId={tahsilatHedef.taksitId}
          onClose={() => setTahsilatHedef(null)}
          onSuccess={(msg) => { message.success(msg || "Tahsilat alındı."); setTahsilatHedef(null); load(); }}
        />
      )}
    </div>
  );
}

export default function GecikmisOdemelerClient({ embedded = false }: { embedded?: boolean }) {
  return (
    <GGProvider>
      <GecikmisOdemelerInner embedded={embedded} />
    </GGProvider>
  );
}
