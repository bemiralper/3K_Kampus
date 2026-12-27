'use client';

/**
 * Canlı Kat Planı için tam opak, LIFO Escape destekli modallar:
 * - Salon Ekle (+ başlangıç masaları)
 * - Masa Ekle (Tek / Toplu, canlı önizleme)
 * - Dolap Ekle (Tek / Toplu, canlı önizleme)
 * - Öğrenciye Hızlı İzin Ver
 */
import { useEffect, useMemo, useState } from 'react';
import AppDatePicker from '@/components/ui/AppDatePicker';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  HALL_STATUS_LABELS,
  LOCK_TYPE_LABELS,
  LOCKER_SIZE_LABELS,
  LOCKER_STATUS_LABELS,
  SEAT_TYPE_LABELS,
  bulkCreateEtutLockers,
  bulkCreateEtutSeats,
  createEtutExemption,
  createEtutHall,
  createEtutLocker,
  patchEtutHall,
  patchEtutSeat,
  todayIstanbulIso,
  type EtutHall,
  type FloorSeat,
  type HallStatus,
  type LockerLockType,
  type LockerSize,
  type LockerStatus,
  type RepeatMode,
  type SeatStatus,
  type SeatType,
} from '@/lib/etut-merkezi-api';
import { EtutOverlay } from './EtutModalStack';
import './etut-merkezi.css';

const DAYS_TR = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const PERIODS = [
  { kod: 'MORNING', label: 'Sabah' },
  { kod: 'AFTERNOON', label: 'Öğle' },
  { kod: 'EVENING', label: 'Akşam' },
] as const;

export function AddHallModal({
  open,
  onClose,
  onDone,
  onError,
}: {
  open: boolean;
  onClose: () => void;
  onDone: (hallId: string, msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [ad, setAd] = useState('');
  const [kod, setKod] = useState('');
  const [kapasite, setKapasite] = useState('30');
  const [prefix, setPrefix] = useState('M-');
  const [seatCount, setSeatCount] = useState('30');
  const [bolge, setBolge] = useState('Ana Alan');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!ad.trim() || !kod.trim()) {
      onError('Salon adı ve kodu zorunludur.');
      return;
    }
    setSaving(true);
    const res = await createEtutHall({
      ad: ad.trim(),
      kod: kod.trim().toUpperCase(),
      kapasite: Math.max(0, Number.parseInt(kapasite, 10) || 0),
    });
    if (res.success && res.data) {
      const cnt = Number.parseInt(seatCount, 10) || 0;
      if (cnt > 0) {
        const seatRes = await bulkCreateEtutSeats(res.data.id, {
          prefix: prefix.trim() || 'M-',
          start: 1,
          count: Math.min(300, cnt),
          bolge: bolge.trim() || 'Ana Alan',
        });
        if (!seatRes.success) {
          setAd('');
          setKod('');
          onDone(res.data.id, `${res.data.ad} salonu oluşturuldu.`);
          onError(seatRes.error || 'Salon oluşturuldu ancak başlangıç masaları eklenemedi.');
          onClose();
          setSaving(false);
          return;
        }
      }
      setAd('');
      setKod('');
      onDone(res.data.id, `${res.data.ad} salonu oluşturuldu.`);
      onClose();
    } else {
      onError(res.error || 'Salon oluşturulamadı.');
    }
    setSaving(false);
  };

  return (
    <EtutOverlay
      open={open}
      title="Yeni Salon Ekle"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="etut-btn" onClick={onClose}>Vazgeç</button>
          <button type="button" className="etut-btn is-primary" disabled={saving} onClick={() => void handleSave()}>
            {saving ? 'Oluşturuluyor…' : 'Salonu Oluştur'}
          </button>
        </>
      }
    >
      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="nh-ad">Salon Adı</label>
          <input id="nh-ad" className="etut-input" placeholder="Örn. Kütüphane-5" value={ad} onChange={(e) => setAd(e.target.value)} />
        </div>
        <div className="etut-field">
          <label htmlFor="nh-kod">Kısa Kod</label>
          <input id="nh-kod" className="etut-input" placeholder="Örn. KTP-05" value={kod} onChange={(e) => setKod(e.target.value)} />
        </div>
      </div>
      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="nh-kap">Kapasite</label>
          <input id="nh-kap" type="number" min={0} className="etut-input" value={kapasite} onChange={(e) => setKapasite(e.target.value)} />
        </div>
        <div className="etut-field">
          <label htmlFor="nh-bolge">Varsayılan Bölge</label>
          <input id="nh-bolge" className="etut-input" value={bolge} onChange={(e) => setBolge(e.target.value)} />
        </div>
      </div>
      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="nh-pref">Masa Öneki</label>
          <input id="nh-pref" className="etut-input" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
        </div>
        <div className="etut-field">
          <label htmlFor="nh-cnt">Başlangıç Masa Adedi</label>
          <input id="nh-cnt" type="number" min={0} max={300} className="etut-input" value={seatCount} onChange={(e) => setSeatCount(e.target.value)} />
        </div>
      </div>
    </EtutOverlay>
  );
}

export function EditHallModal({
  open,
  hall,
  onClose,
  onDone,
  onRequestDelete,
  onError,
}: {
  open: boolean;
  hall: EtutHall | null;
  onClose: () => void;
  onDone: (msg: string) => void;
  onRequestDelete: (hall: EtutHall) => void;
  onError: (msg: string) => void;
}) {
  const [ad, setAd] = useState('');
  const [kod, setKod] = useState('');
  const [kapasite, setKapasite] = useState('0');
  const [durum, setDurum] = useState<HallStatus>('ACTIVE');
  const [maxGeciciSaat, setMaxGeciciSaat] = useState('4');
  const [aciklama, setAciklama] = useState('');
  const [kurallar, setKurallar] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !hall) return;
    setAd(hall.ad || '');
    setKod(hall.kod || '');
    setKapasite(String(hall.kapasite ?? 0));
    setDurum(hall.durum || 'ACTIVE');
    setMaxGeciciSaat(String(hall.max_gecici_sure_saat ?? 4));
    setAciklama(hall.aciklama || '');
    setKurallar(hall.kurallar || '');
  }, [open, hall]);

  const handleSave = async () => {
    if (!hall) return;
    if (!ad.trim() || !kod.trim()) {
      onError('Salon adı ve kodu zorunludur.');
      return;
    }
    setSaving(true);
    const res = await patchEtutHall(hall.id, {
      ad: ad.trim(),
      kod: kod.trim().toUpperCase(),
      kapasite: Math.max(0, Number.parseInt(kapasite, 10) || 0),
      durum,
      max_gecici_sure_saat: Math.max(1, Math.min(24, Number.parseInt(maxGeciciSaat, 10) || 4)),
      aciklama: aciklama.trim(),
      kurallar: kurallar.trim(),
    });
    setSaving(false);
    if (res.success && res.data) {
      onDone(`${res.data.ad} güncellendi.`);
      onClose();
    } else {
      onError(res.error || 'Salon güncellenemedi.');
    }
  };

  const hasActiveSeats = (hall?.dolu_masa ?? 0) > 0 || (hall?.gecici_masa ?? 0) > 0;

  return (
    <EtutOverlay
      open={open && Boolean(hall)}
      title={hall ? `Salon Düzenle · ${hall.ad}` : 'Salon Düzenle'}
      onClose={onClose}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="etut-btn is-danger"
            disabled={saving || !hall || hasActiveSeats}
            title={hasActiveSeats ? 'Aktif öğrenci ataması veya geçici oturma bulunan salon silinemez.' : 'Salonu sil'}
            onClick={() => hall && onRequestDelete(hall)}
          >
            Salonu Sil
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="etut-btn" onClick={onClose} disabled={saving}>Vazgeç</button>
            <button type="button" className="etut-btn is-primary" disabled={saving} onClick={() => void handleSave()}>
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </div>
      }
    >
      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="eh-ad">Salon Adı</label>
          <input id="eh-ad" className="etut-input" value={ad} onChange={(e) => setAd(e.target.value)} />
        </div>
        <div className="etut-field">
          <label htmlFor="eh-kod">Kısa Kod</label>
          <input id="eh-kod" className="etut-input" value={kod} onChange={(e) => setKod(e.target.value)} />
        </div>
      </div>
      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="eh-kap">Kapasite</label>
          <input id="eh-kap" type="number" min={0} className="etut-input" value={kapasite} onChange={(e) => setKapasite(e.target.value)} />
        </div>
        <div className="etut-field">
          <label htmlFor="eh-durum">Durum</label>
          <AuraSelect
            id="eh-durum"
            size="sm"
            value={durum}
            options={(Object.keys(HALL_STATUS_LABELS) as HallStatus[]).map((k) => ({
              value: k,
              label: HALL_STATUS_LABELS[k],
            }))}
            onChange={(val) => setDurum((val as HallStatus) || 'ACTIVE')}
          />
        </div>
      </div>
      <div className="etut-field">
        <label htmlFor="eh-max">Geçici Oturma Üst Süresi (saat)</label>
        <input id="eh-max" type="number" min={1} max={24} className="etut-input" value={maxGeciciSaat} onChange={(e) => setMaxGeciciSaat(e.target.value)} />
      </div>
      <div className="etut-field">
        <label htmlFor="eh-acik">Açıklama</label>
        <textarea id="eh-acik" className="etut-textarea" value={aciklama} onChange={(e) => setAciklama(e.target.value)} />
      </div>
      <div className="etut-field">
        <label htmlFor="eh-kurallar">Salon Kuralları</label>
        <textarea id="eh-kurallar" className="etut-textarea" value={kurallar} onChange={(e) => setKurallar(e.target.value)} />
      </div>
      {hasActiveSeats && (
        <div style={{ fontSize: 12, color: 'var(--etut-muted)' }}>
          Bu salonda aktif atama veya geçici oturma bulunduğu için silme işlemi kapalıdır.
        </div>
      )}
    </EtutOverlay>
  );
}

export function EditSeatModal({
  open,
  hallId,
  seat,
  onClose,
  onDone,
  onRequestDelete,
  onError,
}: {
  open: boolean;
  hallId: string;
  seat: FloorSeat | null;
  onClose: () => void;
  onDone: (msg: string) => void;
  onRequestDelete: (seat: FloorSeat) => void;
  onError: (msg: string) => void;
}) {
  const [etiket, setEtiket] = useState('');
  const [bolge, setBolge] = useState('Ana Alan');
  const [masaTipi, setMasaTipi] = useState<SeatType>('STANDARD');
  const [priz, setPriz] = useState(false);
  const [lamba, setLamba] = useState(false);
  const [durum, setDurum] = useState<'AVAILABLE' | 'MAINTENANCE'>('AVAILABLE');
  const [saving, setSaving] = useState(false);

  const isOccupied = Boolean(seat?.student || seat?.assignment_id || seat?.temp_id);

  useEffect(() => {
    if (!open || !seat) return;
    setEtiket(seat.etiket || '');
    setBolge(seat.bolge || 'Ana Alan');
    setMasaTipi(seat.masa_tipi || 'STANDARD');
    setPriz(Boolean(seat.priz_var_mi));
    setLamba(Boolean(seat.lamba_var_mi));
    setDurum(seat.durum === 'MAINTENANCE' ? 'MAINTENANCE' : 'AVAILABLE');
  }, [open, seat]);

  const handleSave = async () => {
    if (!seat || !hallId) return;
    setSaving(true);
    const payload: Partial<{
      etiket: string;
      bolge: string;
      masa_tipi: SeatType;
      priz_var_mi: boolean;
      lamba_var_mi: boolean;
      durum: SeatStatus;
    }> = {
      etiket: etiket.trim(),
      bolge: bolge.trim(),
      masa_tipi: masaTipi,
      priz_var_mi: priz,
      lamba_var_mi: lamba,
    };
    if (!isOccupied) {
      payload.durum = durum;
    }
    const res = await patchEtutSeat(hallId, seat.id, payload);
    setSaving(false);
    if (res.success) {
      onDone(`Masa ${seat.masa_no} güncellendi.`);
      onClose();
    } else {
      onError(res.error || 'Masa güncellenemedi.');
    }
  };

  return (
    <EtutOverlay
      open={open && Boolean(seat)}
      title={seat ? `Masa Düzenle · ${seat.masa_no}` : 'Masa Düzenle'}
      onClose={onClose}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="etut-btn is-danger"
            disabled={saving || !seat || isOccupied}
            title={isOccupied ? 'Aktif öğrenci ataması bulunan masa silinemez.' : 'Masayı sil'}
            onClick={() => seat && onRequestDelete(seat)}
          >
            Masayı Sil
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="etut-btn" onClick={onClose} disabled={saving}>Vazgeç</button>
            <button type="button" className="etut-btn is-primary" disabled={saving} onClick={() => void handleSave()}>
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </div>
      }
    >
      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="es-etiket">Etiket (opsiyonel)</label>
          <input id="es-etiket" className="etut-input" placeholder="Örn. Pencere Kenarı" value={etiket} onChange={(e) => setEtiket(e.target.value)} />
        </div>
        <div className="etut-field">
          <label htmlFor="es-bolge">Bölge</label>
          <input id="es-bolge" className="etut-input" placeholder="Örn. Ana Alan" value={bolge} onChange={(e) => setBolge(e.target.value)} />
        </div>
      </div>
      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="es-tip">Masa Tipi</label>
          <AuraSelect
            id="es-tip"
            size="sm"
            value={masaTipi}
            options={(Object.keys(SEAT_TYPE_LABELS) as SeatType[]).map((k) => ({
              value: k,
              label: SEAT_TYPE_LABELS[k],
            }))}
            onChange={(val) => setMasaTipi((val as SeatType) || 'STANDARD')}
          />
        </div>
        <div className="etut-field">
          <label htmlFor="es-durum">Masa Durumu</label>
          {isOccupied ? (
            <div className="etut-input" style={{ display: 'flex', alignItems: 'center', opacity: 0.72 }}>
              Dolu (önce masayı boşaltın)
            </div>
          ) : (
            <AuraSelect
              id="es-durum"
              size="sm"
              value={durum}
              options={[
                { value: 'AVAILABLE', label: 'Müsait' },
                { value: 'MAINTENANCE', label: 'Bakımda' },
              ]}
              onChange={(val) => setDurum(val === 'MAINTENANCE' ? 'MAINTENANCE' : 'AVAILABLE')}
            />
          )}
        </div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input type="checkbox" checked={priz} onChange={(e) => setPriz(e.target.checked)} />
          Priz var
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input type="checkbox" checked={lamba} onChange={(e) => setLamba(e.target.checked)} />
          Lamba var
        </label>
      </div>
      {isOccupied && (
        <div style={{ fontSize: 12, color: 'var(--etut-muted)' }}>
          Bu masada aktif atama bulunduğu için durum değiştirme ve silme işlemleri kapalıdır.
        </div>
      )}
    </EtutOverlay>
  );
}

export function AddSeatsModal({
  open,
  hallId,
  hallName,
  suggestedStart,
  onClose,
  onDone,
  onError,
}: {
  open: boolean;
  hallId: string;
  hallName: string;
  suggestedStart: number;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [prefix, setPrefix] = useState('M-');
  const [start, setStart] = useState(String(suggestedStart));
  const [count, setCount] = useState('10');
  const [bolge, setBolge] = useState('Ana Alan');
  const [saving, setSaving] = useState(false);

  const preview = useMemo(() => {
    const s = Number.parseInt(start, 10);
    const c = Number.parseInt(count, 10);
    if (!Number.isFinite(s) || s < 0 || !Number.isFinite(c) || c < 1 || c > 300) {
      return 'Geçerli başlangıç (≥0) ve adet (1–300) girin';
    }
    const p = (prefix || 'M-').trim();
    return `${p}${String(s).padStart(2, '0')} → ${p}${String(s + c - 1).padStart(2, '0')} (${c} masa)`;
  }, [prefix, start, count]);

  const handleSave = async () => {
    const s = Number.parseInt(start, 10);
    const c = Number.parseInt(count, 10);
    if (!Number.isFinite(s) || !Number.isFinite(c) || c < 1 || c > 300) {
      onError('Masa adedi 1–300 arasında olmalıdır.');
      return;
    }
    setSaving(true);
    const res = await bulkCreateEtutSeats(hallId, { prefix: prefix.trim() || 'M-', start: s, count: c, bolge: bolge.trim() });
    setSaving(false);
    if (res.success && res.data) {
      onDone(`${res.data.created_count} masa eklendi${res.data.skipped_count ? ` (${res.data.skipped_count} mevcut atlandı)` : ''}.`);
      onClose();
    } else {
      onError(res.error || 'Masalar eklenemedi.');
    }
  };

  return (
    <EtutOverlay
      open={open}
      title={`${hallName} · Masa Ekle (Tek / Toplu)`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="etut-btn" onClick={onClose}>Vazgeç</button>
          <button type="button" className="etut-btn is-primary" disabled={saving} onClick={() => void handleSave()}>
            {saving ? 'Ekleniyor…' : 'Masaları Ekle'}
          </button>
        </>
      }
    >
      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="ns-pref">Önek</label>
          <input id="ns-pref" className="etut-input" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
        </div>
        <div className="etut-field">
          <label htmlFor="ns-bolge">Bölge</label>
          <input id="ns-bolge" className="etut-input" value={bolge} onChange={(e) => setBolge(e.target.value)} />
        </div>
      </div>
      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="ns-start">Başlangıç No</label>
          <input id="ns-start" type="number" min={0} className="etut-input" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="etut-field">
          <label htmlFor="ns-count">Adet (Tek için 1)</label>
          <input id="ns-count" type="number" min={1} max={300} className="etut-input" value={count} onChange={(e) => setCount(e.target.value)} />
        </div>
      </div>
      <div className="etut-badge" style={{ width: '100%', justifyContent: 'center', padding: '10px 12px' }}>
        Önizleme: {preview}
      </div>
    </EtutOverlay>
  );
}

export function AddLockersModal({
  open,
  suggestedStart,
  onClose,
  onDone,
  onError,
}: {
  open: boolean;
  suggestedStart: number;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [mode, setMode] = useState<'bulk' | 'single'>('bulk');
  const [blok, setBlok] = useState('A Blok');
  const [dolapNo, setDolapNo] = useState('');
  const [prefix, setPrefix] = useState('D');
  const [start, setStart] = useState(String(suggestedStart));
  const [count, setCount] = useState('10');
  const [boyut, setBoyut] = useState<LockerSize>('STANDARD');
  const [kilit, setKilit] = useState<LockerLockType>('KEY');
  const [durum, setDurum] = useState<LockerStatus>('AVAILABLE');
  const [notlar, setNotlar] = useState('');
  const [saving, setSaving] = useState(false);

  const preview = useMemo(() => {
    const s = Number.parseInt(start, 10);
    const c = Number.parseInt(count, 10);
    if (!Number.isFinite(s) || s < 0 || !Number.isFinite(c) || c < 1 || c > 200) {
      return 'Geçerli başlangıç (≥0) ve adet (1–200) girin';
    }
    const p = (prefix || 'D').trim();
    return `${p}${String(s).padStart(3, '0')} → ${p}${String(s + c - 1).padStart(3, '0')} (${c} dolap)`;
  }, [prefix, start, count]);

  const handleSave = async () => {
    setSaving(true);
    let res;
    if (mode === 'bulk') {
      res = await bulkCreateEtutLockers({
        blok: blok.trim() || 'A Blok',
        prefix: prefix.trim() || 'D',
        start: Number.parseInt(start, 10),
        count: Number.parseInt(count, 10),
        boyut,
        kilit_tipi: kilit,
        durum,
        notlar,
      });
    } else {
      if (!dolapNo.trim()) {
        setSaving(false);
        onError('Dolap numarası zorunludur.');
        return;
      }
      res = await createEtutLocker({
        blok: blok.trim() || 'A Blok',
        dolap_no: dolapNo.trim(),
        boyut,
        kilit_tipi: kilit,
        durum,
        notlar,
      });
    }
    setSaving(false);
    if (res.success) {
      onDone(mode === 'bulk' ? 'Dolaplar toplu olarak eklendi.' : 'Dolap eklendi.');
      onClose();
    } else {
      onError(res.error || 'Dolap eklenemedi.');
    }
  };

  return (
    <EtutOverlay
      open={open}
      title="Dolap Ekle (Tek / Toplu)"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="etut-btn" onClick={onClose}>Vazgeç</button>
          <button type="button" className="etut-btn is-primary" disabled={saving} onClick={() => void handleSave()}>
            {saving ? 'Kaydediliyor…' : 'Dolapları Ekle'}
          </button>
        </>
      }
    >
      <div className="etut-toolbar">
        <button type="button" className={`etut-btn is-sm ${mode === 'bulk' ? 'is-primary' : ''}`} onClick={() => setMode('bulk')}>Toplu Ekle</button>
        <button type="button" className={`etut-btn is-sm ${mode === 'single' ? 'is-primary' : ''}`} onClick={() => setMode('single')}>Tek Dolap</button>
      </div>
      <div className="etut-field">
        <label htmlFor="nl-blok">Blok</label>
        <input id="nl-blok" className="etut-input" value={blok} onChange={(e) => setBlok(e.target.value)} />
      </div>
      {mode === 'bulk' ? (
        <>
          <div className="etut-row-2">
            <div className="etut-field"><label htmlFor="nl-pref">Önek</label><input id="nl-pref" className="etut-input" value={prefix} onChange={(e) => setPrefix(e.target.value)} /></div>
            <div className="etut-field"><label htmlFor="nl-start">Başlangıç</label><input id="nl-start" type="number" min={0} className="etut-input" value={start} onChange={(e) => setStart(e.target.value)} /></div>
          </div>
          <div className="etut-field"><label htmlFor="nl-cnt">Adet (1–200)</label><input id="nl-cnt" type="number" min={1} max={200} className="etut-input" value={count} onChange={(e) => setCount(e.target.value)} /></div>
          <div className="etut-badge" style={{ width: '100%', justifyContent: 'center', padding: '10px 12px' }}>Önizleme: {preview}</div>
        </>
      ) : (
        <div className="etut-field"><label htmlFor="nl-no">Dolap No</label><input id="nl-no" className="etut-input" placeholder="Örn. D225" value={dolapNo} onChange={(e) => setDolapNo(e.target.value)} /></div>
      )}
      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="nl-boyut">Boyut</label>
          <AuraSelect
            id="nl-boyut"
            size="sm"
            value={boyut}
            options={(Object.keys(LOCKER_SIZE_LABELS) as LockerSize[]).map((s) => ({
              value: s,
              label: LOCKER_SIZE_LABELS[s],
            }))}
            onChange={(val) => setBoyut(val as LockerSize)}
          />
        </div>
        <div className="etut-field">
          <label htmlFor="nl-kilit">Kilit Tipi</label>
          <AuraSelect
            id="nl-kilit"
            size="sm"
            value={kilit}
            options={(Object.keys(LOCK_TYPE_LABELS) as LockerLockType[]).map((s) => ({
              value: s,
              label: LOCK_TYPE_LABELS[s],
            }))}
            onChange={(val) => setKilit(val as LockerLockType)}
          />
        </div>
      </div>
      <div className="etut-field">
        <label htmlFor="nl-durum">Başlangıç Durumu</label>
        <AuraSelect
          id="nl-durum"
          size="sm"
          value={durum}
          options={(['AVAILABLE', 'MAINTENANCE', 'OUT_OF_SERVICE'] as LockerStatus[]).map((s) => ({
            value: s,
            label: LOCKER_STATUS_LABELS[s],
          }))}
          onChange={(val) => setDurum(val as LockerStatus)}
        />
      </div>
      <div className="etut-field">
        <label htmlFor="nl-not">Not</label>
        <input id="nl-not" className="etut-input" value={notlar} onChange={(e) => setNotlar(e.target.value)} placeholder="Opsiyonel" />
      </div>
    </EtutOverlay>
  );
}

export function QuickExemptionModal({
  open,
  studentId,
  studentName,
  onClose,
  onDone,
  onError,
}: {
  open: boolean;
  studentId: number | null;
  studentName: string;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [mode, setMode] = useState<RepeatMode>('WEEKLY');
  const [gunler, setGunler] = useState<number[]>([0]);
  const [periyotlar, setPeriyotlar] = useState<string[]>(['MORNING']);
  const [baslangic, setBaslangic] = useState(() => todayIstanbulIso());
  const [bitis, setBitis] = useState(() => todayIstanbulIso());
  const [suresiz, setSuresiz] = useState(true);
  const [sebep, setSebep] = useState('Haftalık İzin');
  const [notlar, setNotlar] = useState('');
  const [saving, setSaving] = useState(false);

  const toggleDay = (d: number) => setGunler((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));
  const togglePeriod = (p: string) => setPeriyotlar((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));

  const switchMode = (next: RepeatMode) => {
    setMode(next);
    if (next === 'RANGE') {
      // Tarih aralığında mutlaka başlangıç & bitiş olur; süresiz kapalıdır
      setSuresiz(false);
      if (!bitis || bitis < baslangic) setBitis(baslangic);
      setSebep((prev) => (prev === 'Haftalık İzin' ? 'Aile İzni' : prev));
    } else {
      setSuresiz(true);
      setSebep((prev) => (prev === 'Aile İzni' ? 'Haftalık İzin' : prev));
    }
  };

  const handleSave = async () => {
    if (!studentId) return;
    const isRange = mode === 'RANGE';
    const effectiveSuresiz = isRange ? false : suresiz;
    if (!effectiveSuresiz && (!bitis || bitis < baslangic)) {
      onError('Bitiş tarihi başlangıç tarihinden önce olamaz.');
      return;
    }
    setSaving(true);
    const res = await createEtutExemption({
      ogrenci_id: studentId,
      tekrar_modu: mode,
      gunler: isRange ? [] : gunler,
      periyotlar,
      baslangic_tarihi: baslangic,
      bitis_tarihi: effectiveSuresiz ? null : bitis,
      suresiz: effectiveSuresiz,
      sebep,
      notlar,
    });
    setSaving(false);
    if (res.success) {
      onDone(`${studentName} için izin eklendi.`);
      onClose();
    } else {
      onError(res.error || 'İzin eklenemedi.');
    }
  };

  return (
    <EtutOverlay
      open={open}
      title={`Yeni İzin Ver · ${studentName}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="etut-btn" onClick={onClose}>Vazgeç</button>
          <button type="button" className="etut-btn is-primary" disabled={saving} onClick={() => void handleSave()}>
            {saving ? 'Kaydediliyor…' : 'İzni Kaydet'}
          </button>
        </>
      }
    >
      <div className="etut-toolbar">
        <button type="button" className={`etut-btn is-sm ${mode === 'WEEKLY' ? 'is-primary' : ''}`} onClick={() => switchMode('WEEKLY')}>
          Haftalık Tekrar
        </button>
        <button type="button" className={`etut-btn is-sm ${mode === 'RANGE' ? 'is-primary' : ''}`} onClick={() => switchMode('RANGE')}>
          Tarih Aralığı
        </button>
      </div>

      {mode === 'WEEKLY' && (
        <div className="etut-field">
          <label>Günler (boş = Tüm günler)</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {DAYS_TR.map((d, i) => (
              <button key={d} type="button" className={`etut-btn is-sm ${gunler.includes(i) ? 'is-primary' : ''}`} onClick={() => toggleDay(i)}>
                {d}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="etut-field">
        <label>Periyotlar (boş = Tam Gün)</label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {PERIODS.map((p) => (
            <button key={p.kod} type="button" className={`etut-btn is-sm ${periyotlar.includes(p.kod) ? 'is-primary' : ''}`} onClick={() => togglePeriod(p.kod)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="etut-row-2">
        <div className="etut-field">
          <label htmlFor="qe-start">{mode === 'RANGE' ? 'Başlangıç Tarihi' : 'Geçerlilik Başlangıcı'}</label>
          <AppDatePicker
            id="qe-start"
            value={baslangic}
            allowClear={false}
            onChange={(val) => {
              if (!val) return;
              setBaslangic(val);
              if (mode === 'RANGE' && (!bitis || bitis < val)) setBitis(val);
            }}
          />
        </div>
        {(mode === 'RANGE' || !suresiz) && (
          <div className="etut-field">
            <label htmlFor="qe-end">Bitiş Tarihi</label>
            <AppDatePicker
              id="qe-end"
              value={bitis}
              allowClear={false}
              onChange={(val) => setBitis(val || baslangic)}
            />
          </div>
        )}
      </div>

      {mode === 'WEEKLY' && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input type="checkbox" checked={suresiz} onChange={(e) => setSuresiz(e.target.checked)} />
          Süresiz devam et (bitiş tarihi belirtme)
        </label>
      )}

      <div className="etut-field">
        <label htmlFor="qe-sebep">Sebep</label>
        <AuraSelect
          id="qe-sebep"
          size="sm"
          value={sebep}
          options={[
            { value: 'Haftalık İzin', label: 'Haftalık İzin' },
            { value: 'Sağlık / Rapor', label: 'Sağlık / Rapor' },
            { value: 'Aile İzni', label: 'Aile İzni' },
            { value: 'Özel Ders / Kurs', label: 'Özel Ders / Kurs' },
            { value: 'Diğer', label: 'Diğer' },
          ]}
          onChange={setSebep}
        />
      </div>
      <div className="etut-field">
        <label htmlFor="qe-not">Not</label>
        <input id="qe-not" className="etut-input" value={notlar} onChange={(e) => setNotlar(e.target.value)} placeholder="Opsiyonel açıklama" />
      </div>
    </EtutOverlay>
  );
}
