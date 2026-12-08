'use client';

import { useEffect, useState } from 'react';
import { fetchLessonStudentAttendance, saveLessonStudentAttendance, type AttendanceRosterRow } from '@/lib/academic-api';
import styles from './AttendanceCenter.module.css';

export default function LessonAttendanceEditor({ id, name, onExit }: { id: number; name: string; onExit: () => void }) {
  const [roster, setRoster] = useState<AttendanceRosterRow[] | null>(null);
  const [changes, setChanges] = useState<Record<number, string>>({});
  const [options, setOptions] = useState<{ value: string; label: string }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setError('');
    fetchLessonStudentAttendance(id).then((result) => {
      if (active) {
        setRoster(result.roster);
        setOptions(result.status_options);
      }
    }).catch(() => { if (active) setError('Öğrenci listesi yüklenemedi.'); });
    return () => { active = false; };
  }, [id, attempt]);

  async function save() {
    if (!roster || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await saveLessonStudentAttendance(id, roster.flatMap((row) =>
        changes[row.student_id] ? [{
          student_id: row.student_id, status: changes[row.student_id], note: row.note,
          late_time: changes[row.student_id] === 'LATE' ? row.late_time : null,
        }] : [],
      ));
      setRoster(result.roster);
      setChanges({});
      setSaved(true);
    } catch {
      setError('Yoklama kaydedilemedi. Değişiklikler ekranda duruyor.');
    } finally {
      setBusy(false);
    }
  }

  const dirty = Object.keys(changes).length > 0;
  const marked = roster?.filter((row) => row.record_id || changes[row.student_id]).length ?? 0;
  return (
    <section className={styles.panel} aria-label={name}>
      <header className={styles.toolbar}>
        <h2>{name}</h2>
        <button type="button" disabled={busy} onClick={() => {
          if (!dirty || window.confirm('Kaydedilmemiş değişikliklerden vazgeçilsin mi?')) onExit();
        }}>Oturum listesine dön</button>
      </header>
      {error && <p role="alert">{error} {!roster && <button type="button" onClick={() => setAttempt((value) => value + 1)}>Tekrar dene</button>}</p>}
      {!roster && !error && <p role="status">Öğrenci listesi yükleniyor…</p>}
      {roster && (
        <>
          <p>{marked} / {roster.length} öğrenci işaretlendi</p>
          <ul className={styles.rows}>
            {roster.map((row) => (
              <li key={row.student_id}>
                <strong>{row.student_name}</strong>
                <select aria-label={`${row.student_name} yoklama durumu`}
                  disabled={busy}
                  value={changes[row.student_id] ?? (row.record_id ? row.status : '')}
                  onChange={(event) => {
                    setSaved(false);
                    const value = event.target.value;
                    setChanges((previous) => {
                      const next = { ...previous };
                      if (!value || (row.record_id && row.status === value)) delete next[row.student_id];
                      else next[row.student_id] = value;
                      return next;
                    });
                  }}>
                  <option value="" disabled={Boolean(row.record_id)}>İşaretlenmedi</option>
                  {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </select>
              </li>
            ))}
          </ul>
          <button type="button" className={styles.primary} disabled={!dirty || busy} onClick={() => void save()}>Yoklamayı kaydet</button>
          {saved && <p role="status">Yoklama kaydedildi.</p>}
        </>
      )}
    </section>
  );
}
