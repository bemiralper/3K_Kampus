'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronUp,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { examApi } from '@/components/olcme/api';
import type { DenemeSalon } from '@/components/olcme/types';
import {
  formatInactiveSeats,
  parseInactiveSeats,
  seatNumbers,
} from '@/components/olcme/roster/seating';
import PassiveSeatsField from '@/components/olcme/roster/PassiveSeatsField';
import TanimlarTabs from '@/components/olcme/TanimlarTabs';
import TanimlarToast from '@/components/olcme/tanimlar/TanimlarToast';
import { TanimConfirmModal } from '@/components/olcme/tanimlar/TanimlarModal';
import t from '@/components/olcme/tanimlar/tanimlar.module.css';
import UnsavedChangesModal from '@/components/UnsavedChangesModal';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { useOlcmePermissions } from '@/components/olcme/useOlcmePath';
import { trFold } from '@/lib/text-format';
import s from './salonlar.module.css';

type MissingRoom = {
  name: string;
  usage_count: number;
  suggested_capacity: number;
};

function places(capacity: number, inactive: number[] | undefined) {
  return seatNumbers({ capacity, inactive_seats: inactive }).length;
}

function sameSeats(a: number[] | undefined, b: number[] | undefined) {
  const sa = [...new Set(a || [])].sort((x, y) => x - y);
  const sb = [...new Set(b || [])].sort((x, y) => x - y);
  if (sa.length !== sb.length) return false;
  return sa.every((v, i) => v === sb[i]);
}

export default function SinavSalonlariPage() {
  const { canWrite } = useOlcmePermissions();
  const [salonlar, setSalonlar] = useState<DenemeSalon[]>([]);
  const [missingRooms, setMissingRooms] = useState<MissingRoom[]>([]);
  const [addingMissing, setAddingMissing] = useState<string | null>(null);
  const [dirtyIds, setDirtyIds] = useState<Record<number, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<DenemeSalon | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const timerRef = useRef<number | null>(null);
  const didFetchRef = useRef(false);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setToast({ msg, type });
    timerRef.current = window.setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const loadAll = useCallback(async () => {
    setError('');
    try {
      const [rows, ozet] = await Promise.all([
        examApi.denemeSalonlari(),
        examApi.denemeSalonlariOzet().catch(err => {
          showToast(err instanceof Error ? err.message : 'Eksik salon özeti alınamadı.', 'error');
          return { missing_rooms: [] };
        }),
      ]);
      setSalonlar(rows);
      setMissingRooms(ozet.missing_rooms || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Salonlar yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (didFetchRef.current) return;
    didFetchRef.current = true;
    void loadAll();
  }, [loadAll]);

  const anyDirty = useMemo(() => Object.values(dirtyIds).some(Boolean), [dirtyIds]);

  const { leaveDialogProps } = useUnsavedChangesGuard({
    isDirty: anyDirty,
    title: 'Kaydedilmemiş salon değişikliği',
    message: 'Kayıtlı salonlardan birinde henüz kaydedilmemiş değişiklikler var.',
  });

  const handleDirtyChange = useCallback((id: number, dirty: boolean) => {
    setDirtyIds(prev => {
      if (Boolean(prev[id]) === dirty) return prev;
      return { ...prev, [id]: dirty };
    });
  }, []);

  const stats = useMemo(() => {
    const seats = salonlar.reduce((sum, row) => sum + places(row.capacity, row.inactive_seats), 0);
    const passive = salonlar.filter(row => (row.inactive_seats || []).length > 0).length;
    return { count: salonlar.length, seats, passive };
  }, [salonlar]);

  const visible = useMemo(() => {
    const query = trFold(q.trim());
    if (!query) return salonlar;
    return salonlar.filter(row => trFold(row.name).includes(query));
  }, [salonlar, q]);

  const sortIn = useCallback((row: DenemeSalon) => {
    setSalonlar(prev =>
      [...prev.filter(item => item.id !== row.id), row].sort((a, b) =>
        a.name.localeCompare(b.name, 'tr'),
      ),
    );
    setMissingRooms(prev =>
      prev.filter(item => trFold(item.name) !== trFold(row.name)),
    );
    setError('');
  }, []);

  const addMissingToCatalog = async (item: MissingRoom) => {
    setAddingMissing(item.name);
    setError('');
    try {
      const created = await examApi.saveDenemeSalon(
        item.name,
        Math.max(1, item.suggested_capacity || 30),
        [],
        { noOverwrite: true, strictInactive: true },
      );
      sortIn(created);
      showToast(`${created.name} kataloğa eklendi.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Salon kataloğa eklenemedi.');
    } finally {
      setAddingMissing(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    try {
      await examApi.deleteDenemeSalon(deleteTarget.id);
      setSalonlar(prev => prev.filter(item => item.id !== deleteTarget.id));
      handleDirtyChange(deleteTarget.id, false);
      showToast(`${deleteTarget.name} katalogdan kaldırıldı.`);
      setDeleteTarget(null);
      examApi.denemeSalonlariOzet()
        .then(ozet => setMissingRooms(ozet.missing_rooms || []))
        .catch(err => setError(prev => prev || (err instanceof Error ? err.message : 'Eksik salon özeti alınamadı.')));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Salon silinemedi.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className={t.page}>
      <TanimlarTabs />
      <TanimlarToast toast={toast} />

      <header className={t.hero}>
        <div className={t.heroTop}>
          <div className={t.heroMain}>
            <span className={t.heroIcon} aria-hidden="true">
              <Building2 size={22} />
            </span>
            <div>
              <h1 className={t.heroTitle}>Sınav Salonları</h1>
              <p className={t.heroSub}>Kapasite ve pasif sıraları yönetin.</p>
            </div>
          </div>
          {!canWrite && <span className={t.pill}>Salt okunur</span>}
          {anyDirty && <span className={`${t.pill} ${t.pillWarn}`}>Kaydedilmemiş değişiklik</span>}
        </div>
        <div className={t.metrics}>
          <div className={t.metric}>
            <span className={t.metricValue}>{loading ? '—' : stats.count}</span>
            <span className={t.metricLabel}>Kayıtlı salon</span>
          </div>
          <div className={t.metric}>
            <span className={t.metricValue}>{loading ? '—' : stats.seats}</span>
            <span className={t.metricLabel}>Kullanılabilir yer</span>
          </div>
          <div className={t.metric}>
            <span className={t.metricValue}>{loading ? '—' : stats.passive}</span>
            <span className={t.metricLabel}>Pasif sırası olan</span>
          </div>
        </div>
      </header>

      {error && (
        <div className={t.bannerError} role="alert">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {missingRooms.length > 0 && (
        <section className={t.card} aria-label="Katalogda eksik salonlar">
          <div className={t.cardBody}>
            <div className={t.bannerWarn}>
              <AlertTriangle size={16} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>Katalogda eksik salonlar</strong>
                <div style={{ fontWeight: 500, marginTop: 2 }}>
                  Geçmiş sınavlarda kullanılmış ama katalogda yok.
                </div>
              </div>
            </div>
            <div className={s.missingList}>
              {missingRooms.map(item => (
                <div key={item.name} className={s.missingRow}>
                  <div className={s.missingMeta}>
                    <strong>{item.name}</strong>
                    <span>
                      {item.usage_count} sınavda kullanıldı · önerilen kapasite {item.suggested_capacity}
                    </span>
                  </div>
                  {canWrite && (
                    <button
                      type="button"
                      className={t.btnGhost}
                      disabled={addingMissing !== null}
                      onClick={() => void addMissingToCatalog(item)}
                    >
                      <Plus size={14} />
                      {addingMissing === item.name ? 'Ekleniyor…' : 'Kataloğa ekle'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {canWrite && (
        <NewSalonCard
          onCreated={row => {
            sortIn(row);
            showToast(`${row.name} kaydedildi.`);
          }}
          onError={setError}
        />
      )}

      <section className={t.card}>
        <div className={t.cardHead}>
          <div>
            <h2 className={t.cardTitle}>Kayıtlı salonlar</h2>
            <p className={t.cardSub}>Silme işlemi eski sınavları bozmaz.</p>
          </div>
          <span className={t.pill}>
            {q.trim() && visible.length !== salonlar.length
              ? `${visible.length} / ${salonlar.length}`
              : `${salonlar.length} salon`}
          </span>
        </div>

        <div className={t.cardBody}>
          <div className={s.toolbar}>
            <div className={t.searchWrap}>
              <Search size={14} className={t.searchIcon} aria-hidden="true" />
              <input
                className={t.searchInput}
                type="search"
                inputMode="search"
                autoComplete="off"
                placeholder="Salon ara"
                value={q}
                onChange={e => setQ(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape' && q) setQ(''); }}
                aria-label="Salon ara"
              />
              {q && (
                <button
                  type="button"
                  className={t.searchClear}
                  onClick={() => setQ('')}
                  aria-label="Aramayı temizle"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className={t.stateBox}>Yükleniyor…</div>
          ) : salonlar.length === 0 ? (
            <div className={t.stateBox}>
              <strong>Henüz salon yok</strong>
              Yukarıdaki formdan ad ve kapasite girerek ilk salonu oluşturun.
            </div>
          ) : visible.length === 0 ? (
            <div className={t.stateBox}>
              Aramaya uyan salon bulunamadı.
              <div>
                <button type="button" className={t.btnLink} onClick={() => setQ('')}>
                  Aramayı temizle
                </button>
              </div>
            </div>
          ) : (
            <div className={s.grid}>
              {visible.map(salon => (
                <SalonCard
                  key={salon.id}
                  salon={salon}
                  canWrite={canWrite}
                  onDirtyChange={handleDirtyChange}
                  onSaved={row => {
                    sortIn(row);
                    handleDirtyChange(row.id, false);
                    showToast(`${row.name} güncellendi.`);
                  }}
                  onRequestDelete={() => setDeleteTarget(salon)}
                  onError={setError}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      <TanimConfirmModal
        open={deleteTarget !== null}
        title="Salonu katalogdan sil"
        description={
          deleteTarget
            ? `“${deleteTarget.name}” kayıtlı salon listesinden kaldırılacak.${
              deleteTarget.exam_usage_count
                ? ` Bu salon ${deleteTarget.exam_usage_count} geçmiş sınavda kullanılmış; mevcut sınav oturma planları etkilenmez.`
                : ' Eski sınavlardaki kayıtlar etkilenmez.'
            }`
            : ''
        }
        confirmLabel="Sil"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => { if (!deleting) setDeleteTarget(null); }}
      />

      <UnsavedChangesModal
        {...leaveDialogProps}
        cancelLabel="Düzenlemeye Dön"
        confirmLabel="Kaydetmeden Çık"
      />
    </div>
  );
}

function NewSalonCard({
  onCreated,
  onError,
}: {
  onCreated: (row: DenemeSalon) => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState('');
  const [capacity, setCapacity] = useState('130');
  const [passive, setPassive] = useState('');
  const [showGrid, setShowGrid] = useState(false);
  const [busy, setBusy] = useState(false);

  const parsedCap = Math.max(0, Number(capacity) || 0);
  const parsedPassive = useMemo(() => parseInactiveSeats(passive), [passive]);
  const usable = places(parsedCap, parsedPassive);

  const save = async () => {
    const nextName = name.trim();
    if (!nextName) {
      onError('Salon adı yazın.');
      return;
    }
    const capNum = Number(capacity);
    if (!Number.isInteger(capNum) || capNum < 1 || capNum > 5000) {
      onError('Kapasite 1 ile 5000 arasında tam sayı olmalıdır.');
      return;
    }
    setBusy(true);
    onError('');
    try {
      const saved = await examApi.saveDenemeSalon(
        nextName,
        capNum,
        parsedPassive,
        { noOverwrite: true, strictInactive: true },
      );
      setName('');
      setCapacity('130');
      setPassive('');
      setShowGrid(false);
      onCreated(saved);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Salon kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={t.card}>
      <div className={t.cardHead}>
        <div>
          <h2 className={t.cardTitle}>Yeni salon</h2>
          <p className={t.cardSub}>Örn. pasif sıra: 5, 12, 18-20</p>
        </div>
        <span className={t.pill}>{usable} kullanılabilir yer</span>
      </div>
      <div className={t.cardBody}>
        <form
          className={s.createForm}
          onSubmit={e => {
            e.preventDefault();
            void save();
          }}
        >
          <label className={t.field}>
            <span>Salon adı</span>
            <input
              className={t.input}
              aria-label="Yeni salon adı"
              placeholder="Örn. 3K Vizyon"
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </label>
          <label className={t.field}>
            <span>Kapasite</span>
            <input
              className={t.input}
              aria-label="Yeni salon kapasitesi"
              type="number"
              min={1}
              max={5000}
              inputMode="numeric"
              value={capacity}
              onChange={e => setCapacity(e.target.value)}
            />
          </label>
          <label className={t.field}>
            <span>Pasif sıralar</span>
            <input
              className={t.input}
              aria-label="Yeni salon pasif sıralar"
              placeholder="5, 12, 18-20"
              value={passive}
              onChange={e => setPassive(e.target.value)}
            />
          </label>
          <button type="submit" className={t.btnPrimary} disabled={busy}>
            <Plus size={14} />
            {busy ? 'Kaydediliyor…' : 'Oluştur'}
          </button>
        </form>

        <div className={s.gridToggleRow}>
          <button
            type="button"
            className={t.btnLink}
            aria-expanded={showGrid}
            onClick={() => setShowGrid(v => !v)}
          >
            {showGrid ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {showGrid ? 'Sıra ızgarasını gizle' : 'Sıra ızgarasından seç'}
          </button>
        </div>

        {showGrid && parsedCap > 0 && (
          <div className={s.seatDrawer}>
            <PassiveSeatsField
              room={{ capacity: parsedCap, seat_start: 1, seat_gap: 0, inactive_seats: parsedPassive }}
              onChange={seats => setPassive(formatInactiveSeats(seats))}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function SalonCard({
  salon,
  canWrite,
  onDirtyChange,
  onSaved,
  onRequestDelete,
  onError,
}: {
  salon: DenemeSalon;
  canWrite: boolean;
  onDirtyChange: (id: number, dirty: boolean) => void;
  onSaved: (row: DenemeSalon) => void;
  onRequestDelete: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState(salon.name);
  const [capacity, setCapacity] = useState(String(salon.capacity));
  const [passive, setPassive] = useState(formatInactiveSeats(salon.inactive_seats));
  const [showGrid, setShowGrid] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(salon.name);
    setCapacity(String(salon.capacity));
    setPassive(formatInactiveSeats(salon.inactive_seats));
  }, [salon]);

  const parsedPassive = useMemo(() => parseInactiveSeats(passive), [passive]);
  const parsedCap = Math.max(0, Number(capacity) || 0);
  const usable = places(parsedCap, parsedPassive);

  const dirty = useMemo(() => (
    name.trim() !== salon.name
    || Number(capacity) !== salon.capacity
    || !sameSeats(parsedPassive, salon.inactive_seats)
  ), [name, capacity, parsedPassive, salon]);

  useEffect(() => {
    onDirtyChange(salon.id, dirty);
  }, [salon.id, dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(salon.id, false), [salon.id, onDirtyChange]);

  const reset = () => {
    setName(salon.name);
    setCapacity(String(salon.capacity));
    setPassive(formatInactiveSeats(salon.inactive_seats));
    onError('');
  };

  const save = async () => {
    const nextName = name.trim();
    if (!nextName) {
      onError('Salon adı yazın.');
      return;
    }
    const capNum = Number(capacity);
    if (!Number.isInteger(capNum) || capNum < 1 || capNum > 5000) {
      onError('Kapasite 1 ile 5000 arasında tam sayı olmalıdır.');
      return;
    }
    setSaving(true);
    onError('');
    try {
      const saved = await examApi.updateDenemeSalon(
        salon.id,
        nextName,
        capNum,
        parsedPassive,
        { strictInactive: true },
      );
      setPassive(formatInactiveSeats(saved.inactive_seats));
      onSaved(saved);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Salon güncellenemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <article className={`${s.salon}${dirty ? ` ${s.salonDirty}` : ''}`}>
      <div className={s.salonTop}>
        <div className={s.salonTitleWrap}>
          <h3 className={s.salonName}>{name.trim() || 'Adsız salon'}</h3>
          <div className={s.salonBadges}>
            <span className={t.pill}>{usable} yer</span>
            {salon.exam_usage_count ? (
              <span className={`${t.pill} ${t.pillGood}`}>{salon.exam_usage_count} sınavda kullanıldı</span>
            ) : (
              <span className={t.pill}>Henüz kullanılmadı</span>
            )}
            {dirty && <span className={`${t.pill} ${t.pillWarn}`}>Değiştirildi</span>}
          </div>
        </div>
      </div>

      <label className={t.field}>
        <span>Salon adı</span>
        <input
          className={t.input}
          aria-label={`${salon.name} adı`}
          value={name}
          onChange={e => setName(e.target.value)}
        />
      </label>

      <div className={s.salonNums}>
        <label className={t.field}>
          <span>Kapasite</span>
          <input
            className={t.input}
            aria-label={`${salon.name} kapasitesi`}
            type="number"
            min={1}
            max={5000}
            inputMode="numeric"
            value={capacity}
            onChange={e => setCapacity(e.target.value)}
          />
        </label>
        <label className={t.field}>
          <span>Pasif sıralar</span>
          <input
            className={t.input}
            aria-label={`${salon.name} pasif sıralar`}
            placeholder="5, 12, 18-20"
            value={passive}
            onChange={e => setPassive(e.target.value)}
          />
        </label>
      </div>

      {showGrid && parsedCap > 0 && (
        <div className={s.seatDrawer}>
          <PassiveSeatsField
            room={{ capacity: parsedCap, seat_start: 1, seat_gap: 0, inactive_seats: parsedPassive }}
            onChange={seats => setPassive(formatInactiveSeats(seats))}
          />
        </div>
      )}

      <div className={s.salonFoot}>
        <button
          type="button"
          className={t.btnLink}
          aria-expanded={showGrid}
          onClick={() => setShowGrid(v => !v)}
        >
          {showGrid ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          {showGrid ? 'Izgarayı gizle' : 'Sıra ızgarası'}
        </button>

        {canWrite && (
          <div className={s.salonActions}>
            {dirty && (
              <button type="button" className={t.btnGhost} onClick={reset} disabled={saving}>
                <RotateCcw size={13} />
                Sıfırla
              </button>
            )}
            <button
              type="button"
              className={dirty ? t.btnPrimary : t.btnGhost}
              disabled={saving || !dirty}
              onClick={() => void save()}
            >
              <Save size={13} />
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
            <button
              type="button"
              className={t.btnDanger}
              disabled={saving}
              onClick={onRequestDelete}
              aria-label={`${salon.name} salonunu sil`}
            >
              <Trash2 size={13} />
              Sil
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
