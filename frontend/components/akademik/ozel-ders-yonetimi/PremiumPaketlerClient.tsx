'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { apiFetch } from '@/lib/api';
import {
  fetchPremiumKota,
  setPremiumKota,
  suggestPremiumSlots,
  type PremiumKota,
} from '@/lib/ozel-ders-api';
import { useOzelDersMeta } from './useOzelDersMeta';
import { useKurum } from '@/lib/contexts/KurumContext';
import { useOzelDersToast } from './OzelDersToast';
import { useAkademikWrite } from '../AkademikAccessContext';
import { Badge, EmptyState } from './ozelDersUi';
import { IconClock, IconPlus, IconStar, IconTrash, IconWand } from './icons';
import './ozel-ders.css';

type PremiumPaketBrief = { id: number; ad: string; kod: string };

export default function PremiumPaketlerClient() {
  const canWrite = useAkademikWrite();
  const { meta, ready, error: metaError } = useOzelDersMeta();
  const { activeKurum, activeSube } = useKurum();
  const contextKey = `${activeKurum?.id ?? ''}:${activeSube?.id ?? ''}`;
  const { show, node: toastNode } = useOzelDersToast();
  const uid = useId();

  const [paketler, setPaketler] = useState<PremiumPaketBrief[]>([]);
  const [paketId, setPaketId] = useState<number | null>(null);
  const [kotalar, setKotalar] = useState<PremiumKota[]>([]);
  const [rows, setRows] = useState<
    { ders_id: string; haftalik_adet: string; varsayilan_sure_dk: string }[]
  >([{ ders_id: '', haftalik_adet: '1', varsayilan_sure_dk: '60' }]);
  const [suggestions, setSuggestions] = useState<Record<string, unknown>[]>([]);
  const [saving, setSaving] = useState(false);
  const [kotaLoading, setKotaLoading] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  const loadPaketler = useCallback(async () => {
    if (!ready) return;
    setPaketler([]);
    setPaketId(null);
    setKotalar([]);
    setSuggestions([]);
    const res = await apiFetch<{
      success?: boolean;
      data?: PremiumPaketBrief[] | { results?: PremiumPaketBrief[] };
      results?: PremiumPaketBrief[];
    }>('/egitim-paketleri/api/premium-paketler/');
    const raw = (res as { data?: unknown }).data ?? (res as { results?: unknown }).results ?? res;
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray((raw as { results?: PremiumPaketBrief[] })?.results)
        ? (raw as { results: PremiumPaketBrief[] }).results
        : [];
    setPaketler(list as PremiumPaketBrief[]);
    setPaketId((list[0] as PremiumPaketBrief)?.id ?? null);
  }, [ready, contextKey]);

  const paketRef = useRef<number | null>(null);
  paketRef.current = paketId;

  const loadKota = useCallback(async () => {
    if (!paketId) return;
    setKotalar([]);
    setSuggestions([]);
    setKotaLoading(true);
    try {
      const data = await fetchPremiumKota(paketId);
      if (paketRef.current !== paketId) return;
      setKotalar(data);
      setSuggestions([]);
      setRows(
        data.length
          ? data.map((k) => ({
              ders_id: String(k.ders),
              haftalik_adet: String(k.haftalik_adet),
              varsayilan_sure_dk: String(k.varsayilan_sure_dk),
            }))
          : [{ ders_id: '', haftalik_adet: '1', varsayilan_sure_dk: '60' }],
      );
    } catch (e) {
      if (paketRef.current !== paketId) return;
      show(e instanceof Error ? e.message : 'Kota yüklenemedi', 'error');
    } finally {
      if (paketRef.current === paketId) setKotaLoading(false);
    }
  }, [paketId, show]);

  useEffect(() => {
    loadPaketler().catch((e) => show(e.message, 'error'));
  }, [loadPaketler, show]);

  useEffect(() => {
    void loadKota();
  }, [loadKota]);

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!paketId || !canWrite) return;
    const target = paketId;
    const incomplete = rows.filter((r) => !r.ders_id);
    const selectedRows = rows.filter((r) => r.ders_id);
    if (incomplete.length > 0 && (selectedRows.length > 0 || rows.length > 1)) {
      show('Ders seçilmemiş satırları seçin veya kaldırın.', 'error');
      return;
    }
    for (const r of selectedRows) {
      const adet = Number(r.haftalik_adet);
      const sure = Number(r.varsayilan_sure_dk);
      if (!Number.isFinite(adet) || adet < 1 || adet > 14) {
        show('Haftalık adet 1 ile 14 arasında olmalıdır.', 'error');
        return;
      }
      if (!Number.isFinite(sure) || sure < 10 || sure > 300) {
        show('Varsayılan süre 10 ile 300 dakika arasında olmalıdır.', 'error');
        return;
      }
    }
    setSaving(true);
    try {
      const payload = selectedRows.map((r) => ({
        ders_id: Number(r.ders_id),
        haftalik_adet: Math.round(Number(r.haftalik_adet)),
        varsayilan_sure_dk: Math.round(Number(r.varsayilan_sure_dk)),
      }));
      const seenDers = new Set<number>();
      for (const item of payload) {
        if (seenDers.has(item.ders_id)) {
          show('Aynı ders birden fazla satırda seçilemez.', 'error');
          setSaving(false);
          return;
        }
        seenDers.add(item.ders_id);
      }
      const data = await setPremiumKota(target, payload);
      if (paketRef.current === target) {
        setKotalar(data);
        setRows(
          data.map((k) => ({
            ders_id: String(k.ders),
            haftalik_adet: String(k.haftalik_adet),
            varsayilan_sure_dk: String(k.varsayilan_sure_dk),
          })),
        );
      }
      show('Kota kaydedildi.');
    } catch (err) {
      show(err instanceof Error ? err.message : 'Kayıt başarısız', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function onSuggest() {
    if (!paketId) return;
    const target = paketId;
    setSuggesting(true);
    try {
      const data = await suggestPremiumSlots(target);
      if (paketRef.current === target) setSuggestions(data);
    } catch (err) {
      show(err instanceof Error ? err.message : 'Öneri alınamadı', 'error');
    } finally {
      setSuggesting(false);
    }
  }

  const activePaket = paketler.find((p) => p.id === paketId) || null;
  const totalWeekly = kotalar.reduce((s, k) => s + (k.haftalik_adet || 0), 0);
  const totalMinutes = kotalar.reduce((s, k) => s + (k.haftalik_adet || 0) * (k.varsayilan_sure_dk || 0), 0);

  return (
    <div className="od-scope">
      {toastNode}

      {metaError && <div className="od-banner-error">{metaError}</div>}

      <div className="od-filters" style={{ justifyContent: 'space-between' }}>
        <div className="od-filter-field" style={{ flex: '1 1 260px', maxWidth: 420, minWidth: 0 }}>
          <label>Paket Kotaları (Premium Paket Seçimi)</label>
          <AuraSelect
            value={paketId != null ? String(paketId) : ''}
            disabled={saving}
            ariaLabel="Premium paket seçimi"
            placeholder="Paket seçin"
            onChange={(val) => setPaketId(val ? Number(val) : null)}
            options={[
              { value: '', label: 'Paket seçin' },
              ...paketler.map((p) => ({ value: String(p.id), label: p.ad })),
            ]}
          />
        </div>
        <button type="button" className="od-btn od-btn-secondary" onClick={onSuggest} disabled={!paketId || suggesting}>
          <IconWand size={15} /> {suggesting ? 'Öneri hazırlanıyor…' : 'Şablon Öner'}
        </button>
      </div>

      {activePaket && (
        <div className="od-card">
          <div className="od-card-body" style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <div className="od-avatar" style={{ background: 'linear-gradient(135deg, #0061a6, #0284c7)' }}>
              <IconStar size={17} />
            </div>
            <div style={{ minWidth: 140 }}>
              <div style={{ fontWeight: 700, fontSize: '0.96rem', color: 'var(--od-text)' }}>{activePaket.ad}</div>
              <div className="od-cell-muted">{activePaket.kod}</div>
            </div>
            <div className="od-insight-bar" style={{ padding: 0, background: 'transparent', flex: 1 }}>
              <span className="od-insight-item">
                <IconClock size={14} /> <strong>{totalWeekly}</strong> ders/hafta
              </span>
              <span className="od-insight-item">
                <IconClock size={14} /> <strong>{totalMinutes}</strong> dk/hafta
              </span>
              <span className="od-insight-item">
                <strong>{kotalar.length}</strong> tanımlı ders
              </span>
            </div>
            {kotalar.length > 0 && (
              <div className="od-entity-card-meta" style={{ width: '100%', marginTop: 2 }}>
                {kotalar.map((k) => (
                  <Badge key={k.id} tone="info">
                    {k.ders_ad} ×{k.haftalik_adet}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {paketId ? (
        <div className="od-card">
          <div className="od-card-header">
            <h3>
              <IconClock size={17} /> Haftalık Ders Kotası
            </h3>
          </div>
          <div className="od-card-body">
            <form className="od-form" onSubmit={onSave}>
              <div className="od-form-section-title">Ders satırları</div>
              {rows.map((row, idx) => {
                const countId = `${uid}-count-${idx}`;
                const minsId = `${uid}-mins-${idx}`;
                return (
                  <div className="od-form-row pp-quota-row" key={idx}>
                    <div className="od-form-group">
                      <label>Ders</label>
                      <AuraSelect
                        value={row.ders_id}
                        disabled={!canWrite}
                        ariaLabel={`${idx + 1}. satır dersi`}
                        placeholder="Seçin"
                        onChange={(val) =>
                          setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ders_id: val } : r)))
                        }
                        options={[
                          { value: '', label: 'Seçin' },
                          ...(meta?.dersler || []).map((d) => ({ value: String(d.id), label: d.ad })),
                        ]}
                      />
                    </div>
                    <div className="od-form-group">
                      <label htmlFor={countId}>Haftalık Adet</label>
                      <input
                        id={countId}
                        type="number"
                        min={1}
                        max={14}
                        disabled={!canWrite}
                        value={row.haftalik_adet}
                        onChange={(e) =>
                          setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, haftalik_adet: e.target.value } : r)))
                        }
                      />
                    </div>
                    <div className="od-form-group">
                      <label htmlFor={minsId}>Süre (dk)</label>
                      <input
                        id={minsId}
                        type="number"
                        min={10}
                        max={300}
                        step={5}
                        disabled={!canWrite}
                        value={row.varsayilan_sure_dk}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, varsayilan_sure_dk: e.target.value } : r)),
                          )
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className="od-btn od-btn-ghost od-btn-icon"
                      disabled={!canWrite || rows.length === 1}
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`${idx + 1}. satırı kaldır`}
                    >
                      <IconTrash size={15} />
                    </button>
                  </div>
                );
              })}
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="od-btn od-btn-secondary od-btn-sm"
                  disabled={!canWrite}
                  onClick={() => setRows((prev) => [...prev, { ders_id: '', haftalik_adet: '1', varsayilan_sure_dk: '60' }])}
                >
                  <IconPlus size={13} /> Satır Ekle
                </button>
                <div style={{ flex: 1 }} />
                <button
                  type="submit"
                  className="od-btn od-btn-primary"
                  disabled={!canWrite || !paketId || saving || kotaLoading}
                  title={!canWrite ? 'Salt okuma yetkisi' : undefined}
                >
                  {saving ? 'Kaydediliyor…' : 'Kotayı Kaydet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : (
        <div className="od-card">
          <EmptyState icon={<IconStar size={24} />} title="Bir premium paket seçin" description="Kota tanımlamak için yukarıdan bir premium paket seçin." />
        </div>
      )}

      {suggestions.length > 0 && (
        <div className="od-card">
          <div className="od-card-header">
            <h3>
              <IconWand size={17} /> Şablon İskeleti
            </h3>
          </div>
          <div className="od-card-body no-pad">
            <p style={{ padding: '0 18px', margin: '2px 0 10px', fontSize: '0.8rem', color: 'var(--od-muted)' }}>
              Öğretmen ve saatler Öğrenci Planları → Öğrenci Özel Ders ekranından doldurulur.
            </p>
            <div className="od-table-scroll">
              <table className="od-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Ders</th>
                    <th>Süre</th>
                  </tr>
                </thead>
                <tbody>
                  {suggestions.map((s, i) => (
                    <tr key={i}>
                      <td>{String(s.sira ?? i + 1)}</td>
                      <td className="od-cell-primary">{String(s.ders_ad ?? s.ders)}</td>
                      <td className="od-cell-muted">{String(s.sure_dk)} dk</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
