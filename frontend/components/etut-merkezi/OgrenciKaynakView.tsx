'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { KeyRound, Plus, RefreshCw, Search, X } from 'lucide-react';
import {
  assignEtutLocker,
  assignEtutSeat,
  endEtutLockerAssignment,
  endEtutSeatAssignment,
  endEtutTempSeating,
  fetchEtutHalls,
  fetchEtutLockers,
  fetchEtutSeats,
  fetchEtutStudentResources,
  formatTimeTr,
  toggleEtutLockerKey,
  type EtutHall,
  type EtutLocker,
  type EtutSeat,
  type EtutStudentResourceRow,
  type EtutStudentResourcesResponse,
} from '@/lib/etut-merkezi-api';
import { isCoachEtutPath, student360Href } from '@/lib/etut-merkezi-routes';
import { EtutShell } from './EtutShell';
import { EtutConfirmModal, EtutOverlay, EtutToast } from './EtutModalStack';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';

export function OgrenciKaynakView() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isCoachMode = isCoachEtutPath(pathname);

  const initialOgrenci = searchParams.get('ogrenci') || searchParams.get('ogrenci_id') || '';
  const [focusStudentId, setFocusStudentId] = useState(initialOgrenci);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [fotosuz, setFotosuz] = useState(false);
  const [page, setPage] = useState(1);

  const [data, setData] = useState<EtutStudentResourcesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Atama Drawer
  const [assignStudent, setAssignStudent] = useState<EtutStudentResourceRow | null>(null);
  const [halls, setHalls] = useState<EtutHall[]>([]);
  const [selectedHallId, setSelectedHallId] = useState('');
  const [seats, setSeats] = useState<EtutSeat[]>([]);
  const [selectedSeatId, setSelectedSeatId] = useState('');
  const [lockers, setLockers] = useState<EtutLocker[]>([]);
  const [selectedLockerId, setSelectedLockerId] = useState('');
  const [saving, setSaving] = useState(false);

  const [confirmEnd, setConfirmEnd] = useState<{ kind: 'seat' | 'locker' | 'temp'; id: string; label: string } | null>(null);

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
    const res = await fetchEtutStudentResources({
      page,
      page_size: 25,
      search: search.trim() || undefined,
      filter,
      hizmet: 'kutuphane',
      fotosuz: fotosuz || undefined,
      ogrenci_id: focusStudentId || undefined,
    });
    if (res.success && res.data) {
      setData(res.data);
    } else {
      setError(res.error || 'Öğrenci kaynak listesi yüklenemedi.');
    }
    setLoading(false);
  }, [page, search, filter, fotosuz, focusStudentId]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  const openAssignDrawer = async (row: EtutStudentResourceRow) => {
    setAssignStudent(row);
    setSelectedSeatId('');
    setSelectedLockerId('');
    const [hRes, lRes] = await Promise.all([fetchEtutHalls(), fetchEtutLockers({ durum: 'AVAILABLE' })]);
    if (hRes.success && hRes.data) {
      setHalls(hRes.data);
      const firstId = hRes.data[0]?.id || '';
      setSelectedHallId(firstId);
      if (firstId) {
        const sRes = await fetchEtutSeats(firstId, 'AVAILABLE');
        if (sRes.success && sRes.data) setSeats(sRes.data);
      }
    }
    if (lRes.success && lRes.data) setLockers(lRes.data);
  };

  useEffect(() => {
    if (!assignStudent || !selectedHallId) return;
    void fetchEtutSeats(selectedHallId, 'AVAILABLE').then((r) => {
      if (r.success && r.data) setSeats(r.data);
    });
  }, [assignStudent, selectedHallId]);

  const handleSaveAssign = async () => {
    if (!assignStudent) return;
    if (!selectedSeatId && !selectedLockerId) {
      showToast('error', 'En az bir masa veya dolap seçmelisiniz.');
      return;
    }
    setSaving(true);
    let ok = true;
    if (selectedSeatId && selectedHallId) {
      const r = await assignEtutSeat({
        ogrenci_id: assignStudent.ogrenci_id,
        hall_id: selectedHallId,
        seat_id: selectedSeatId,
        atama_tipi: 'PERMANENT',
      });
      if (!r.success) {
        ok = false;
        showToast('error', r.error || 'Masa atanamadı.');
      }
    }
    if (selectedLockerId) {
      const r = await assignEtutLocker({
        ogrenci_id: assignStudent.ogrenci_id,
        locker_id: selectedLockerId,
        atama_tipi: 'PERMANENT',
        anahtar_durumu: 'PENDING',
      });
      if (!r.success) {
        ok = false;
        showToast('error', r.error || 'Dolap atanamadı.');
      }
    }
    setSaving(false);
    if (ok) {
      showToast('success', 'Kaynak ataması kaydedildi.');
      setAssignStudent(null);
      void load();
    }
  };

  const handleKeyToggle = async (row: EtutStudentResourceRow) => {
    if (!row.locker) return;
    const next = row.locker.anahtar_durumu === 'GIVEN' ? 'RETURNED' : 'GIVEN';
    const r = await toggleEtutLockerKey(row.locker.assignment_id, next);
    if (r.success) {
      showToast('success', next === 'GIVEN' ? 'Anahtar teslim edildi.' : 'Anahtar iade alındı.');
      void load();
    } else {
      showToast('error', r.error || 'Anahtar durumu güncellenemedi.');
    }
  };

  const handleConfirmEnd = async () => {
    if (!confirmEnd) return;
    let res;
    if (confirmEnd.kind === 'seat') res = await endEtutSeatAssignment(confirmEnd.id);
    else if (confirmEnd.kind === 'locker') res = await endEtutLockerAssignment(confirmEnd.id);
    else res = await endEtutTempSeating(confirmEnd.id);
    if (res.success) {
      showToast('success', 'Kayıt sonlandırıldı.');
      setConfirmEnd(null);
      void load();
    } else {
      showToast('error', res.error || 'Sonlandırılamadı.');
    }
  };

  const c = data?.counts;

  return (
    <EtutShell
      activeTab="kaynak"
      title="Öğrenci & Kaynak"
      subtitle="Masa, dolap, anahtar ve geçici oturma atamalarını tek merkezden yönetin"
      actions={
        <button type="button" className="etut-btn" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} /> Yenile
        </button>
      }
    >
      {error && <div className="etut-banner"><span>{error}</span></div>}

      <section className="etut-kpi-grid">
        {[
          { key: 'all', label: 'Tüm Öğrenciler', val: c?.all ?? data?.total ?? 0 },
          { key: 'no_seat', label: 'Masası Eksik', val: c?.no_seat ?? 0 },
          { key: 'pending_key', label: 'Anahtarı Bekleyen', val: c?.pending_key ?? 0 },
          { key: 'temp', label: 'Geçici Oturmada', val: c?.temp ?? 0 },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            className={`etut-kpi ${filter === item.key ? 'is-selected' : ''}`}
            onClick={() => { setFilter(item.key); setPage(1); }}
          >
            <div>
              <div className="etut-kpi-label">{item.label}</div>
              <div className="etut-kpi-val">{item.val}</div>
            </div>
          </button>
        ))}
      </section>

      <div className="etut-toolbar">
        <div style={{ position: 'relative', flex: '1 1 260px' }}>
          <Search size={15} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--etut-muted)' }} />
          <input
            className="etut-input"
            style={{ paddingLeft: 34 }}
            placeholder="Ad, soyad veya TC kimlik no ara…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
        </div>
        <button
          type="button"
          className={`etut-btn ${fotosuz ? 'is-primary' : ''}`}
          onClick={() => { setFotosuz((v) => !v); setPage(1); }}
        >
          Fotosuz
        </button>
        {focusStudentId && (
          <button type="button" className="etut-btn is-sm" onClick={() => setFocusStudentId('')}>
            Öğrenci #{focusStudentId} <X size={13} />
          </button>
        )}
      </div>

      <div className="etut-table-wrap">
        <table className="etut-table">
          <thead>
            <tr>
              <th>Öğrenci</th>
              <th>Masa / Geçici Oturma</th>
              <th>Dolap & Anahtar</th>
              <th style={{ textAlign: 'right' }}>İşlemler</th>
            </tr>
          </thead>
          <tbody>
            {loading && !data ? (
              <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--etut-muted)' }}>Yükleniyor…</td></tr>
            ) : (data?.items.length ?? 0) === 0 ? (
              <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--etut-muted)' }}>Kayıt bulunamadı.</td></tr>
            ) : (
              data?.items.map((row) => (
                <tr key={row.ogrenci_id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{row.ad_soyad}</div>
                    <div style={{ fontSize: 12, display: 'flex', gap: 8, alignItems: 'center', marginTop: 2 }}>
                      {(isCoachMode ? Boolean(row.is_my_student) : row.can_view_360 !== false) && (
                        <Link
                          href={student360Href(isCoachMode, row.ogrenci_id)}
                          style={{
                            color: 'var(--etut-primary)',
                            textDecoration: 'none',
                            fontWeight: 600,
                            display: 'inline-flex',
                            alignItems: 'center',
                            minHeight: 36,
                            padding: '0 8px',
                            marginLeft: -8,
                            borderRadius: 8,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          360° Profil
                        </Link>
                      )}
                      {!row.has_photo && <span className="etut-badge is-warn">Fotosuz</span>}
                    </div>
                  </td>
                  <td>
                    {row.seat ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="etut-badge is-good">{row.seat.hall_adi} · {row.seat.masa_no}</span>
                        <button
                          type="button"
                          className="etut-btn is-sm is-danger"
                          onClick={() => setConfirmEnd({ kind: 'seat', id: row.seat!.assignment_id, label: `${row.ad_soyad} masa ataması` })}
                        >
                          Bırak
                        </button>
                      </div>
                    ) : row.temp_seating ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="etut-badge is-warn">Geçici · {row.temp_seating.masa_no}</span>
                        <button
                          type="button"
                          className="etut-btn is-sm"
                          onClick={() => setConfirmEnd({ kind: 'temp', id: row.temp_seating!.id, label: `${row.ad_soyad} geçici oturması` })}
                        >
                          Bitir
                        </button>
                      </div>
                    ) : (
                      <span style={{ color: 'var(--etut-muted)' }}>Masa yok</span>
                    )}
                  </td>
                  <td>
                    {row.locker ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong>{row.locker.dolap_no}</strong>
                        <button
                          type="button"
                          className={`etut-btn is-sm ${row.locker.anahtar_durumu === 'GIVEN' ? 'is-primary' : ''}`}
                          onClick={() => void handleKeyToggle(row)}
                        >
                          <KeyRound size={13} />
                          {row.locker.anahtar_durumu_label}
                        </button>
                        {row.locker.anahtar_son_islem_at && (
                          <span style={{ fontSize: 11.5, color: 'var(--etut-muted)' }}>
                            {formatTimeTr(row.locker.anahtar_son_islem_at)}
                          </span>
                        )}
                        <button
                          type="button"
                          className="etut-btn is-sm is-danger"
                          onClick={() => setConfirmEnd({ kind: 'locker', id: row.locker!.assignment_id, label: `${row.ad_soyad} dolap ataması` })}
                        >
                          Bırak
                        </button>
                      </div>
                    ) : (
                      <span style={{ color: 'var(--etut-muted)' }}>Dolap yok</span>
                    )}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button type="button" className="etut-btn is-sm is-primary" onClick={() => void openAssignDrawer(row)}>
                      <Plus size={14} /> Kaynak Ata
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {data && data.total > data.page_size && (
        <div className="etut-toolbar" style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: 12.5, color: 'var(--etut-muted)' }}>Toplam {data.total} öğrenci · Sayfa {page}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="etut-btn is-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Önceki</button>
            <button type="button" className="etut-btn is-sm" disabled={page * data.page_size >= data.total} onClick={() => setPage((p) => p + 1)}>Sonraki</button>
          </div>
        </div>
      )}

      {/* Kaynak Atama Drawer */}
      <EtutOverlay
        open={Boolean(assignStudent)}
        variant="drawer"
        title={assignStudent ? `Kaynak Ata · ${assignStudent.ad_soyad}` : 'Kaynak Ata'}
        onClose={() => setAssignStudent(null)}
        footer={
          <>
            <button type="button" className="etut-btn" onClick={() => setAssignStudent(null)}>Vazgeç</button>
            <button type="button" className="etut-btn is-primary" disabled={saving} onClick={() => void handleSaveAssign()}>
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </>
        }
      >
        <div className="etut-field">
          <label htmlFor="assign-hall">Salon (Müsait Masa Seçimi)</label>
          <AuraSelect
            id="assign-hall"
            size="sm"
            value={selectedHallId}
            placeholder="Salon seçin"
            options={halls.map((h) => ({ value: h.id, label: h.ad }))}
            onChange={setSelectedHallId}
          />
        </div>
        <div className="etut-field">
          <label htmlFor="assign-seat">Müsait Masa</label>
          <AuraSelect
            id="assign-seat"
            size="sm"
            value={selectedSeatId}
            placeholder="Masa atama (opsiyonel)"
            options={[
              { value: '', label: 'Masa atama (opsiyonel)' },
              ...seats.map((s) => ({ value: s.id, label: s.masa_no })),
            ]}
            onChange={setSelectedSeatId}
          />
        </div>
        <div className="etut-field">
          <label htmlFor="assign-locker">Müsait Dolap</label>
          <AuraSelect
            id="assign-locker"
            size="sm"
            value={selectedLockerId}
            placeholder="Dolap atama (opsiyonel)"
            options={[
              { value: '', label: 'Dolap atama (opsiyonel)' },
              ...lockers.map((l) => ({ value: l.id, label: `${l.blok} · ${l.dolap_no} (${l.boyut_label})` })),
            ]}
            onChange={setSelectedLockerId}
          />
        </div>
      </EtutOverlay>

      <EtutConfirmModal
        open={Boolean(confirmEnd)}
        title="Atamayı Sonlandır"
        message={`"${confirmEnd?.label || ''}" kaydını sonlandırmak istediğinize emin misiniz?`}
        confirmLabel="Sonlandır"
        danger
        onCancel={() => setConfirmEnd(null)}
        onConfirm={() => void handleConfirmEnd()}
      />

      <EtutToast toast={toast} />
    </EtutShell>
  );
}
