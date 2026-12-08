'use client';

import Link from 'next/link';
import { ArrowLeft, Bell, CalendarDays, Clock, Eye, MessageCircle, Save, TriangleAlert } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from '@/lib/api';
import { useKurum } from '@/lib/contexts/KurumContext';
import styles from '@/components/attendance/AttendanceCenter.module.css';

const policies = [
  { field: 'parent_time', kind: 'parent', label: 'Günlük veli devamsızlık özeti', defaultTime: '18:30', detail: 'Aynı günün sınıf periyotları · WhatsApp' },
  { field: 'daily_time', kind: 'daily', label: 'Günlük personel raporu', defaultTime: '19:00', detail: 'Aynı gün · Uygulama bildirimi' },
  { field: 'weekly_time', kind: 'weekly', label: 'Haftalık personel raporu', defaultTime: '09:00', detail: 'Pazartesi · Önceki takvim haftası' },
  { field: 'monthly_time', kind: 'monthly', label: 'Aylık personel raporu', defaultTime: '09:00', detail: 'Ayın ilk günü · Önceki ay' },
] as const;

type TimeField = typeof policies[number]['field'];
type Settings = Record<TimeField, string | null> & {
  sube: string;
  coach_reports: boolean;
  manager: string | null;
  last_runs: Record<string, { date: string; queued?: number; skipped?: number; notified?: number }>;
};
type Preview = { date: string; recipients: Array<{ id: number; student: string; guardian: string; body: string; blocked: string }> };
const endpoint = '/api/academic/attendance-automation/';

export default function AttendanceAutomationPage() {
  const { activeSube } = useKurum();
  return <AutomationForm key={activeSube?.id ?? 'none'} />;
}

function AutomationForm() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [dirty, setDirty] = useState(false);

  function edit(patch: Partial<Settings>) {
    setSettings((current) => current ? { ...current, ...patch } : current);
    setDirty(true);
    setStatus('');
  }

  useEffect(() => {
    let current = true;
    apiFetch<Settings>(endpoint).then((response) => {
      if (!current) return;
      if (response.success && response.data) setSettings(response.data);
      else setError('Otomasyon ayarları yüklenemedi. Bağlam menüsünden şubeyi kontrol edip tekrar deneyin.');
    }).catch(() => { if (current) setError('Otomasyon ayarları yüklenemedi.'); });
    return () => { current = false; };
  }, [attempt]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await apiFetch<Settings>(endpoint, { method: 'PUT', body: JSON.stringify(settings) });
      if (!result.success || !result.data) throw new Error('Ayarlar kaydedilemedi. Saatleri ve şube seçimini kontrol edip tekrar deneyin.');
      setSettings(result.data);
      setDirty(false);
      setStatus('Otomasyon ayarları kaydedildi.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ayarlar kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  }

  async function loadPreview() {
    setBusy(true);
    setError('');
    setPreview(null);
    try {
      const result = await apiFetch<{ preview: Preview }>(`${endpoint}?preview=1`);
      if (!result.success || !result.data) throw new Error('Önizleme yüklenemedi. Tekrar deneyin.');
      setPreview(result.data.preview);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Önizleme yüklenemedi.');
    } finally {
      setBusy(false);
    }
  }

  const enabled = settings ? policies.filter(({ field }) => settings[field]).length : 0;

  return (
    <main className={styles.page}>
      <header className={styles.featureHeader}>
        <Link className={styles.backLink} href="/admin/yoklama"><ArrowLeft size={16} aria-hidden /> Yoklama Merkezi</Link>
        <div className={styles.headerLine}>
          <div><h1>Yoklama otomasyonu</h1><p>Veli mesajlarının ve personel raporlarının saatlerini belirleyin.</p></div>
          <span className={styles.contextTag}><Clock size={15} aria-hidden /> {settings?.sube || 'Seçili şube'} · İstanbul saati</span>
        </div>
      </header>

      {error && (
        <div role="alert" className={styles.notice} data-tone="error">
          <TriangleAlert size={20} aria-hidden />
          <div><strong>{settings ? 'İşlem tamamlanamadı' : 'Ayarlar şu anda açılamıyor'}</strong><p>{error}</p></div>
          {!settings && <button type="button" className={styles.secondary} onClick={() => {
            setError('');
            setAttempt((value) => value + 1);
          }}>Tekrar dene</button>}
        </div>
      )}
      {!settings && !error && <div className={styles.panel} role="status">Ayarlar yükleniyor…</div>}

      {settings && (
        <form className={styles.automationGrid} data-dirty={dirty} onSubmit={save}>
          <div className={styles.stack}>
            {(['parent', 'staff'] as const).map((group) => (
              <section className={styles.settingsCard} key={group}>
                <header className={styles.cardHeader}>
                  <span className={styles.iconTile}>{group === 'parent' ? <MessageCircle size={20} aria-hidden /> : <CalendarDays size={20} aria-hidden />}</span>
                  <div><h2>{group === 'parent' ? 'Veli bildirimleri' : 'Yönetici ve koç raporları'}</h2>
                    <p>{group === 'parent' ? 'WhatsApp üzerinden günlük sınıf yoklaması özeti' : 'Uygulama içi bildirim'}</p></div>
                </header>
                {policies.filter(({ kind }) => (kind === 'parent') === (group === 'parent')).map(({ field, kind, label, detail, defaultTime }) => {
                  const value = settings[field];
                  return (
                    <div className={styles.settingRow} key={field}>
                      <div><strong>{label}</strong><small>{detail}</small></div>
                      <div className={styles.settingControls}>
                        <input className={styles.switch} role="switch" type="checkbox" aria-label={label}
                          checked={Boolean(value)} onChange={(event) => edit({ [field]: event.target.checked ? defaultTime : null })} />
                        {value && <input aria-label={`${label} saati`} type="time" value={value} required
                          onChange={(event) => { if (event.target.value) edit({ [field]: event.target.value }); }} />}
                      </div>
                    </div>
                  );
                })}
                {group === 'parent' ? (
                  <div className={styles.cardFooter}>
                    <p>Gönderim için onaylı bir WhatsApp şablonu gerekir.</p>
                    <button className={styles.secondary} type="button" onClick={() => void loadPreview()} disabled={busy}>
                      <Eye size={16} aria-hidden /> Bugünkü veli mesajlarını önizle
                    </button>
                  </div>
                ) : (
                  <label className={styles.settingRow}>
                    <div><strong>Koçları dahil et</strong><small>Koçlara yalnızca kendi öğrencilerinin özeti gider.</small></div>
                    <input className={styles.switch} role="switch" type="checkbox" checked={settings.coach_reports}
                      onChange={(event) => edit({ coach_reports: event.target.checked })} />
                  </label>
                )}
              </section>
            ))}
            {preview && (
              <section className={styles.panel}>
                <h2>Veli mesajı önizlemesi</h2>
                <p role="status">{preview.date} · {preview.recipients.length} veli adayı</p>
                {preview.recipients.length === 0 && <p>Bugün bildirim için uygun kayıt bulunamadı.</p>}
                <ul className={styles.rows}>
                  {preview.recipients.map((recipient) => (
                    <li key={recipient.id}>
                      <div><strong>{recipient.student}</strong><small>{recipient.guardian}</small></div>
                      <span>{recipient.body}</span>
                      <small>{recipient.blocked || 'Gönderime uygun'}</small>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <aside className={styles.stack}>
            <section className={styles.panel}>
              <div className={styles.toolbar}><h2>Gönderim özeti</h2><Bell size={18} aria-hidden /></div>
              <p><strong>{enabled} / {policies.length}</strong> zamanlama açık</p>
              <p>Yönetici alıcısı <strong>{settings.manager || 'Ayarı kaydeden kişi'}</strong></p>
              <ul className={styles.history}>
                {policies.map(({ kind, label }) => {
                  const last = settings.last_runs[kind];
                  return <li key={kind}><strong>{label}</strong><small>{last
                    ? `${last.date} · ${last.notified === undefined
                      ? `${last.queued ?? 0} kuyruğa alındı, ${last.skipped ?? 0} atlandı`
                      : `${last.notified} personel bildirimi`}`
                    : 'Çalıştırma kaydı yok'}</small></li>;
                })}
              </ul>
            </section>
            <div className={styles.saveBar}>
              <span role="status">{status || (dirty ? 'Kaydedilmemiş değişiklikler var' : 'Ayarlar güncel')}</span>
              <button className={styles.primary} type="submit" disabled={busy || !dirty}><Save size={16} aria-hidden /> Ayarları kaydet</button>
            </div>
          </aside>
        </form>
      )}
    </main>
  );
}
