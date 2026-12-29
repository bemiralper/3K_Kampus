'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyRound, Plus, RefreshCw } from 'lucide-react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  LOCK_TYPE_LABELS,
  LOCKER_SIZE_LABELS,
  LOCKER_STATUS_LABELS,
  bulkCreateEtutLockers,
  createEtutLocker,
  deleteEtutLocker,
  fetchEtutLockers,
  fetchEtutOverview,
  patchEtutLocker,
  type EtutLocker,
  type LockerLockType,
  type LockerSize,
  type LockerStatus,
} from '@/lib/etut-merkezi-api';
import { EtutShell } from './EtutShell';
import { EtutConfirmModal, EtutOverlay, EtutToast } from './EtutModalStack';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';

export function DolaplarView() {
  const [lockers, setLockers] = useState<EtutLocker[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sizeFilter, setSizeFilter] = useState('');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Drawer: Tek / Toplu Ekle & Düzenle
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mode, setMode] = useState<'single' | 'bulk'>('bulk');
  const [editing, setEditing] = useState<EtutLocker | null>(null);
  const [form, setForm] = useState<{
    blok: string;
    dolap_no: string;
    prefix: string;
    start: string;
    count: string;
    boyut: LockerSize;
    kilit_tipi: LockerLockType;
    durum: LockerStatus;
    notlar: string;
  }>({
    blok: 'A Blok',
    dolap_no: '',
    prefix: 'D-',
    start: '1',
    count: '20',
    boyut: 'STANDARD',
    kilit_tipi: 'KEY',
    durum: 'AVAILABLE',
    notlar: '',
  });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<EtutLocker | null>(null);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const [ov, lk] = await Promise.all([
      fetchEtutOverview(),
      fetchEtutLockers({
        search: search.trim() || undefined,
        durum: statusFilter || undefined,
        boyut: sizeFilter || undefined,
      }),
    ]);
    if (ov.success && ov.data) setIsAdmin(ov.data.role.is_admin);
    if (lk.success && lk.data) setLockers(lk.data);
    else setError(lk.error || 'Dolaplar yüklenemedi.');
    setLoading(false);
  }, [search, statusFilter, sizeFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const previewText = useMemo(() => {
    const startNum = Number.parseInt(form.start, 10);
    const countNum = Number.parseInt(form.count, 10);
    if (!Number.isFinite(startNum) || startNum < 0 || !Number.isFinite(countNum) || countNum < 1 || countNum > 200) {
      return 'Geçerli başlangıç (≥0) ve adet (1–200) girin';
    }
    const endNum = startNum + countNum - 1;
    const p = (form.prefix || 'D-').trim();
    return `${p}${String(startNum).padStart(2, '0')} → ${p}${String(endNum).padStart(2, '0')} (${countNum} dolap)`;
  }, [form.prefix, form.start, form.count]);

  const grouped = useMemo(() => {
    const map = new Map<string, EtutLocker[]>();
    lockers.forEach((lk) => {
      const k = lk.blok || 'Genel';
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(lk);
    });
    return Array.from(map.entries());
  }, [lockers]);

  const counts = useMemo(() => ({
    total: lockers.length,
    available: lockers.filter((l) => l.durum === 'AVAILABLE').length,
    assigned: lockers.filter((l) => l.durum === 'ASSIGNED').length,
    maintenance: lockers.filter((l) => l.durum === 'MAINTENANCE' || l.durum === 'OUT_OF_SERVICE').length,
  }), [lockers]);

  const openAddDrawer = () => {
    setEditing(null);
    setMode('bulk');
    setDrawerOpen(true);
  };

  const openEditDrawer = (lk: EtutLocker) => {
    if (!isAdmin) return;
    setEditing(lk);
    setMode('single');
    setForm({
      ...form,
      blok: lk.blok,
      dolap_no: lk.dolap_no,
      boyut: lk.boyut,
      kilit_tipi: lk.kilit_tipi,
      durum: lk.durum,
      notlar: lk.notlar || '',
    });
    setDrawerOpen(true);
  };

  const handleSave = async () => {
    setSaving(true);
    let res;
    if (editing) {
      res = await patchEtutLocker(editing.id, {
        blok: form.blok,
        dolap_no: form.dolap_no,
        boyut: form.boyut,
        kilit_tipi: form.kilit_tipi,
        durum: form.durum,
        notlar: form.notlar,
      });
    } else if (mode === 'bulk') {
      res = await bulkCreateEtutLockers({
        blok: form.blok,
        prefix: form.prefix,
        start: Number.parseInt(form.start, 10),
        count: Number.parseInt(form.count, 10),
        boyut: form.boyut,
        kilit_tipi: form.kilit_tipi,
        durum: form.durum,
        notlar: form.notlar,
      });
    } else {
      res = await createEtutLocker({
        blok: form.blok,
        dolap_no: form.dolap_no.trim(),
        boyut: form.boyut,
        kilit_tipi: form.kilit_tipi,
        durum: form.durum,
        notlar: form.notlar,
      });
    }
    setSaving(false);
    if (res.success) {
      showToast('success', editing ? 'Dolap güncellendi.' : 'Dolaplar eklendi.');
      setDrawerOpen(false);
      void load();
    } else {
      showToast('error', res.error || 'İşlem başarısız.');
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete || deleting) return;
    setDeleting(true);
    const r = await deleteEtutLocker(confirmDelete.id);
    setDeleting(false);
    if (r.success) {
      showToast('success', `${confirmDelete.dolap_no} silindi.`);
      setConfirmDelete(null);
      setDrawerOpen(false);
      void load();
    } else {
      showToast('error', r.error || 'Silinemedi.');
    }
  };

  return (
    <EtutShell
      activeTab="dolaplar"
      title="Dolaplar"
      subtitle={isAdmin ? 'Fiziksel dolap envanteri ve bakım yönetimi' : 'Salt okunur dolap durumu görünümü'}
      isAdmin={isAdmin}
      actions={
        <>
          <button type="button" className="etut-btn" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} /> Yenile
          </button>
          {isAdmin && (
            <button type="button" className="etut-btn is-primary" onClick={openAddDrawer}>
              <Plus size={16} /> Dolap Ekle
            </button>
          )}
        </>
      }
    >
      {error && <div className="etut-banner"><span>{error}</span></div>}

      <section className="etut-kpi-grid">
        {[
          { key: '', label: 'Toplam Dolap', val: counts.total },
          { key: 'AVAILABLE', label: 'Müsait', val: counts.available },
          { key: 'ASSIGNED', label: 'Atanmış', val: counts.assigned },
          { key: 'MAINTENANCE', label: 'Bakımda / Hizmet Dışı', val: counts.maintenance },
        ].map((k) => (
          <button
            key={k.label}
            type="button"
            className={`etut-kpi ${statusFilter === k.key ? 'is-selected' : ''}`}
            onClick={() => setStatusFilter(k.key)}
          >
            <div>
              <div className="etut-kpi-label">{k.label}</div>
              <div className="etut-kpi-val">{k.val}</div>
            </div>
          </button>
        ))}
      </section>

      <div className="etut-toolbar">
        <input className="etut-input" style={{ maxWidth: 280 }} placeholder="Dolap no veya blok ara…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div style={{ width: 168 }}>
          <AuraSelect
            size="sm"
            value={sizeFilter}
            placeholder="Tüm Boyutlar"
            ariaLabel="Dolap boyutu filtresi"
            options={[
              { value: '', label: 'Tüm Boyutlar' },
              ...(Object.keys(LOCKER_SIZE_LABELS) as LockerSize[]).map((s) => ({
                value: s,
                label: LOCKER_SIZE_LABELS[s],
              })),
            ]}
            onChange={setSizeFilter}
          />
        </div>
      </div>

      {loading && lockers.length === 0 ? (
        <PageLoadingCard label="Dolaplar yükleniyor…" />
      ) : grouped.length === 0 ? (
        <div className="etut-empty">Kayıtlı dolap bulunamadı.</div>
      ) : (
        grouped.map(([blok, list]) => (
          <section key={blok} className="etut-card">
            <h2 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700 }}>
              {blok} <span style={{ color: 'var(--etut-muted)', fontWeight: 500 }}>({list.length})</span>
            </h2>
            <div className="etut-locker-grid">
              {list.map((lk) => {
                const cls = lk.durum === 'AVAILABLE' ? 'is-available' : lk.durum === 'ASSIGNED' ? 'is-assigned' : lk.durum === 'MAINTENANCE' ? 'is-maintenance' : 'is-out';
                return (
                  <button key={lk.id} type="button" className={`etut-locker-tile ${cls}`} onClick={() => openEditDrawer(lk)}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13 }}>{lk.dolap_no}</strong>
                      {lk.aktif_atama?.anahtar_durumu === 'GIVEN' && <KeyRound size={12} />}
                    </div>
                    <span style={{ fontSize: 11.5, color: 'var(--etut-muted)' }}>{lk.boyut_label} · {lk.durum_label}</span>
                    {lk.aktif_atama && (
                      <span style={{ fontSize: 11, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {lk.aktif_atama.ogrenci_adi}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        ))
      )}

      <EtutOverlay
        open={drawerOpen}
        variant="drawer"
        title={editing ? `Dolap Düzenle · ${editing.dolap_no}` : 'Dolap Ekle'}
        onClose={() => setDrawerOpen(false)}
        footer={
          <>
            {editing && (
              <button type="button" className="etut-btn is-danger" style={{ marginRight: 'auto' }} onClick={() => setConfirmDelete(editing)}>
                Sil
              </button>
            )}
            <button type="button" className="etut-btn" onClick={() => setDrawerOpen(false)}>İptal</button>
            <button type="button" className="etut-btn is-primary" disabled={saving} onClick={() => void handleSave()}>
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </>
        }
      >
        {!editing && (
          <div className="etut-toolbar">
            <button type="button" className={`etut-btn is-sm ${mode === 'bulk' ? 'is-primary' : ''}`} onClick={() => setMode('bulk')}>Toplu Ekle</button>
            <button type="button" className={`etut-btn is-sm ${mode === 'single' ? 'is-primary' : ''}`} onClick={() => setMode('single')}>Tek Dolap</button>
          </div>
        )}
        <div className="etut-field">
          <label htmlFor="lk-blok">Blok</label>
          <input id="lk-blok" className="etut-input" value={form.blok} onChange={(e) => setForm({ ...form, blok: e.target.value })} />
        </div>
        {mode === 'bulk' && !editing ? (
          <>
            <div className="etut-row-2">
              <div className="etut-field"><label htmlFor="lk-prefix">Önek</label><input id="lk-prefix" className="etut-input" value={form.prefix} onChange={(e) => setForm({ ...form, prefix: e.target.value })} /></div>
              <div className="etut-field"><label htmlFor="lk-start">Başlangıç</label><input id="lk-start" type="number" min={0} className="etut-input" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} /></div>
            </div>
            <div className="etut-field"><label htmlFor="lk-count">Adet (1–200)</label><input id="lk-count" type="number" min={1} max={200} className="etut-input" value={form.count} onChange={(e) => setForm({ ...form, count: e.target.value })} /></div>
            <div className="etut-badge" style={{ width: '100%', justifyContent: 'center', padding: '10px 12px' }}>Önizleme: {previewText}</div>
          </>
        ) : (
          <div className="etut-field"><label htmlFor="lk-no">Dolap No</label><input id="lk-no" className="etut-input" value={form.dolap_no} onChange={(e) => setForm({ ...form, dolap_no: e.target.value })} /></div>
        )}
        <div className="etut-row-2">
          <div className="etut-field">
            <label htmlFor="lk-boyut">Boyut</label>
            <AuraSelect
              id="lk-boyut"
              size="sm"
              value={form.boyut}
              options={(Object.keys(LOCKER_SIZE_LABELS) as LockerSize[]).map((s) => ({
                value: s,
                label: LOCKER_SIZE_LABELS[s],
              }))}
              onChange={(val) => setForm({ ...form, boyut: val as LockerSize })}
            />
          </div>
          <div className="etut-field">
            <label htmlFor="lk-kilit">Kilit Tipi</label>
            <AuraSelect
              id="lk-kilit"
              size="sm"
              value={form.kilit_tipi}
              options={(Object.keys(LOCK_TYPE_LABELS) as LockerLockType[]).map((s) => ({
                value: s,
                label: LOCK_TYPE_LABELS[s],
              }))}
              onChange={(val) => setForm({ ...form, kilit_tipi: val as LockerLockType })}
            />
          </div>
        </div>
        <div className="etut-field">
          <label htmlFor="lk-durum">Durum</label>
          <AuraSelect
            id="lk-durum"
            size="sm"
            value={form.durum}
            options={(Object.keys(LOCKER_STATUS_LABELS) as LockerStatus[]).map((s) => ({
              value: s,
              label: LOCKER_STATUS_LABELS[s],
            }))}
            onChange={(val) => setForm({ ...form, durum: val as LockerStatus })}
          />
        </div>
        <div className="etut-field">
          <label htmlFor="lk-not">Notlar</label>
          <textarea id="lk-not" className="etut-textarea" value={form.notlar} onChange={(e) => setForm({ ...form, notlar: e.target.value })} />
        </div>
      </EtutOverlay>

      <EtutConfirmModal
        open={Boolean(confirmDelete)}
        title="Dolabı Sil"
        message={`"${confirmDelete?.dolap_no || ''}" dolabını silmek istediğinize emin misiniz?`}
        confirmLabel="Sil"
        danger
        loading={deleting}
        onCancel={() => !deleting && setConfirmDelete(null)}
        onConfirm={() => void handleDelete()}
      />

      <EtutToast toast={toast} />
    </EtutShell>
  );
}
