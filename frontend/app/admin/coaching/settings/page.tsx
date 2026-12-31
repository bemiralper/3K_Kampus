'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Flame,
  Info,
  MessageSquareText,
  Save,
  Settings2,
  ShieldAlert,
} from 'lucide-react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { useAuth } from '@/lib/contexts/AuthContext';
import {
  fetchAttendanceThresholds,
  saveAttendanceThresholds,
  type AttendanceThresholds,
} from '@/lib/coaching-api';
import styles from './settings.module.css';

const KURUM_THRESHOLD_ADMIN_ROLES = new Set(['super_admin', 'kurum_yoneticisi', 'admin']);

const EMPTY: AttendanceThresholds = {
  absence_attention: 3,
  absence_alarm: 5,
  late_attention: 3,
  late_alarm: 5,
  consecutive_absent_alarm: 2,
  recommended_action_attention: 'Öğrenciyle görüş',
  recommended_action_alarm: 'Öğrenciyle görüş',
};

export default function SettingsPage() {
  const { user } = useAuth();
  const [form, setForm] = useState<AttendanceThresholds>(EMPTY);
  const [canEditServer, setCanEditServer] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const canEdit = canEditServer ?? Boolean(
    user?.is_superuser || KURUM_THRESHOLD_ADMIN_ROLES.has(user?.role_code || ''),
  );

  useEffect(() => {
    fetchAttendanceThresholds().then((res) => {
      if (res.success && res.data) {
        setForm({ ...EMPTY, ...res.data });
        if (typeof res.data.can_edit === 'boolean') setCanEditServer(res.data.can_edit);
      } else {
        setError(res.error || 'Eşikler yüklenemedi.');
      }
      setLoading(false);
    }).catch(() => {
      setError('Eşikler yüklenemedi.');
      setLoading(false);
    });
  }, []);

  const setNum = (key: keyof AttendanceThresholds, value: string) => {
    setSaved('');
    setForm((prev) => ({ ...prev, [key]: Number(value) }));
  };

  const save = async () => {
    setSaving(true);
    setError('');
    setSaved('');
    try {
      const res = await saveAttendanceThresholds(form);
      if (res.success && res.data) {
        setForm({ ...EMPTY, ...res.data });
        setSaved('Eşikler kaydedildi. Günlük yoklama yine yalnızca bildirim üretir; eşik aşılınca Risk Merkezi’ne düşer.');
      } else {
        setError(res.error || 'Kaydedilemedi.');
      }
    } catch {
      setError('Kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <div className={styles.heroLeft}>
            <span className={styles.heroIcon} aria-hidden><Settings2 size={20} /></span>
            <div className={styles.heroText}>
              <h1 className={styles.heroTitle}>Koçluk Ayarları</h1>
              <p className={styles.heroSub}>Yoklama eşikleri ve otomatik risk kuralları</p>
            </div>
          </div>
          <div className={styles.heroActions}>
            <Link href="/admin/yoklama/takip" className={styles.btn}>
              <BarChart3 size={15} aria-hidden /> Devam Analizi
            </Link>
            <Link href="/admin/yoklama" className={styles.btn}>
              <ClipboardCheck size={15} aria-hidden /> Günlük Yoklama
            </Link>
          </div>
        </div>
      </header>

      <div className={styles.infoBanner}>
        <Info size={17} aria-hidden />
        <span>
          Günlük yoklama koça bildirim gider. <strong>Risk Merkezi’ne kayıt</strong> yalnızca dikkat / alarm eşiği
          aşıldığında veya ardışık gelmeme kuralı tetiklenince açılır. Sabah, öğle ve akşam aynı gün sayılır.
        </span>
      </div>

      {loading ? (
        <PageLoadingCard label="Koçluk ayarları yükleniyor…" />
      ) : (
        <fieldset disabled={!canEdit || saving} className={styles.fieldset}>
          {!canEdit && (
            <div role="status" className={styles.warnBanner}>
              <ShieldAlert size={17} aria-hidden />
              <span>Kurum geneli yoklama eşiklerini yalnızca kurum yöneticisi veya süper admin güncelleyebilir. Bu ekran salt okunur açıldı.</span>
            </div>
          )}

          <div className={styles.grid}>
            <section className={styles.card}>
              <div className={styles.cardHead}>
                <span className={styles.iconTile} data-tone="bad" aria-hidden><AlertTriangle size={18} /></span>
                <div>
                  <h2>Devamsızlık</h2>
                  <p>Toplam devamsız gün eşikleri</p>
                </div>
              </div>
              <div className={styles.fields}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <i className={styles.toneDot} data-tone="warn" aria-hidden />
                    Dikkat eşiği (gün)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={form.absence_attention}
                    onChange={(e) => setNum('absence_attention', e.target.value)}
                    className={styles.input}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <i className={styles.toneDot} data-tone="bad" aria-hidden />
                    Alarm eşiği (gün)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={form.absence_alarm}
                    onChange={(e) => setNum('absence_alarm', e.target.value)}
                    className={styles.input}
                  />
                </label>
              </div>
            </section>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <span className={styles.iconTile} data-tone="warn" aria-hidden><Clock size={18} /></span>
                <div>
                  <h2>Geç kalma</h2>
                  <p>Geç kalma gün eşikleri</p>
                </div>
              </div>
              <div className={styles.fields}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <i className={styles.toneDot} data-tone="warn" aria-hidden />
                    Dikkat eşiği (gün)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={form.late_attention}
                    onChange={(e) => setNum('late_attention', e.target.value)}
                    className={styles.input}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <i className={styles.toneDot} data-tone="bad" aria-hidden />
                    Alarm eşiği (gün)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={form.late_alarm}
                    onChange={(e) => setNum('late_alarm', e.target.value)}
                    className={styles.input}
                  />
                </label>
              </div>
            </section>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <span className={styles.iconTile} data-tone="bad" aria-hidden><Flame size={18} /></span>
                <div>
                  <h2>Ardışık devamsızlık</h2>
                  <p>Kesintisiz gelmeme alarm kuralı</p>
                </div>
              </div>
              <div className={styles.fieldsSingle}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <i className={styles.toneDot} data-tone="bad" aria-hidden />
                    Ardışık gün gelmeme alarmı
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={form.consecutive_absent_alarm}
                    onChange={(e) => setNum('consecutive_absent_alarm', e.target.value)}
                    className={styles.input}
                  />
                </label>
              </div>
            </section>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <span className={styles.iconTile} aria-hidden><MessageSquareText size={18} /></span>
                <div>
                  <h2>Önerilen aksiyon</h2>
                  <p>Risk kartlarında görünen varsayılan yönlendirme</p>
                </div>
              </div>
              <div className={styles.fields}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Dikkat</span>
                  <input
                    type="text"
                    value={form.recommended_action_attention}
                    onChange={(e) => {
                      setSaved('');
                      setForm((p) => ({ ...p, recommended_action_attention: e.target.value }));
                    }}
                    className={styles.input}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Alarm</span>
                  <input
                    type="text"
                    value={form.recommended_action_alarm}
                    onChange={(e) => {
                      setSaved('');
                      setForm((p) => ({ ...p, recommended_action_alarm: e.target.value }));
                    }}
                    className={styles.input}
                  />
                </label>
              </div>
            </section>
          </div>

          {error ? (
            <div role="alert" className={styles.errorBanner}>
              <AlertTriangle size={16} aria-hidden />
              <span>{error}</span>
            </div>
          ) : null}
          {saved ? (
            <div role="status" className={styles.okBanner}>
              <CheckCircle2 size={16} aria-hidden />
              <span>{saved}</span>
            </div>
          ) : null}

          <div className={styles.saveBar}>
            <span className={styles.saveHint}>
              {canEdit ? 'Değişiklikler tüm kurum şubelerindeki risk eşiklerini etkiler.' : 'Güncelleme için kurum yöneticisi yetkisi gerekir.'}
            </span>
            <button
              type="button"
              onClick={save}
              disabled={!canEdit || saving}
              className={styles.btnPrimary}
            >
              <Save size={15} aria-hidden />
              {saving ? 'Kaydediliyor…' : 'Eşikleri kaydet'}
            </button>
          </div>
        </fieldset>
      )}
    </main>
  );
}
