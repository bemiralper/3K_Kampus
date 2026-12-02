'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import {
  approveHakedis,
  bordroAktar,
  cancelHakedis,
  fetchHakedis,
  resolveDersLabel,
  seedUcretKurallari,
  type BirebirHakedis,
} from '@/lib/ozel-ders-api';
import { useOzelDersMeta } from './useOzelDersMeta';
import { useOzelDersToast } from './OzelDersToast';
import { useDersDisplayPref } from './useDersDisplayPref';
import {
  Badge,
  EmptyState,
  PageHeader,
  SkeletonRows,
  formatCurrency,
  hakedisDurumTone,
} from './ozelDersUi';
import {
  IconCheckCircle,
  IconChevronLeft,
  IconChevronRight,
  IconFilter,
  IconRefresh,
  IconSearch,
  IconSend,
  IconWallet,
  IconWand,
  IconXCircle,
} from './icons';
import './ozel-ders.css';

dayjs.locale('tr');

const MONTHS = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
];

const STATUS_OPTIONS = [
  { value: '', label: 'Tümü' },
  { value: 'TASLAK', label: 'Taslak' },
  { value: 'ONAYLANDI', label: 'Onaylandı' },
  { value: 'BORDOYA_ISLENDI', label: 'Bordroya işlendi' },
  { value: 'IPTAL', label: 'İptal' },
] as const;

function uniqueSorted(values: string[]) {
  return Array.from(new Set(values.map((v) => v.trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'tr'),
  );
}

export default function HakedisTakibiClient() {
  const { ready, error: metaError } = useOzelDersMeta();
  const { show, node: toastNode } = useOzelDersToast();
  const { useKisaAd, setUseKisaAd } = useDersDisplayPref();

  const [yil, setYil] = useState(dayjs().year());
  const [yilInput, setYilInput] = useState(String(dayjs().year()));
  const [ay, setAy] = useState(dayjs().month() + 1);
  const [durum, setDurum] = useState('TASLAK');
  const [query, setQuery] = useState('');
  const [ogretmen, setOgretmen] = useState('');
  const [ogrenci, setOgrenci] = useState('');
  const [ders, setDers] = useState('');
  const [rows, setRows] = useState<BirebirHakedis[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    if (!ready) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const data = await fetchHakedis({ yil, ay });
      if (seq !== loadSeq.current) return;
      setRows(data);
      setSelected(new Set());
    } catch (e) {
      if (seq !== loadSeq.current) return;
      show(e instanceof Error ? e.message : 'Yüklenemedi', 'error');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [ready, yil, ay, show]);

  useEffect(() => {
    load();
  }, [load]);

  const options = useMemo(() => ({
    ogretmenler: uniqueSorted(rows.map((r) => r.ogretmen_ad || '')),
    ogrenciler: uniqueSorted(rows.map((r) => r.ogrenci_ad || '')),
    dersler: uniqueSorted(rows.map((r) => resolveDersLabel(r, useKisaAd))),
  }), [rows, useKisaAd]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr');
    return rows.filter((r) => {
      if (durum && r.durum !== durum) return false;
      if (ogretmen && r.ogretmen_ad !== ogretmen) return false;
      if (ogrenci && (r.ogrenci_ad || '') !== ogrenci) return false;
      if (ders && resolveDersLabel(r, useKisaAd) !== ders) return false;
      if (!q) return true;
      const haystack = [
        r.ogretmen_ad,
        r.ogrenci_ad,
        r.ders_ad,
        r.ders_kisa_ad,
        r.aciklama,
        r.durum_display,
      ].join(' ').toLocaleLowerCase('tr');
      return haystack.includes(q);
    });
  }, [rows, durum, ogretmen, ogrenci, ders, query, useKisaAd]);

  const summary = useMemo(() => {
    const active = rows.filter((r) => r.durum !== 'IPTAL');
    return {
      total: active.reduce((s, r) => s + (r.tutar || 0), 0),
      taslak: rows.filter((r) => r.durum === 'TASLAK').length,
      onayli: rows.filter((r) => r.durum === 'ONAYLANDI').length,
      bordroya: rows.filter((r) => r.durum === 'BORDOYA_ISLENDI').length,
      iptal: rows.filter((r) => r.durum === 'IPTAL').length,
    };
  }, [rows]);

  const visibleTotal = filtered
    .filter((r) => r.durum !== 'IPTAL')
    .reduce((s, r) => s + (r.tutar || 0), 0);
  const selectableIds = filtered.filter((r) => r.durum === 'TASLAK').map((r) => r.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));
  const hasClientFilter = Boolean(query || ogretmen || ogrenci || ders || durum !== 'TASLAK');

  function shiftMonth(delta: number) {
    const next = dayjs(`${yil}-${String(ay).padStart(2, '0')}-01`).add(delta, 'month');
    setYil(next.year());
    setYilInput(String(next.year()));
    setAy(next.month() + 1);
  }

  function clearFilters() {
    setDurum('TASLAK');
    setQuery('');
    setOgretmen('');
    setOgrenci('');
    setDers('');
    setSelected(new Set());
  }

  function toggleAll() {
    setSelected((prev) => {
      if (allSelected) {
        const next = new Set(prev);
        selectableIds.forEach((id) => next.delete(id));
        return next;
      }
      return new Set([...prev, ...selectableIds]);
    });
  }

  function toggleOne(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function onApprove(id: number) {
    setBusy(true);
    try {
      await approveHakedis(id);
      show(`Hakediş #${id} onaylandı.`);
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Onay başarısız', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function onCancel(id: number) {
    if (!window.confirm(`Hakediş #${id} kaydını iptal etmek istediğinize emin misiniz?`)) {
      return;
    }
    setBusy(true);
    try {
      await cancelHakedis(id);
      show(`Hakediş #${id} iptal edildi.`);
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : 'İptal başarısız', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function onBulkApprove() {
    const ids = selectableIds.filter((id) => selected.has(id));
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const results = await Promise.allSettled(ids.map((id) => approveHakedis(id)));
      const ok = results.filter((r) => r.status === 'fulfilled').length;
      const firstError = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (firstError) {
        const reason = firstError.reason instanceof Error ? firstError.reason.message : 'Bilinmeyen hata';
        show(`${ok}/${ids.length} hakediş onaylandı. Onaylanamayan: ${ids.length - ok} (${reason})`, 'error');
      } else {
        show(`${ok}/${ids.length} hakediş onaylandı.`);
      }
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function onBordro() {
    const donem = `${MONTHS[ay - 1]} ${yil}`;
    if (
      !window.confirm(
        `${donem} dönemindeki TÜM onaylı hakedişler öğretmen bordrolarına aktarılacak.\n\n` +
          'Aktarılan kayıtlar kilitlenir; bu işlem buradan geri alınamaz. Devam edilsin mi?',
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const result = await bordroAktar(yil, ay);
      show(`Bordroya aktarıldı: ${result.hakedis_linked} hakediş, ${result.bordro_updated} bordro satırı.`);
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Aktarım başarısız', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function onSeed() {
    if (
      !window.confirm(
        'Kurumunuz için eksik varsayılan ücret kuralları oluşturulacak. Mevcut kurallar değiştirilmez. Devam edilsin mi?',
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const r = await seedUcretKurallari('kurum');
      show(r.created ? `${r.created} varsayılan ücret kuralı oluşturuldu.` : 'Eksik ücret kuralı yok.');
    } catch (e) {
      show(e instanceof Error ? e.message : 'Seed başarısız', 'error');
    } finally {
      setBusy(false);
    }
  }

  const selectedVisible = selectableIds.filter((id) => selected.has(id)).length;

  return (
    <div className="od-scope od-hakedis">
      {toastNode}

      <PageHeader
        icon={<IconWallet size={19} />}
        title="Hakediş Takibi"
        description="Dönemdeki özel ders hakedişlerini filtreleyin, onaylayın ve bordroya aktarın."
        actions={
          <>
            <button
              type="button"
              className={`od-btn od-btn-secondary od-btn-sm${useKisaAd ? ' is-active-pref' : ''}`}
              onClick={() => setUseKisaAd(!useKisaAd)}
              aria-pressed={useKisaAd}
              title="Kısa ad göster (Fizik-1 → Fizik)"
            >
              {useKisaAd ? 'Kısa ad' : 'Uzun ad'}
            </button>
            <button type="button" className="od-btn od-btn-ghost od-btn-sm" onClick={onSeed} disabled={busy}>
              <IconWand size={14} /> Ücret kuralları
            </button>
            <button type="button" className="od-btn od-btn-success" onClick={onBordro} disabled={busy || summary.onayli === 0}>
              <IconSend size={15} /> Bordroya aktar
              {summary.onayli > 0 ? <span className="od-hk-count">{summary.onayli}</span> : null}
            </button>
          </>
        }
      />

      {metaError && <div className="od-banner-error">{metaError}</div>}

      <div className="od-hk-cards">
        <button type="button" className={`od-hk-card is-money${durum === '' ? ' is-active' : ''}`} onClick={() => setDurum('')}>
          <span>Dönem toplamı</span>
          <strong>{formatCurrency(summary.total)}</strong>
          <small>İptal hariç</small>
        </button>
        <button type="button" className={`od-hk-card is-draft${durum === 'TASLAK' ? ' is-active' : ''}`} onClick={() => setDurum('TASLAK')}>
          <span>Taslak</span>
          <strong>{summary.taslak}</strong>
          <small>Onay bekleyen</small>
        </button>
        <button type="button" className={`od-hk-card is-approved${durum === 'ONAYLANDI' ? ' is-active' : ''}`} onClick={() => setDurum('ONAYLANDI')}>
          <span>Onaylı</span>
          <strong>{summary.onayli}</strong>
          <small>Aktarılmaya hazır</small>
        </button>
        <button type="button" className={`od-hk-card is-posted${durum === 'BORDOYA_ISLENDI' ? ' is-active' : ''}`} onClick={() => setDurum('BORDOYA_ISLENDI')}>
          <span>Bordroya işlendi</span>
          <strong>{summary.bordroya}</strong>
          <small>Maaş bordrosunda</small>
        </button>
      </div>

      <section className="od-hk-panel">
        <div className="od-hk-period">
          <button type="button" className="od-btn od-btn-secondary od-btn-icon" onClick={() => shiftMonth(-1)} aria-label="Önceki ay">
            <IconChevronLeft size={16} />
          </button>
          <div className="od-hk-period-label">
            <strong>{MONTHS[ay - 1]} {yil}</strong>
            <span>{rows.length} kayıt · {summary.iptal} iptal</span>
          </div>
          <button type="button" className="od-btn od-btn-secondary od-btn-icon" onClick={() => shiftMonth(1)} aria-label="Sonraki ay">
            <IconChevronRight size={16} />
          </button>
          <label className="od-hk-mini">
            Yıl
            <input
              type="number"
              className="od-input"
              min={2000}
              max={2100}
              value={yilInput}
              onChange={(e) => {
                setYilInput(e.target.value);
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n >= 2000 && n <= 2100) setYil(n);
              }}
              onBlur={() => setYilInput(String(yil))}
            />
          </label>
          <label className="od-hk-mini">
            Ay
            <select className="od-select" value={ay} onChange={(e) => setAy(Number(e.target.value))}>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>{m}</option>
              ))}
            </select>
          </label>
          <button type="button" className="od-btn od-btn-secondary od-btn-icon" onClick={load} disabled={loading || busy} title="Yenile">
            <IconRefresh size={15} />
          </button>
        </div>

        <div className="od-hk-filters">
          <label className="od-search od-hk-search">
            <IconSearch size={16} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Öğretmen, öğrenci, ders veya açıklama ara"
            />
          </label>
          <select className="od-select" value={ogretmen} onChange={(e) => setOgretmen(e.target.value)} aria-label="Öğretmen">
            <option value="">Tüm öğretmenler</option>
            {options.ogretmenler.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <select className="od-select" value={ogrenci} onChange={(e) => setOgrenci(e.target.value)} aria-label="Öğrenci">
            <option value="">Tüm öğrenciler</option>
            {options.ogrenciler.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <select className="od-select" value={ders} onChange={(e) => setDers(e.target.value)} aria-label="Ders">
            <option value="">Tüm dersler</option>
            {options.dersler.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          {hasClientFilter && (
            <button type="button" className="od-btn od-btn-ghost od-btn-sm" onClick={clearFilters}>
              <IconFilter size={14} /> Filtreyi temizle
            </button>
          )}
        </div>

        <div className="od-filter-pills" role="tablist" aria-label="Durum">
          {STATUS_OPTIONS.map((opt) => (
            <button
              key={opt.value || 'all'}
              type="button"
              className={`od-filter-pill${durum === opt.value ? ' active' : ''}`}
              onClick={() => setDurum(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      {selectedVisible > 0 && (
        <div className="od-bulk-bar">
          <IconCheckCircle size={15} />
          <strong>{selectedVisible}</strong> taslak seçildi
          <div style={{ flex: 1 }} />
          <button type="button" className="od-btn od-btn-secondary od-btn-sm" onClick={() => setSelected(new Set())}>
            Seçimi kaldır
          </button>
          <button type="button" className="od-btn od-btn-success od-btn-sm" onClick={onBulkApprove} disabled={busy}>
            <IconCheckCircle size={13} /> Seçilenleri onayla
          </button>
        </div>
      )}

      <div className="od-card">
        <div className="od-card-header">
          <h3>
            <IconWallet size={17} />
            {MONTHS[ay - 1]} kayıtları
          </h3>
          <div className="od-card-header-actions">
            <span className="od-hk-meta">{filtered.length} / {rows.length} kayıt</span>
            <span className="od-hk-meta od-hk-meta-strong">{formatCurrency(visibleTotal)}</span>
          </div>
        </div>
        <div className="od-card-body no-pad">
          {loading ? (
            <SkeletonRows rows={6} />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<IconWallet size={24} />}
              title="Kayıt yok"
              description={
                rows.length === 0
                  ? 'Seçili dönem için hakediş kaydı bulunamadı.'
                  : 'Bu filtreye uyan hakediş bulunamadı.'
              }
              action={rows.length > 0 ? (
                <button type="button" className="od-btn od-btn-secondary od-btn-sm" onClick={() => setDurum('')}>
                  Tüm durumları göster
                </button>
              ) : undefined}
            />
          ) : (
            <div className="od-table-scroll">
              <table className="od-table">
                <thead>
                  <tr>
                    <th className="od-th-check">
                      <input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={selectableIds.length === 0} aria-label="Görünen taslakları seç" />
                    </th>
                    <th>Tarih</th>
                    <th>Öğretmen</th>
                    <th>Öğrenci</th>
                    <th>Ders</th>
                    <th>Süre</th>
                    <th>Birim</th>
                    <th>Tutar</th>
                    <th>Durum</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => (
                    <tr key={r.id} className={selected.has(r.id) ? 'is-selected' : ''}>
                      <td>
                        {r.durum === 'TASLAK' && (
                          <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggleOne(r.id)} aria-label={`${r.ogretmen_ad} hakedişini seç`} />
                        )}
                      </td>
                      <td className="od-cell-time">
                        <span className="od-hk-date">{dayjs(r.tarih).format('D MMM')}</span>
                        <span className="od-hk-time">{r.start_time ? r.start_time.slice(0, 5) : ''}</span>
                      </td>
                      <td className="od-cell-primary">{r.ogretmen_ad}</td>
                      <td>{r.ogrenci_ad || '—'}</td>
                      <td>
                        <div className="od-hk-lesson">{resolveDersLabel(r, useKisaAd)}</div>
                        {r.aciklama && <div className="od-hk-note" title={r.aciklama}>{r.aciklama}</div>}
                      </td>
                      <td className="od-cell-muted">{r.sure_dk} dk</td>
                      <td className="od-cell-muted">{formatCurrency(r.birim_ucret)}</td>
                      <td className="od-price">{formatCurrency(r.tutar)}</td>
                      <td>
                        <Badge tone={hakedisDurumTone(r.durum)}>{r.durum_display}</Badge>
                      </td>
                      <td>
                        <div className="od-row-actions always-visible">
                          {r.durum === 'TASLAK' && (
                            <button type="button" className="od-btn od-btn-success od-btn-sm" onClick={() => onApprove(r.id)} disabled={busy}>
                              <IconCheckCircle size={13} /> Onayla
                            </button>
                          )}
                          {(r.durum === 'TASLAK' || r.durum === 'ONAYLANDI') && (
                            <button type="button" className="od-btn od-btn-danger od-btn-sm" title="İptal" onClick={() => onCancel(r.id)} disabled={busy}>
                              <IconXCircle size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
