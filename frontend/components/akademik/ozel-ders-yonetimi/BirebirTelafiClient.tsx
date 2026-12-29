'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AppDatePicker } from '@/components/ui';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import {
  createTelafi,
  withWarningText,
  fetchOturumlar,
  resolveDersLabel,
  vazgecTelafi,
  vazgecTelafiToplu,
  type BirebirOturum,
} from '@/lib/ozel-ders-api';
import { useOzelDersMeta } from './useOzelDersMeta';
import { useOzelDersToast } from './OzelDersToast';
import { useDersDisplayPref } from './useDersDisplayPref';
import { useAkademikWrite } from '../AkademikAccessContext';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  Badge,
  ConfirmDialog,
  Drawer,
  EmptyState,
  QuickTimePicker,
  Segmented,
  oturumDurumTone,
} from './ozelDersUi';
import {
  IconAlertTriangle,
  IconCalendar,
  IconCheckCircle,
  IconClose,
  IconRefresh,
  IconRotateCcw,
  IconSearch,
} from './icons';
import { trIncludes } from '@/lib/text-format';
import { TELAFI_AKTIF_GUN } from './oturumDurum';
import './ozel-ders.css';
import './telafi.css';

dayjs.locale('tr');

function splitQueue(rows: BirebirOturum[]) {
  const cutoff = dayjs().subtract(TELAFI_AKTIF_GUN, 'day').startOf('day');
  const aktif: BirebirOturum[] = [];
  const eski: BirebirOturum[] = [];
  for (const row of rows) {
    if (dayjs(row.session_date).isBefore(cutoff, 'day')) eski.push(row);
    else aktif.push(row);
  }
  return { aktif, eski };
}

function TelafiRow({
  row,
  useKisaAd,
  busy,
  onPlan,
  onWaiveAsk,
}: {
  row: BirebirOturum;
  useKisaAd: boolean;
  busy: boolean;
  onPlan: () => void;
  onWaiveAsk: () => void;
}) {
  const reason = (row.sebep_display || row.sebep_aciklama || '').trim();
  const sameAsStatus =
    reason.toLocaleLowerCase('tr-TR') === (row.durum_display || '').trim().toLocaleLowerCase('tr-TR');
  const note = !sameAsStatus && reason.length > 42 ? reason : '';
  const shortReason = !sameAsStatus && !note ? reason : '';
  const missed = row.durum === 'OGRENCI_GELMEDI' || row.durum === 'OGRETMEN_GELMEDI';

  return (
    <article className="tf-row">
      <div className="tf-when">
        <strong>{dayjs(row.session_date).format('D MMM')}</strong>
        <span>{row.start_time.slice(0, 5)}–{row.end_time.slice(0, 5)}</span>
      </div>
      <div className="tf-main">
        <div className="tf-name">{row.ogrenci_ad}</div>
        <div className="tf-meta">
          {resolveDersLabel(row, useKisaAd)}
          {row.ogretmen_ad ? ` · ${row.ogretmen_ad}` : ''}
        </div>
        <div className="tf-why">
          <Badge tone={missed ? 'warning' : 'danger'}>{row.durum_display}</Badge>
          {shortReason && <span className="tf-reason">{shortReason}</span>}
        </div>
        {note && <p className="tf-note">{note}</p>}
      </div>
      <div className="tf-actions">
        <button
          type="button"
          className="od-btn od-btn-secondary od-btn-sm"
          disabled={busy}
          onClick={onWaiveAsk}
        >
          Vazgeç
        </button>
        <button
          type="button"
          className="od-btn od-btn-primary od-btn-sm"
          disabled={busy}
          onClick={onPlan}
        >
          <IconRotateCcw size={13} /> Telafi Planla
        </button>
      </div>
    </article>
  );
}

export default function BirebirTelafiClient() {
  const canWrite = useAkademikWrite();
  const { ready, error: metaError } = useOzelDersMeta();
  const { show, node: toastNode } = useOzelDersToast();
  const { useKisaAd, setUseKisaAd } = useDersDisplayPref();

  const uid = useId();
  const searchId = `${uid}-search`;
  const dateInputId = `${uid}-date`;
  const startTimeId = `${uid}-start`;
  const endTimeId = `${uid}-end`;
  const veliNotId = `${uid}-not`;

  const [view, setView] = useState<'bekleyen' | 'gecmis'>('bekleyen');
  const [candidates, setCandidates] = useState<BirebirOturum[]>([]);
  const [telafis, setTelafis] = useState<BirebirOturum[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');

  const [sourceId, setSourceId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [waiveTarget, setWaiveTarget] = useState<BirebirOturum | null>(null);
  const [askBulk, setAskBulk] = useState(false);
  const [eskiOpen, setEskiOpen] = useState(false);
  const [waiving, setWaiving] = useState(false);
  const [form, setForm] = useState({
    session_date: dayjs().add(1, 'day').format('YYYY-MM-DD'),
    start_time: '18:00',
    end_time: '19:00',
    send_whatsapp: true,
    veli_notu: '',
  });

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    if (!ready) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const [c, t] = await Promise.all([
        fetchOturumlar({
          telafi_durumu: 'BEKLENIYOR',
          start_date: dayjs().subtract(400, 'day').format('YYYY-MM-DD'),
          end_date: dayjs().add(30, 'day').format('YYYY-MM-DD'),
          skip_materialize: 1,
        }),
        fetchOturumlar({
          oturum_turu: 'TELAFI',
          start_date: dayjs().subtract(30, 'day').format('YYYY-MM-DD'),
          end_date: dayjs().add(60, 'day').format('YYYY-MM-DD'),
          skip_materialize: 1,
        }),
      ]);
      if (seq !== loadSeq.current) return;
      setCandidates(c);
      setTelafis(t.sort((a, b) => (a.session_date < b.session_date ? 1 : -1)));
    } catch (e) {
      if (seq !== loadSeq.current) return;
      show(e instanceof Error ? e.message : 'Yüklenemedi', 'error');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [ready, show]);

  useEffect(() => {
    void load();
  }, [load]);

  const sourceRow = candidates.find((c) => c.id === sourceId) || null;
  const q = search.trim();
  const filteredCandidates = useMemo(
    () =>
      q
        ? candidates.filter((r) =>
            trIncludes([r.ogrenci_ad, r.ders_ad, r.ders_kisa_ad, r.ogretmen_ad].filter(Boolean).join(' '), q),
          )
        : candidates,
    [candidates, q],
  );
  const filteredTelafis = useMemo(
    () =>
      q
        ? telafis.filter((r) =>
            trIncludes([r.ogrenci_ad, r.ders_ad, r.ders_kisa_ad, r.ogretmen_ad].filter(Boolean).join(' '), q),
          )
        : telafis,
    [telafis, q],
  );
  const { aktif, eski } = splitQueue(filteredCandidates);
  const completedCount = useMemo(
    () => filteredTelafis.filter((t) => ['ISLENDI', 'ONLINE'].includes(t.durum)).length,
    [filteredTelafis],
  );

  function openPlanDrawer(r: BirebirOturum) {
    setSourceId(r.id);
    setForm({
      session_date: dayjs().add(1, 'day').format('YYYY-MM-DD'),
      start_time: r.start_time.slice(0, 5),
      end_time: r.end_time.slice(0, 5),
      send_whatsapp: true,
      veli_notu: '',
    });
  }

  async function confirmWaiveOne() {
    if (!waiveTarget || waiving) return;
    setWaiving(true);
    try {
      await vazgecTelafi(waiveTarget.id);
      setWaiveTarget(null);
      show('Telafiden vazgeçildi. Kaynak ders kaydı korunuyor.');
      await load();
    } catch (err) {
      show(err instanceof Error ? err.message : 'Vazgeçilemedi', 'error');
    } finally {
      setWaiving(false);
    }
  }

  async function confirmWaiveStale() {
    if (eski.length === 0 || waiving) return;
    setWaiving(true);
    try {
      const result = await vazgecTelafiToplu(eski.map((r) => r.id));
      show(`${result.count} eski telafi kapatıldı. Ders kayıtları korunuyor.`);
      setAskBulk(false);
      setEskiOpen(false);
      await load();
    } catch (err) {
      show(err instanceof Error ? err.message : 'Eski kayıtlar kapatılamadı', 'error');
    } finally {
      setWaiving(false);
    }
  }

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!sourceId) return;
    if (!form.session_date) {
      show('Tarih seçin.', 'error');
      return;
    }
    if (form.start_time && form.end_time && form.end_time <= form.start_time) {
      show('Bitiş saati başlangıçtan sonra olmalıdır.', 'error');
      return;
    }
    setSaving(true);
    try {
      const created = await createTelafi(sourceId, {
        session_date: form.session_date,
        start_time: form.start_time,
        end_time: form.end_time,
        send_whatsapp: form.send_whatsapp,
        veli_notu: form.send_whatsapp ? form.veli_notu.trim() : '',
      });
      show(withWarningText('Telafi dersi planlandı.', created));
      setSourceId(null);
      await load();
    } catch (err) {
      show(err instanceof Error ? err.message : 'Telafi oluşturulamadı', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="od-scope">
      {toastNode}

      {metaError && <div className="od-banner-error">{metaError}</div>}

      <section className="tf-command-bar" aria-label="Telafi kontrolleri">
        <div className="tf-command-top">
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: 'bekleyen', label: `Bekleyenler (${aktif.length + eski.length})` },
              { value: 'gecmis', label: `Planlanan & Geçmiş (${filteredTelafis.length})` },
            ]}
          />

          <div className="tf-summary" aria-label="Telafi özeti">
            <span><strong>{aktif.length}</strong> güncel</span>
            {eski.length > 0 && <span><strong>{eski.length}</strong> eski</span>}
            <span><strong>{filteredTelafis.length}</strong> planlandı</span>
            <span><strong>{completedCount}</strong> tamamlandı</span>
          </div>
        </div>

        <div className="tf-command-filters">
          <div className="od-search tf-search">
            <IconSearch size={16} aria-hidden="true" />
            <input
              id={searchId}
              aria-label="Telafi listesinde ara"
              placeholder="Öğrenci, ders veya öğretmen ara…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                className="tf-search-clear"
                aria-label="Aramayı temizle"
                onClick={() => setSearch('')}
              >
                <IconClose size={14} />
              </button>
            )}
          </div>
          <div className="tf-toolbar-right">
            <button
              type="button"
              className={`od-btn od-btn-secondary od-btn-sm${useKisaAd ? ' is-active-pref' : ''}`}
              onClick={() => setUseKisaAd(!useKisaAd)}
              aria-pressed={useKisaAd}
              title="Kısa ad göster (Fizik-1 → Fizik)"
            >
              {useKisaAd ? 'Kısa ad' : 'Uzun ad'}
            </button>
            <button
              type="button"
              className="od-btn od-btn-secondary od-btn-icon"
              onClick={load}
              disabled={loading}
              aria-label="Listeyi yenile"
              title="Yenile"
            >
              <IconRefresh size={15} />
            </button>
          </div>
        </div>
      </section>

      {view === 'bekleyen' ? (
        <>
          <div className="od-card tf-card">
            <div className="od-card-header">
              <h3>
                <IconAlertTriangle size={17} /> Güncel Telafi Kuyruğu
              </h3>
              <span className="od-cell-muted">Son {TELAFI_AKTIF_GUN} gün · {aktif.length} kayıt</span>
            </div>
            <div className="od-card-body">
              {loading ? (
                <PageLoadingCard variant="inline" label="Bekleyen telafiler yükleniyor…" />
              ) : aktif.length === 0 ? (
                <EmptyState
                  icon={<IconCheckCircle size={24} />}
                  title="Güncel telafi borcu yok"
                  description={
                    eski.length
                      ? `Son ${TELAFI_AKTIF_GUN} günde telafi bekleyen ders yok. ${eski.length} eski kaydı aşağıdan yönetebilirsiniz.`
                      : 'Tüm telafi gerektiren oturumlar planlandı veya kapatıldı.'
                  }
                  action={
                    filteredTelafis.length > 0 ? (
                      <button
                        type="button"
                        className="od-btn od-btn-secondary"
                        onClick={() => setView('gecmis')}
                      >
                        Planlanan Telafileri Gör ({filteredTelafis.length})
                      </button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="tf-list">
                  {aktif.map((r) => (
                    <TelafiRow
                      key={r.id}
                      row={r}
                      useKisaAd={useKisaAd}
                      busy={!canWrite || waiving}
                      onPlan={() => openPlanDrawer(r)}
                      onWaiveAsk={() => setWaiveTarget(r)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>

          {eski.length > 0 && (
            <div className="od-card tf-card tf-stale">
              <div className="od-card-header">
                <h3>Eski bekleyenler</h3>
                <span className="od-cell-muted">{TELAFI_AKTIF_GUN} günden eski · {eski.length} kayıt</span>
              </div>
              <div className="od-card-body">
                <p className="tf-stale-copy">
                  Ana listeyi kalabalıklaştırmayan daha eski telafi bekleyen dersler. Tekil planlayabilir veya borcu kapatabilirsiniz.
                </p>
                <div className="tf-stale-actions">
                  <button
                    type="button"
                    className="od-btn od-btn-secondary od-btn-sm"
                    onClick={() => setEskiOpen((v) => !v)}
                  >
                    {eskiOpen ? 'Listeyi gizle' : `Listeyi aç (${eski.length})`}
                  </button>
                  <button
                    type="button"
                    className="od-btn od-btn-danger od-btn-sm"
                    disabled={!canWrite || waiving}
                    title={!canWrite ? 'Salt okuma yetkisi' : undefined}
                    onClick={() => setAskBulk(true)}
                  >
                    Tümünden Vazgeç
                  </button>
                </div>
                {eskiOpen && (
                  <div className="tf-list">
                    {eski.map((r) => (
                      <TelafiRow
                        key={r.id}
                        row={r}
                        useKisaAd={useKisaAd}
                        busy={!canWrite || waiving}
                        onPlan={() => openPlanDrawer(r)}
                        onWaiveAsk={() => setWaiveTarget(r)}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="od-card tf-card">
          <div className="od-card-header">
            <h3>
              <IconCalendar size={17} /> Planlanan &amp; Tamamlanan Telafiler
            </h3>
            <span className="od-cell-muted">{filteredTelafis.length} kayıt</span>
          </div>
          <div className="od-card-body no-pad">
            {loading && filteredTelafis.length === 0 ? (
              <PageLoadingCard variant="inline" label="Telafi oturumları yükleniyor…" />
            ) : filteredTelafis.length === 0 ? (
              <EmptyState
                icon={<IconCalendar size={24} />}
                title="Planlanan telafi oturumu yok"
                description="Bekleyenler sekmesinden yeni bir telafi dersi planlayabilirsiniz."
              />
            ) : (
              <div className="od-table-scroll">
                <table className="od-table">
                  <thead>
                    <tr>
                      <th>Tarih &amp; Saat</th>
                      <th>Öğrenci</th>
                      <th>Ders</th>
                      <th>Kaynak Oturum</th>
                      <th>Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTelafis.map((r) => (
                      <tr key={r.id}>
                        <td className="od-cell-time">
                          {dayjs(r.session_date).format('DD.MM.YYYY')} {r.start_time.slice(0, 5)}
                        </td>
                        <td className="od-cell-primary">{r.ogrenci_ad}</td>
                        <td>{resolveDersLabel(r, useKisaAd)}</td>
                        <td>
                          {r.kaynak_oturum ? (
                            <span className="od-cell-muted" title={`Kaynak #${r.kaynak_oturum.id}`}>
                              {dayjs(r.kaynak_oturum.session_date).format('DD.MM.YYYY')} tarihli ders telafisi
                            </span>
                          ) : (
                            <span className="od-cell-muted">#{r.replaces_oturum || '—'}</span>
                          )}
                        </td>
                        <td>
                          <Badge tone={oturumDurumTone(r.durum)}>{r.durum_display}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <Drawer
        open={Boolean(sourceId)}
        onClose={() => setSourceId(null)}
        title="Telafi Oluştur"
        description={
          sourceRow
            ? `${sourceRow.ogrenci_ad} · ${resolveDersLabel(sourceRow, useKisaAd)} dersinin telafisi`
            : ''
        }
        footer={
          <>
            <button type="button" className="od-btn od-btn-secondary" onClick={() => setSourceId(null)}>
              Vazgeç
            </button>
            <button type="submit" form="od-telafi-form" className="od-btn od-btn-primary" disabled={saving}>
              {saving ? 'Oluşturuluyor…' : 'Telafiyi Oluştur'}
            </button>
          </>
        }
      >
        <form id="od-telafi-form" className="od-form" onSubmit={onCreate}>
          <div className="od-form-group">
            <label htmlFor={dateInputId}>
              Tarih <span className="req">*</span>
            </label>
            <AppDatePicker
              id={dateInputId}
              ariaLabel="Telafi tarihi"
              value={form.session_date}
              onChange={(iso) => setForm((f) => ({ ...f, session_date: iso }))}
            />
          </div>
          <div className="od-form-row">
            <div className="od-form-group">
              <label htmlFor={startTimeId}>Başlangıç</label>
              <QuickTimePicker
                id={startTimeId}
                ariaLabel="Telafi başlangıç saati"
                required
                value={form.start_time}
                onChange={(val) => setForm((f) => ({ ...f, start_time: val }))}
              />
            </div>
            <div className="od-form-group">
              <label htmlFor={endTimeId}>Bitiş</label>
              <QuickTimePicker
                id={endTimeId}
                ariaLabel="Telafi bitiş saati"
                required
                value={form.end_time}
                onChange={(val) => setForm((f) => ({ ...f, end_time: val }))}
              />
            </div>
          </div>
          <label className="od-checkbox-row">
            <input
              type="checkbox"
              checked={form.send_whatsapp}
              onChange={(e) => setForm((f) => ({ ...f, send_whatsapp: e.target.checked }))}
            />
            Veliye WhatsApp bildirimi gönder — Özel Ders Telafi Bilgilendirmesi
          </label>
          {form.send_whatsapp && (
            <div className="od-form-group">
              <label htmlFor={veliNotId}>Veliye ek bilgi</label>
              <textarea
                id={veliNotId}
                rows={2}
                value={form.veli_notu}
                onChange={(e) => setForm((f) => ({ ...f, veli_notu: e.target.value }))}
                placeholder="İsteğe bağlı; WhatsApp mesajına eklenir"
              />
            </div>
          )}
          <span className="od-form-hint">
            Ders, öğrenci ve öğretmen kaynak oturumdan otomatik devralınır.
          </span>
        </form>
      </Drawer>

      <ConfirmDialog
        open={Boolean(waiveTarget)}
        danger
        busy={waiving}
        title="Telafiden vazgeç"
        confirmLabel="Telafiden Vazgeç"
        cancelLabel="İptal"
        description={
          waiveTarget
            ? `${waiveTarget.ogrenci_ad} · ${resolveDersLabel(waiveTarget, useKisaAd)} (${dayjs(waiveTarget.session_date).format('DD.MM.YYYY')}) için telafi beklentisi kapatılacak; kaynak yoklama kaydı durur.`
            : ''
        }
        onCancel={() => {
          if (!waiving) setWaiveTarget(null);
        }}
        onConfirm={() => void confirmWaiveOne()}
      />

      <ConfirmDialog
        open={askBulk}
        danger
        busy={waiving}
        title="Eski telafilerden toplu vazgeç"
        confirmLabel={`Tümünden Vazgeç (${eski.length})`}
        cancelLabel="İptal"
        description={`Son ${TELAFI_AKTIF_GUN} günden eski ${eski.length} bekleyen telafi kaydı kapatılacak. Yoklama kayıtları korunur.`}
        onCancel={() => {
          if (!waiving) setAskBulk(false);
        }}
        onConfirm={() => void confirmWaiveStale()}
      />
    </div>
  );
}
