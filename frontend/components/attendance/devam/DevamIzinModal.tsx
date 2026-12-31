'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { CalendarCheck2, Check, Info, Search, X } from 'lucide-react';
import {
  createBulkIzinler,
  createIzin,
  type IzinSebepKodu,
  type IzinWritePayload,
  type SessionCode,
} from '@/lib/kutuphane-api';
import AppDatePicker from '@/components/ui/AppDatePicker';
import { PERIODS, SEBEP_OPTIONS } from '@/components/kutuphane/izin/izinUtils';
import { trapFocus } from '@/components/attendance/AttendanceNotifySheet';
import { compareTr } from './devamUtils';
import styles from './DevamIzinModal.module.css';

type StudentOption = { id: number; name: string; sinif?: string };

function getInitials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr');
}

function daySpan(start: string, end: string): number {
  if (!start || !end || end < start) return 0;
  const s = new Date(`${start}T00:00:00Z`).getTime();
  const e = new Date(`${end}T00:00:00Z`).getTime();
  return Math.round((e - s) / 86_400_000) + 1;
}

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
  const [studentId, setStudentId] = useState<number | ''>(
    initialStudentId || (students.length === 1 ? students[0].id : ''),
  );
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

  const singleStudent = students.length === 1 ? students[0] : null;
  const selectedStudent = useMemo(
    () => students.find((s) => s.id === studentId) || singleStudent,
    [singleStudent, studentId, students],
  );

  const options = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    return [...students]
      .filter((s) => !q || `${s.name} ${s.sinif || ''}`.toLocaleLowerCase('tr-TR').includes(q) || s.id === studentId)
      .sort((a, b) => compareTr(a.name, b.name));
  }, [query, studentId, students]);

  const days = daySpan(start, end);
  const scopeSummary = fullDay
    ? 'Tam gün'
    : periods.length
      ? PERIODS.filter((p) => periods.includes(p.code)).map((p) => p.label).join(', ')
      : 'Periyot seçilmedi';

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
      const name = selectedStudent?.name || 'Öğrenci';
      onSaved(`${name} için izin kaydedildi.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İzin kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.backdrop} role="presentation" onClick={() => !busy && onClose()}>
      <form
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="devam-izin-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={trapFocus}
        onSubmit={submit}
      >
        <header className={styles.head}>
          <div className={styles.headMain}>
            <span className={styles.headIcon} aria-hidden><CalendarCheck2 size={18} /></span>
            <div style={{ minWidth: 0 }}>
              <h2 id="devam-izin-title">İzin ekle</h2>
              <p>
                {selectedStudent
                  ? `${selectedStudent.name} için sınıf ve kütüphane izni`
                  : 'Öğrenciye sınıf ve kütüphane izni tanımlayın'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Kapat"
            disabled={busy}
            autoFocus
          >
            <X size={16} aria-hidden />
          </button>
        </header>

        <div className={styles.body}>
          <section className={styles.section}>
            <span className={styles.label}>Öğrenci</span>
            {singleStudent ? (
              <div className={styles.studentCard}>
                <span className={styles.avatar} aria-hidden>{getInitials(singleStudent.name)}</span>
                <div className={styles.studentInfo}>
                  <strong>{singleStudent.name}</strong>
                  <small>{singleStudent.sinif || 'Seçili öğrenci'}</small>
                </div>
              </div>
            ) : (
              <>
                <label className={styles.searchWrap}>
                  <Search size={14} aria-hidden />
                  <input
                    type="search"
                    placeholder="Öğrenci adı veya sınıf ara"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <div className={styles.studentList} role="listbox" aria-label="Öğrenci listesi">
                  {options.map((s) => {
                    const active = studentId === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={styles.studentOption}
                        onClick={() => setStudentId(s.id)}
                      >
                        <span>{s.sinif ? `${s.name} · ${s.sinif}` : s.name}</span>
                        {active && <Check size={14} strokeWidth={2.8} aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.label}>Tarih aralığı</span>
              {days > 0 && <span className={styles.dayPill}>{days} gün</span>}
            </div>
            <div className={styles.dateGrid}>
              <div className={styles.inputGroup}>
                <span>Başlangıç</span>
                <AppDatePicker
                  size="small"
                  ariaLabel="Başlangıç tarihi"
                  allowClear={false}
                  value={start}
                  onChange={(iso) => {
                    if (!iso) return;
                    setStart(iso);
                    if (iso > end) setEnd(iso);
                  }}
                />
              </div>
              <div className={styles.inputGroup}>
                <span>Bitiş</span>
                <AppDatePicker
                  size="small"
                  ariaLabel="Bitiş tarihi"
                  allowClear={false}
                  minDate={start}
                  value={end}
                  onChange={(iso) => { if (iso) setEnd(iso); }}
                />
              </div>
            </div>
          </section>

          <fieldset className={styles.section}>
            <legend className={styles.label} style={{ marginBottom: 7 }}>Kapsam</legend>
            <div className={styles.seg} role="group" aria-label="İzin kapsamı">
              <button
                type="button"
                className={styles.segBtn}
                aria-pressed={fullDay}
                onClick={() => setFullDay(true)}
              >
                Tam gün
              </button>
              <button
                type="button"
                className={styles.segBtn}
                aria-pressed={!fullDay}
                onClick={() => setFullDay(false)}
              >
                Periyot seç
              </button>
            </div>
            {!fullDay && (
              <div className={styles.chipRow} style={{ marginTop: 2 }}>
                {PERIODS.map((p) => {
                  const checked = periods.includes(p.code);
                  return (
                    <button
                      key={p.code}
                      type="button"
                      className={styles.chip}
                      aria-pressed={checked}
                      onClick={() => togglePeriod(p.code)}
                    >
                      {checked && <Check size={12} strokeWidth={2.8} aria-hidden />}
                      {p.label}
                    </button>
                  );
                })}
              </div>
            )}
          </fieldset>

          <section className={styles.section}>
            <span className={styles.label}>Sebep</span>
            <div className={styles.chipRow} role="radiogroup" aria-label="İzin sebebi">
              {SEBEP_OPTIONS.map((opt) => {
                const selected = sebepKodu === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={styles.chip}
                    onClick={() => setSebepKodu(opt.value as IzinSebepKodu)}
                  >
                    {selected && <Check size={12} strokeWidth={2.8} aria-hidden />}
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </section>

          <label className={styles.section}>
            <span className={styles.label}>Açıklama</span>
            <input
              className={styles.input}
              value={sebep}
              maxLength={255}
              onChange={(e) => setSebep(e.target.value)}
              placeholder="İsteğe bağlı kısa not…"
            />
          </label>

          <div className={styles.infoBox}>
            <Info size={15} aria-hidden />
            <span>
              Bu izin bundan sonraki sınıf ve kütüphane yoklamalarında öğrenciyi otomatik <strong>izinli</strong> gösterir.
              Bugün, başlangıç ve bitiş gününün açık oturumları hemen güncellenir; geçmiş günler değişmez.
            </span>
          </div>

          {error && <p className={styles.errorBox} role="alert">{error}</p>}
        </div>

        <footer className={styles.foot}>
          <span className={styles.footMeta}>
            {days > 0 ? `${days} gün · ${scopeSummary}` : scopeSummary}
          </span>
          <div className={styles.footActions}>
            <button type="button" className={styles.btnSecondary} onClick={onClose} disabled={busy}>
              Vazgeç
            </button>
            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={busy || !studentId || (!fullDay && periods.length === 0)}
            >
              <Check size={15} aria-hidden />
              {busy ? 'Kaydediliyor…' : 'İzni kaydet'}
            </button>
          </div>
        </footer>
      </form>
    </div>
  );
}
