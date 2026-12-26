'use client';

/**
 * Etüt Merkezi · Analiz & Raporlar
 * Canlı Recharts grafikleri, salon doluluk/boşluk kıyaslaması, dolap & anahtar dağılımı,
 * katılım trendi, en yoğun saatler ısı haritası ve tek tık CSV / Excel / PDF çıktıları.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Armchair,
  Box,
  Download,
  KeyRound,
  RefreshCw,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import {
  downloadEtutCsv,
  downloadEtutExportFile,
  etutExportUrl,
  fetchEtutAnalytics,
  todayIstanbulIso,
  type EtutAnalytics,
} from '@/lib/etut-merkezi-api';
import { EtutShell } from './EtutShell';
import { EtutToast } from './EtutModalStack';
import AppDatePicker from '@/components/ui/AppDatePicker';

const DAYS_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

function shiftDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function shortDateTr(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}.${m}`;
}

export function RaporlarAnalitikView() {
  const today = useMemo(() => todayIstanbulIso(), []);
  const [days, setDays] = useState(30);
  const [start, setStart] = useState(() => shiftDays(today, -29));
  const [end, setEnd] = useState(today);
  const [data, setData] = useState<EtutAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const load = useCallback(async () => {
    if (end < start) {
      setError('Bitiş tarihi başlangıç tarihinden önce olamaz.');
      return;
    }
    setLoading(true);
    setError('');
    const res = await fetchEtutAnalytics({ baslangic: start, bitis: end });
    if (res.success && res.data) setData(res.data);
    else setError(res.error || 'Rapor verileri alınamadı.');
    setLoading(false);
  }, [start, end]);

  useEffect(() => {
    void load();
  }, [load]);

  const applyPreset = (d: number) => {
    setDays(d);
    setStart(shiftDays(today, -(d - 1)));
    setEnd(today);
  };

  const handleExportSummaryCsv = async () => {
    if (!data) return;
    try {
      await downloadEtutCsv({
        filename: `etut_salon_ozet_${start}_${end}`,
        headers: ['Salon', 'Kod', 'Durum', 'Doluluk %', 'Dolu Masa', 'Boş Masa', 'Toplam Masa', 'Katılım %'],
        rows: data.salon_karsilastirma.map((s) => [
          s.ad,
          s.kod,
          s.durum_label,
          s.doluluk_orani,
          s.dolu_masa,
          s.bos_masa ?? Math.max(0, s.toplam_masa - s.dolu_masa),
          s.toplam_masa,
          s.katilim_orani,
        ]),
      });
      showToast('success', 'Salon özeti CSV olarak indirildi.');
    } catch {
      showToast('error', 'Dışa aktarma başarısız oldu.');
    }
  };

  const triggerDownload = async (key: string, url: string, fallbackName: string, label: string) => {
    setDownloading(key);
    try {
      await downloadEtutExportFile(url, fallbackName);
      showToast('success', `${label} indirildi.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Dosya indirilemedi.');
    } finally {
      setDownloading(null);
    }
  };

  const hallChartData = useMemo(() => {
    return (data?.salon_karsilastirma || []).map((s) => ({
      name: s.ad,
      Dolu: s.dolu_masa,
      Boş: s.bos_masa ?? Math.max(0, (s.aktif_masa ?? s.toplam_masa) - s.dolu_masa),
      Bakım: s.bakim_masa ?? 0,
      dolulukOrani: s.doluluk_orani,
    }));
  }, [data]);

  const lockerDonutData = useMemo(() => {
    const d = data?.dolap_dagilim;
    if (!d) {
      const assigned = data?.kpi.atanmis_dolap ?? 0;
      const total = data?.kpi.toplam_dolap ?? 0;
      return [
        { name: 'Dolu', value: assigned, color: '#0262a7' },
        { name: 'Boş', value: Math.max(0, total - assigned), color: '#10b981' },
      ].filter((x) => x.value > 0);
    }
    return [
      { name: 'Dolu', value: d.assigned, color: '#0262a7' },
      { name: 'Boş', value: d.available, color: '#10b981' },
      { name: 'Bakımda', value: d.maintenance, color: '#f59e0b' },
      { name: 'Kullanım Dışı', value: d.out_of_service, color: '#ef4444' },
    ].filter((x) => x.value > 0);
  }, [data]);

  const trendChartData = useMemo(() => {
    return (data?.trend || []).map((pt) => ({
      tarih: shortDateTr(pt.tarih),
      fullDate: pt.tarih,
      katilim: pt.katilim_orani,
      kayit: pt.toplam_kayit,
    }));
  }, [data]);

  const hasTrendActivity = useMemo(
    () => (data?.trend || []).some((pt) => pt.toplam_kayit > 0),
    [data],
  );

  const peakHoursList = useMemo(() => {
    if (!data) return [] as string[];
    const set = new Set<string>(data.en_yogun_saatler.map((p) => p.saat));
    if (set.size === 0) return ['09:00', '14:00', '18:00'];
    return Array.from(set).sort();
  }, [data]);

  const maxHeat = useMemo(() => {
    if (!data || data.en_yogun_saatler.length === 0) return 1;
    return Math.max(1, ...data.en_yogun_saatler.map((p) => p.yogunluk));
  }, [data]);

  const heatLookup = useMemo(() => {
    const m = new Map<string, number>();
    data?.en_yogun_saatler.forEach((p) => m.set(`${p.gun}-${p.saat}`, p.yogunluk));
    return m;
  }, [data]);

  const totalLockers = data?.kpi.toplam_dolap ?? 0;
  const assignedLockers = data?.kpi.atanmis_dolap ?? 0;
  const lockerFillPct = totalLockers ? Math.round((assignedLockers / totalLockers) * 100) : 0;
  const keyGiven = data?.dolap_dagilim?.key_given ?? data?.kpi.anahtar_teslim ?? 0;
  const keyPending = data?.dolap_dagilim?.key_pending ?? data?.kpi.anahtar_bekleyen ?? 0;
  const keyTotal = keyGiven + keyPending;
  const keyGivenPct = keyTotal ? Math.round((keyGiven / keyTotal) * 100) : 0;

  return (
    <EtutShell
      activeTab="raporlar"
      title="Analiz & Raporlar"
      subtitle="Salon kapasiteleri, dolap ve anahtar dağılımı, canlı grafikler ve tek merkezden dışa aktarma"
      actions={
        <>
          <button type="button" className="etut-btn" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} /> Yenile
          </button>
          <button type="button" className="etut-btn is-primary" disabled={!data} onClick={() => void handleExportSummaryCsv()}>
            <Download size={15} /> Salon Özeti CSV
          </button>
        </>
      }
    >
      {/* Filtre & Hızlı Çıktı Çubuğu */}
      <div className="etut-toolbar" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {[7, 14, 30, 90].map((d) => (
            <button key={d} type="button" className={`etut-btn is-sm ${days === d ? 'is-primary' : ''}`} onClick={() => applyPreset(d)}>
              Son {d} Gün
            </button>
          ))}
          <AppDatePicker
            size="small"
            style={{ width: 148 }}
            value={start}
            allowClear={false}
            onChange={(val) => { setDays(0); if (val) setStart(val); }}
          />
          <AppDatePicker
            size="small"
            style={{ width: 148 }}
            value={end}
            allowClear={false}
            onChange={(val) => { setDays(0); if (val) setEnd(val); }}
          />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <button
            type="button"
            className="etut-btn is-sm"
            disabled={downloading !== null}
            onClick={() => void triggerDownload('seat_pdf', etutExportUrl('seating-plan', { sort: 'seat', status: 'all', format: 'pdf' }), 'oturma_plani.pdf', 'Oturma Planı (PDF)')}
          >
            <Download size={13} /> Oturma Planı PDF
          </button>
          <button
            type="button"
            className="etut-btn is-sm"
            disabled={downloading !== null}
            onClick={() => void triggerDownload('locker_pdf', etutExportUrl('lockers', { sort: 'locker', status: 'all', format: 'pdf' }), 'dolap_plani.pdf', 'Dolap Planı (PDF)')}
          >
            <Download size={13} /> Dolaplar PDF
          </button>
          <button
            type="button"
            className="etut-btn is-sm"
            disabled={downloading !== null}
            onClick={() => void triggerDownload('sched_pdf', etutExportUrl('schedule', { format: 'pdf' }), 'etut_program.pdf', 'Çalışma Programı (PDF)')}
          >
            <Download size={13} /> Program PDF
          </button>
        </div>
      </div>

      {error && <div className="etut-banner"><span>{error}</span></div>}

      {/* Üst 4 Modern KPI Kartı */}
      <section className="etut-kpi-grid">
        <div className="etut-kpi">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%' }}>
            <div style={{ width: 42, height: 42, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'rgba(2, 98, 167, 0.12)', color: 'var(--etut-primary)', flexShrink: 0 }}>
              <TrendingUp size={20} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="etut-kpi-label">Salon Doluluk</div>
              <div className="etut-kpi-val">%{data?.kpi.ortalama_doluluk ?? 0}</div>
              <div className="etut-kpi-hint">
                {data?.kpi.dolu_masa ?? 0} dolu / {data?.kpi.toplam_masa ?? 0} toplam masa
              </div>
            </div>
          </div>
        </div>

        <div className="etut-kpi">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%' }}>
            <div style={{ width: 42, height: 42, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'rgba(16, 185, 129, 0.14)', color: '#059669', flexShrink: 0 }}>
              <Armchair size={20} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="etut-kpi-label">Müsait Boş Masa</div>
              <div className="etut-kpi-val" style={{ color: '#059669' }}>{data?.kpi.bos_masa ?? 0}</div>
              <div className="etut-kpi-hint">
                {data?.kpi.bakim_masa ? `${data.kpi.bakim_masa} masa bakımda` : 'Bakımda masa yok'}
              </div>
            </div>
          </div>
        </div>

        <div className="etut-kpi">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%' }}>
            <div style={{ width: 42, height: 42, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'rgba(56, 189, 248, 0.16)', color: '#0284c7', flexShrink: 0 }}>
              <Box size={20} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="etut-kpi-label">Dolap Kullanım</div>
              <div className="etut-kpi-val">%{lockerFillPct}</div>
              <div className="etut-kpi-hint">
                {assignedLockers}/{totalLockers} dolu · {data?.kpi.bos_dolap ?? Math.max(0, totalLockers - assignedLockers)} boş
              </div>
            </div>
          </div>
        </div>

        <div className="etut-kpi">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%' }}>
            <div style={{ width: 42, height: 42, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'rgba(245, 158, 11, 0.16)', color: '#d97706', flexShrink: 0 }}>
              <UserCheck size={20} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="etut-kpi-label">İzin / Anahtar</div>
              <div className="etut-kpi-val">{data?.kpi.aktif_izinli_ogrenci ?? 0} / {keyPending}</div>
              <div className="etut-kpi-hint">İzinli · anahtar bekliyor</div>
            </div>
          </div>
        </div>
      </section>

      {/* Satır 1: Salon Doluluk/Boşluk Bar Chart + Dolap & Anahtar Donut */}
      <div className="etut-row-2">
        <section className="etut-card" style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Salon Bazlı Masa Dağılımı</h2>
              <div style={{ fontSize: 11.5, color: 'var(--etut-muted)' }}>Dolu, boş ve bakımdaki masaların canlı karşılaştırması</div>
            </div>
          </div>
          {hallChartData.length === 0 ? (
            <div className="etut-empty">Salon verisi bulunamadı.</div>
          ) : (
            <div style={{ width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
              <div style={{ width: '100%', minWidth: Math.max(320, hallChartData.length * 72), height: 268 }}>
                <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 420, height: 268 }}>
                  <BarChart data={hallChartData} margin={{ top: 8, right: 16, left: -12, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" vertical={false} />
                    <XAxis
                      dataKey="name"
                      interval={0}
                      angle={-16}
                      textAnchor="end"
                      height={44}
                      tickFormatter={(v: string) => v.replace('Kütüphane-', 'Ktp-')}
                      tick={{ fontSize: 11, fill: 'var(--etut-muted)' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis tick={{ fontSize: 11.5, fill: 'var(--etut-muted)' }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip
                      cursor={{ fill: 'rgba(2, 98, 167, 0.06)' }}
                      contentStyle={{
                        background: 'var(--etut-card)',
                        border: '1px solid var(--etut-border)',
                        borderRadius: 12,
                        fontSize: 12,
                        boxShadow: '0 10px 28px -8px rgba(15,23,42,0.24)',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="Dolu" stackId="a" fill="#0262a7" radius={[0, 0, 4, 4]} isAnimationActive={false} />
                    <Bar dataKey="Boş" stackId="a" fill="#10b981" isAnimationActive={false} />
                    <Bar dataKey="Bakım" stackId="a" fill="#f59e0b" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </section>

        <section className="etut-card" style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Dolap & Anahtar Durumu</h2>
              <div style={{ fontSize: 11.5, color: 'var(--etut-muted)' }}>Toplam {totalLockers} dolabın anlık dağılımı</div>
            </div>
            <KeyRound size={16} style={{ color: 'var(--etut-muted)' }} />
          </div>

          <div className="etut-donut-grid">
            <div style={{ width: '100%', height: 210, minWidth: 0 }}>
              <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 220, height: 210 }}>
                <PieChart>
                  <Pie
                    data={lockerDonutData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={80}
                    paddingAngle={3}
                  >
                    {lockerDonutData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} stroke="none" />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      background: 'var(--etut-card)',
                      border: '1px solid var(--etut-border)',
                      borderRadius: 12,
                      fontSize: 12,
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {lockerDonutData.map((item) => (
                <div key={item.name} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <i style={{ width: 9, height: 9, borderRadius: 999, background: item.color, display: 'inline-block' }} />
                    {item.name}
                  </span>
                  <strong className="etut-num">{item.value}</strong>
                </div>
              ))}
              <div style={{ borderTop: '1px solid var(--etut-border)', paddingTop: 10, marginTop: 2 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 5 }}>
                  <span style={{ color: 'var(--etut-muted)' }}>Anahtar Teslim Oranı</span>
                  <strong className="etut-num">%{keyGivenPct}</strong>
                </div>
                <div className="etut-progress"><span style={{ width: `${keyGivenPct}%`, background: '#10b981' }} /></div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--etut-muted)', marginTop: 5 }}>
                  <span>Teslim: {keyGiven}</span>
                  <span>Bekleyen: {keyPending}</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Satır 2: Katılım Trendi (AreaChart) + En Yoğun Saatler */}
      <div className="etut-row-2">
        <section className="etut-card" style={{ minWidth: 0 }}>
          <div style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Etüt Katılım Trendi</h2>
            <div style={{ fontSize: 11.5, color: 'var(--etut-muted)' }}>Seçili tarih aralığında günlük katılım yüzdesi</div>
          </div>
          {!hasTrendActivity ? (
            <div className="etut-empty">Bu tarih aralığında henüz oturum/yoklama kaydı yok.</div>
          ) : (
            <div style={{ width: '100%', height: 220, minWidth: 0 }}>
              <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 520, height: 220 }}>
                <AreaChart data={trendChartData} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                  <defs>
                    <linearGradient id="etutTrendGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0262a7" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#0262a7" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" vertical={false} />
                  <XAxis dataKey="tarih" tick={{ fontSize: 11, fill: 'var(--etut-muted)' }} axisLine={false} tickLine={false} minTickGap={16} />
                  <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: 'var(--etut-muted)' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val) => [`%${val}`, 'Katılım']}
                    contentStyle={{
                      background: 'var(--etut-card)',
                      border: '1px solid var(--etut-border)',
                      borderRadius: 12,
                      fontSize: 12,
                    }}
                  />
                  <Area type="monotone" dataKey="katilim" stroke="#0262a7" strokeWidth={2.5} fill="url(#etutTrendGrad)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="etut-card">
          <div style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>En Yoğun Saatler</h2>
            <div style={{ fontSize: 11.5, color: 'var(--etut-muted)' }}>Gün ve saat dilimine göre katılım yoğunluğu</div>
          </div>
          <div className="etut-heat-wrap">
            <div className="etut-heat-grid">
              <span />
              {DAYS_SHORT.map((d) => <strong key={d} style={{ textAlign: 'center', color: 'var(--etut-muted)' }}>{d}</strong>)}
              {peakHoursList.map((hr) => (
                <div key={hr} style={{ display: 'contents' }}>
                  <span className="etut-num" style={{ color: 'var(--etut-muted)' }}>{hr}</span>
                  {DAYS_SHORT.map((d, di) => {
                    const val = heatLookup.get(`${di}-${hr}`) || 0;
                    const alpha = val === 0 ? 0.06 : Math.min(0.92, 0.2 + (val / maxHeat) * 0.72);
                    return (
                      <div
                        key={`${di}-${hr}`}
                        className="etut-heat-cell"
                        title={`${d} ${hr}: ${val} öğrenci`}
                        style={{
                          background: `rgba(2, 98, 167, ${alpha})`,
                          color: alpha > 0.5 ? '#ffffff' : 'var(--etut-text)',
                        }}
                      >
                        {val > 0 ? val : '·'}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Salon Detay Tablosu (tekrarlı genel dolap sütunu kaldırıldı!) */}
      <section className="etut-table-wrap etut-salon-table-wrap">
        <table className="etut-table">
          <thead>
            <tr>
              <th>Salon</th>
              <th>Dolu</th>
              <th>Boş</th>
              <th>Doluluk</th>
              <th>Durum</th>
            </tr>
          </thead>
          <tbody>
            {!data || data.salon_karsilastirma.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--etut-muted)' }}>Salon verisi yok.</td></tr>
            ) : (
              data.salon_karsilastirma.map((s) => (
                <tr key={s.id}>
                  <td style={{ whiteSpace: 'nowrap' }}><strong>{s.ad}</strong></td>
                  <td className="etut-num">{s.dolu_masa}</td>
                  <td className="etut-num" style={{ color: '#059669', fontWeight: 600 }}>
                    {s.bos_masa ?? Math.max(0, (s.aktif_masa ?? s.toplam_masa) - s.dolu_masa)}
                  </td>
                  <td style={{ minWidth: 96 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div className="etut-progress" style={{ flex: 1 }}>
                        <span style={{ width: `${s.doluluk_orani}%` }} />
                      </div>
                      <strong className="etut-num" style={{ fontSize: 11.5 }}>%{s.doluluk_orani}</strong>
                    </div>
                  </td>
                  <td>
                    <span className={`etut-badge ${s.durum === 'ACTIVE' ? 'is-good' : s.durum === 'MAINTENANCE' ? 'is-warn' : 'is-muted'}`}>
                      {s.durum_label}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      <EtutToast toast={toast} />
    </EtutShell>
  );
}
