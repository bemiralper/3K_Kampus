'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import {
  createBulkIzinler,
  createIzin,
  type IzinSebepKodu,
  type IzinWritePayload,
  type SessionCode,
} from '@/lib/kutuphane-api';
import { PERIODS, SEBEP_OPTIONS } from '@/components/kutuphane/izin/izinUtils';
import { compareTr } from './devamUtils';
import styles from './devam.module.css';

type StudentOption = { id: number; name: string; sinif?: string };

export default function DevamIzinModal({
  students,
  initialStudentId,
  initialDate,
  onClose,
  onSaved,
}: {
  students: StudentOption[];
  initialStudentId?: number | null;
  initialDate: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [studentId, setStudentId] = useState<number | ''>(initialStudentId || '');
  const [query, setQuery] = useState('');
  const [start, setStart] = useState(initialDate);
  const [end, setEnd] = useState(initialDate);
  const [fullDay, setFullDay] = useState(true);
  const [periods, setPeriods] = useState<SessionCode[]>([]);
  const [sebepKodu, setSebepKodu] = useState<IzinSebepKodu>('HASTALIK');
  const [sebep, setSebep] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const options = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    return [...students]
      .filter((s) => !q || `${s.name} ${s.sinif || ''}`.toLocaleLowerCase('tr-TR').includes(q) || s.id === studentId)
      .sort((a, b) => compareTr(a.name, b.name));
  }, [query, studentId, students]);

  const togglePeriod = (code: SessionCode) => {
    setPeriods((prev) => (prev.includes(code) ? prev.filter((p) => p !== code) : [...prev, code]));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!studentId) {
      setError('Öğrenci seçin.');
      return;
    }
    if (!start || !end || end < start) {
      setError('Bitiş tarihi başlangıçtan önce olamaz.');
      return;
    }
    if (!fullDay && periods.length === 0) {
      setError('En az bir periyot seçin.');
      return;
    }
    const base: Omit<IzinWritePayload, 'izin_tipi'> = {
      ogrenci_id: studentId,
      tekrar_modu: 'RANGE',
      baslangic_tarihi: start,
      bitis_tarihi: end,
      sebep_kodu: sebepKodu,
      sebep: sebep.trim(),
    };
    setBusy(true);
    setError('');
    try {
      const res = fullDay
        ? await createIzin({ ...base, izin_tipi: 'FULL_DAY' })
        : await createBulkIzinler(periods.map((code) => ({ ...base, izin_tipi: 'PERIOD', periyot_kodu: code })));
      if (!res.success) throw new Error(res.error || 'İzin kaydedilemedi.');
      const name = students.find((s) => s.id === studentId)?.name || 'Öğrenci';
      onSaved(`${name} için izin kaydedildi.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İzin kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.modalBackdrop} role="presentation" onClick={() => !busy && onClose()}>
      <form
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="devam-izin-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <header className={styles.modalHead}>
          <h2 id="devam-izin-title">İzin ver</h2>
          <button type="button" className={styles.iconButton} onClick={onClose} aria-label="Kapat" disabled={busy}>
            <X size={18} aria-hidden />
          </button>
        </header>

        <div className={styles.modalBody}>
          <label className={styles.field}>
            <span>Öğrenci</span>
            <input
              type="search"
              placeholder="Ad veya sınıf ara"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              value={studentId}
              onChange={(e) => setStudentId(e.target.value ? Number(e.target.value) : '')}
              required
              size={Math.min(6, Math.max(options.length, 2))}
            >
              {options.map((s) => (
                <option key={s.id} value={s.id}>{s.sinif ? `${s.name} · ${s.sinif}` : s.name}</option>
              ))}
            </select>
          </label>

          <div className={styles.fieldRow}>
            <label className={styles.field}>
              <span>Başlangıç</span>
              <input type="date" value={start} onChange={(e) => { setStart(e.target.value); if (e.target.value > end) setEnd(e.target.value); }} required />
            </label>
            <label className={styles.field}>
              <span>Bitiş</span>
              <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} required />
            </label>
          </div>

          <fieldset className={styles.field}>
            <legend>Kapsam</legend>
            <div className={styles.segment}>
              <button type="button" className={fullDay ? styles.segmentOn : ''} onClick={() => setFullDay(true)}>Tam gün</button>
              <button type="button" className={!fullDay ? styles.segmentOn : ''} onClick={() => setFullDay(false)}>Periyot</button>
            </div>
            {!fullDay ? (
              <div className={styles.checkRow}>
                {PERIODS.map((p) => (
                  <label key={p.code}>
                    <input type="checkbox" checked={periods.includes(p.code)} onChange={() => togglePeriod(p.code)} />
                    {p.label}
                  </label>
                ))}
              </div>
            ) : null}
          </fieldset>

          <div className={styles.fieldRow}>
            <label className={styles.field}>
              <span>Sebep</span>
              <select value={sebepKodu} onChange={(e) => setSebepKodu(e.target.value as IzinSebepKodu)}>
                {SEBEP_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <label className={styles.field}>
              <span>Açıklama</span>
              <input value={sebep} maxLength={255} onChange={(e) => setSebep(e.target.value)} placeholder="İsteğe bağlı" />
            </label>
          </div>

          <p className={styles.hint}>
            İzin bundan sonra alınacak sınıf ve kütüphane yoklamasında öğrenciyi izinli işaretler. Bugünün,
            başlangıç ve bitiş gününün sınıf yoklaması ile açık kütüphane oturumları hemen güncellenir. Aradaki
            geçmiş günlerin yoklaması değişmez.
          </p>
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
        </div>

        <footer className={styles.modalFoot}>
          <button type="button" className={styles.secondary} onClick={onClose} disabled={busy}>Vazgeç</button>
          <button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Kaydediliyor…' : 'İzni kaydet'}</button>
        </footer>
      </form>
    </div>
  );
}
