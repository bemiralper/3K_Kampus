'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import Link from 'next/link';
import { Alert, Button, Input, Modal } from 'antd';
import {
  bordroAktar, bulkApproveHakedis, changeHakedisDecision, downloadHakedisReport,
  fetchEffectiveUcretRules, fetchHakedisPage, previewHakedisTransfer, recalculateHakedis, resolveDersLabel, seedUcretKurallari,
  type BirebirHakedis, type HakedisTransferPreview,
} from '@/lib/ozel-ders-api';
import { useKurum } from '@/lib/contexts/KurumContext';
import { useDersDisplayPref } from './useDersDisplayPref';
import { useOzelDersToast } from './OzelDersToast';
import { Badge, EmptyState, PageHeader, SkeletonRows, hakedisDurumTone } from './ozelDersUi';
import { IconChevronLeft, IconChevronRight, IconRefresh, IconSearch, IconWallet } from './icons';
import './ozel-ders.css';

const statusOptions = [
  ['', 'Tümü'], ['INCELEME', 'İnceleme gerekli'], ['TASLAK', 'Taslak'],
  ['ONAYLANDI', 'Onaylandı'], ['BORDOYA_ISLENDI', 'Bordroya işlendi'],
  ['UCRETSIZ', 'Ücretsiz'], ['IPTAL', 'İptal'],
] as const;
const pageSize = 25;
const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const unitNames: Record<string, string> = { SAAT_BASI: 'saat', DERS_BASI: 'ders' };
const ruleNames: Record<string, string> = {
  MESAI_DISI_SADECE: 'Sadece mesai dışında', HER_ZAMAN: 'Her zaman', HICBIR_ZAMAN: 'Ücretsiz',
};

type Dialog =
  | { type: 'details' | 'cancel' | 'undo' | 'restore' | 'recalculate'; row: BirebirHakedis }
  | { type: 'rules'; rows: Awaited<ReturnType<typeof fetchEffectiveUcretRules>> }
  | { type: 'seed' }
  | { type: 'approve'; rows: BirebirHakedis[] }
  | { type: 'transfer'; preview: HakedisTransferPreview; teacher?: number }
  | { type: 'result'; failures: { row: BirebirHakedis; error: string }[] };

function distinctOptions(entries: [number | undefined, string][]) {
  const labels = new Map<number, string>();
  entries.forEach(([id, label]) => {
    if (id && label) labels.set(id, label);
  });
  const repeated = new Map<string, number>();
  labels.forEach((label) => repeated.set(label, (repeated.get(label) || 0) + 1));
  return [...labels].sort((a, b) => a[1].localeCompare(b[1], 'tr')).map(([id, label]) => (
    <option key={id} value={id}>{label}{(repeated.get(label) || 0) > 1 ? ` (#${id})` : ''}</option>
  ));
}

function rowTitle(row: BirebirHakedis) {
  return `${row.ogretmen_ad} · ${row.ders_ad} · ${dayjs(row.tarih).format('DD.MM.YYYY')}`;
}

function sumMoney(rows: BirebirHakedis[]) {
  return rows.reduce((total, row) => total + Math.round(row.tutar * 100), 0) / 100;
}

export default function HakedisTakibiClient() {
  const { activeKurum, activeSube, activeEgitimYili, initialized } = useKurum();
  const contextKey = `${activeKurum?.id ?? ''}:${activeSube?.id ?? ''}:${activeEgitimYili?.id ?? ''}`;
  const ready = Boolean(initialized && activeKurum && activeSube);
  const { show, node: toastNode } = useOzelDersToast();
  const { useKisaAd, setUseKisaAd } = useDersDisplayPref();
  const [period, setPeriod] = useState(() => dayjs().startOf('month'));
  const yil = period.year();
  const ay = period.month() + 1;
  const scope = `${contextKey}:${yil}:${ay}`;
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchHakedisPage>> & { scope: string; requestKey: string }>();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [teacher, setTeacher] = useState('');
  const [student, setStudent] = useState('');
  const [lesson, setLesson] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dialogError, setDialogError] = useState('');
  const [reason, setReason] = useState('');
  const requestSequence = useRef(0);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const requestKey = JSON.stringify([scope, page, status, query.trim(), teacher, student, lesson]);
  const latestRequest = useRef(requestKey);
  latestRequest.current = requestKey;
  const loaded = data?.scope === scope;
  const currentData = loaded && data.requestKey === requestKey;
  const pagination = loaded ? data.pagination : undefined;
  const rows = useMemo(() => loaded ? data.rows : [], [loaded, data]);
  const caps = loaded ? data.capabilities : undefined;

  const load = useCallback(async () => {
    if (!ready || latestRequest.current !== requestKey) return;
    const sequence = ++requestSequence.current;
    setLoading(true);
    setLoadError('');
    setSelected([]);
    try {
      const payload = await fetchHakedisPage({
        yil, ay, page, durum: status || undefined, q: query.trim() || undefined,
        ogretmen_id: teacher || undefined, ogrenci_id: student || undefined, ders_id: lesson || undefined,
      });
      if (payload.pagination && page > 1 && payload.pagination.filtered_count <= (page - 1) * pageSize) {
        if (sequence === requestSequence.current && latestRequest.current === requestKey) setPage(Math.max(1, Math.ceil(payload.pagination.filtered_count / pageSize)));
        return;
      }
      if (sequence === requestSequence.current && latestRequest.current === requestKey) setData({ ...payload, scope, requestKey });
    } catch (error) {
      if (sequence !== requestSequence.current || latestRequest.current !== requestKey) return;
      setData(undefined);
      setLoadError(error instanceof Error ? error.message : 'Hakedişler yüklenemedi.');
    } finally {
      if (sequence === requestSequence.current && latestRequest.current === requestKey) setLoading(false);
    }
  }, [ready, scope, yil, ay, page, status, query, teacher, student, lesson, requestKey]);

  const currentLoad = useRef(load);
  currentLoad.current = load;
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setDialog(null); setBusy(false); }, [scope]);
  const keyword = query.trim().toLocaleLowerCase('tr');
  const filtered = pagination ? rows : rows.filter((row) => (
    (!status || row.durum === status)
    && (!teacher || String(row.ogretmen) === teacher)
    && (!student || String(row.ogrenci) === student)
    && (!lesson || String(row.ders) === lesson)
    && (!keyword || [row.ogretmen_ad, row.ogrenci_ad, row.ders_ad, row.ders_kisa_ad, row.aciklama, row.durum_display]
      .join(' ').toLocaleLowerCase('tr').includes(keyword))
  ));
  const filteredCount = pagination?.filtered_count ?? filtered.length;
  const periodCount = pagination?.period_count ?? rows.length;
  const pageCount = Math.max(1, Math.ceil(filteredCount / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = pagination ? rows : filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const selectedRows = filtered.filter((row) => row.durum === 'TASLAK' && selected.includes(row.id));
  const selectable = visibleRows.filter((row) => row.durum === 'TASLAK');
  const checked = selectable.length > 0 && selectable.every((row) => selected.includes(row.id));
  const partlyChecked = selectable.some((row) => selected.includes(row.id)) && !checked;
  const transferTeacher = teacher ? Number(teacher) : undefined;
  const approvedCount = pagination?.approved_for_transfer ?? rows.filter((row) => row.durum === 'ONAYLANDI' && (!transferTeacher || row.ogretmen === transferTeacher)).length;
  const controlsLocked = !currentData || loading || busy;
  const filteredByUser = Boolean(status || query || teacher || student || lesson);

  function resetSelection() { setSelected([]); setPage(1); }
  function changePeriod(next: dayjs.Dayjs) {
    if (next.year() < 2000 || next.year() > 2100) return;
    setPeriod(next);
    setTeacher('');
    setStudent('');
    setLesson('');
    resetSelection();
  }
  function open(next: Dialog) {
    setReason('');
    setDialogError('');
    setDialog(next);
  }
  async function prepareTransfer() {
    setBusy(true);
    try {
      const preview = await previewHakedisTransfer(yil, ay, transferTeacher);
      if (activeScope.current === scope) open({ type: 'transfer', preview, teacher: transferTeacher });
    } catch (error) {
      show(error instanceof Error ? error.message : 'Aktarım önizlemesi yüklenemedi.', 'error');
    } finally { setBusy(false); }
  }
  async function openRules() {
    setBusy(true);
    try {
      const rules = await fetchEffectiveUcretRules();
      if (activeScope.current === scope) open({ type: 'rules', rows: rules });
    } catch (error) {
      show(error instanceof Error ? error.message : 'Ücret kuralları yüklenemedi.', 'error');
    } finally { setBusy(false); }
  }
  async function exportReport(format: 'pdf' | 'xlsx') {
    setBusy(true);
    try {
      await downloadHakedisReport({
        yil, ay, durum: status || undefined, q: query || undefined,
        ogretmen_id: teacher || undefined, ogrenci_id: student || undefined, ders_id: lesson || undefined,
      }, format);
    } catch (error) {
      show(error instanceof Error ? error.message : 'Rapor indirilemedi.', 'error');
    } finally { setBusy(false); }
  }
  async function execute() {
    if (!dialog || busy || !currentData || activeScope.current !== scope) return;
    setBusy(true);
    setDialogError('');
    try {
      switch (dialog.type) {
        case 'approve': {
          const result = await bulkApproveHakedis(dialog.rows.map((row) => row.id));
          const failures = dialog.rows.flatMap((row) => {
            const outcome = result.find((item) => item.id === row.id);
            return outcome?.ok ? [] : [{ row, error: outcome?.error || 'İşlem sonucu alınamadı.' }];
          });
          if (failures.length) setDialog({ type: 'result', failures });
          else setDialog(null);
          show(`${result.filter((item) => item.ok).length} hakediş onaylandı.`);
          break;
        }
        case 'cancel':
        case 'undo':
        case 'restore':
          await changeHakedisDecision(dialog.row.id, reason.trim(), dialog.type);
          show({ cancel: 'Hakediş iptal edildi.', undo: 'Onay geri alındı.', restore: 'İptal geri alındı.' }[dialog.type]);
          setDialog(null);
          break;
        case 'recalculate': {
          const row = await recalculateHakedis(dialog.row.oturum);
          show(`${row.durum_display} · ${row.aciklama}`);
          setDialog(null);
          break;
        }
        case 'seed': {
          const result = await seedUcretKurallari('kurum');
          show(`${result.created} kurum varsayılanı oluşturuldu.`);
          open({ type: 'rules', rows: await fetchEffectiveUcretRules() });
          break;
        }
        case 'transfer': {
          const result = await bordroAktar(yil, ay, dialog.teacher);
          show(`${result.hakedis_linked} hakediş, ${result.bordro_updated} bordroya aktarıldı.`);
          setDialog(null);
          break;
        }
        default:
          return;
      }
      await currentLoad.current();
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : 'İşlem tamamlanamadı.');
    } finally { setBusy(false); }
  }

  const detailsRow = dialog && 'row' in dialog ? dialog.row : null;
  const screens = [
    { label: 'Dönem toplamı', value: money.format(pagination?.period_total ?? sumMoney(rows.filter((row) => row.durum !== 'IPTAL'))), valueFilter: '' },
    ...statusOptions.filter(([key]) => ['INCELEME', 'TASLAK', 'ONAYLANDI', 'BORDOYA_ISLENDI'].includes(key)).map(
      ([key, label]) => ({ label, value: pagination?.counts[key] ?? rows.filter((row) => row.durum === key).length, valueFilter: key }),
    ),
  ];
  const reasonRequired = dialog?.type === 'cancel' || dialog?.type === 'undo' || dialog?.type === 'restore';
  const viewOnly = dialog?.type === 'details' || dialog?.type === 'result' || dialog?.type === 'rules';
  const dialogTitle = dialog && ({
    details: 'Hakediş ayrıntısı', cancel: 'Hakedişi iptal et', undo: 'Hakediş onayını geri al',
    recalculate: 'Hakedişi hesapla', approve: 'Hakedişleri onayla', transfer: 'Bordro aktarım önizlemesi',
    result: 'Onaylanamayan hakedişler', restore: 'Hakediş iptalini geri al', rules: 'Etkin ücret kuralları', seed: 'Kurum varsayılanlarını oluştur',
  }[dialog.type]);

  return (
    <div className="od-scope od-hakedis">
      {toastNode}
      <PageHeader icon={<IconWallet size={19} />} title="Hakediş Takibi"
        description={activeEgitimYili ? `${period.locale('tr').format('MMMM YYYY')} · ${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}` : period.locale('tr').format('MMMM YYYY')}
        actions={<>
          {caps?.can_manage && <button type="button" className="od-btn od-btn-secondary" onClick={() => void openRules()} disabled={controlsLocked}>Ücret kuralları</button>}
          <button type="button" className="od-btn od-btn-secondary" onClick={() => void exportReport('xlsx')} disabled={controlsLocked || !filtered.length}>Excel indir</button>
          <button type="button" className="od-btn od-btn-secondary" onClick={() => void exportReport('pdf')} disabled={controlsLocked || !filtered.length}>PDF indir</button>
          {caps?.can_manage && <button type="button" className="od-btn od-btn-success" onClick={() => void prepareTransfer()} disabled={controlsLocked || !approvedCount}>
            {teacher ? 'Öğretmeni bordroya aktar' : 'Ayı bordroya aktar'} ({approvedCount})
          </button>}
        </>}
      />
      <div className="od-hk-cards">
        {screens.map((card) => <button type="button" key={card.label} aria-pressed={status === card.valueFilter}
          className={`od-hk-card${status === card.valueFilter ? ' is-active' : ''}`}
          onClick={() => { setStatus(card.valueFilter); resetSelection(); }}>
          <span>{card.label}</span><strong>{card.value}</strong>
        </button>)}
      </div>

      <section className="od-hk-panel" aria-label="Dönem ve filtreler">
        <div className="od-hk-period">
          <button type="button" className="od-btn od-btn-secondary od-btn-icon" aria-label="Önceki ay" disabled={busy || (yil === 2000 && ay === 1)}
            onClick={() => changePeriod(period.subtract(1, 'month'))}><IconChevronLeft size={16} /></button>
          <strong className="od-hk-period-label">{period.locale('tr').format('MMMM YYYY')}</strong>
          <button type="button" className="od-btn od-btn-secondary od-btn-icon" aria-label="Sonraki ay" disabled={busy || (yil === 2100 && ay === 12)}
            onClick={() => changePeriod(period.add(1, 'month'))}><IconChevronRight size={16} /></button>
          <label className="od-hk-mini">Yıl
            <select className="od-select" value={yil} disabled={busy} onChange={(e) => changePeriod(period.year(Number(e.target.value)))}>
              {Array.from({ length: 101 }, (_, index) => 2000 + index).map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label className="od-hk-mini">Ay
            <select className="od-select" value={ay} disabled={busy} onChange={(e) => changePeriod(period.month(Number(e.target.value) - 1))}>
              {Array.from({ length: 12 }, (_, index) => <option key={index} value={index + 1}>{period.month(index).locale('tr').format('MMMM')}</option>)}
            </select>
          </label>
          <button type="button" className="od-btn od-btn-secondary od-btn-icon" onClick={() => void load()} disabled={!ready || busy || loading} aria-label="Yenile"><IconRefresh size={16} /></button>
        </div>
        <div className="od-hk-filters">
          <label className="od-search od-hk-search"><IconSearch size={16} />
            <input aria-label="Hakediş ara" placeholder="Öğretmen, öğrenci, ders veya açıklama ara" value={query}
              onChange={(e) => { setQuery(e.target.value); resetSelection(); }} />
          </label>
          <select className="od-select" aria-label="Öğretmen" value={teacher} onChange={(e) => { setTeacher(e.target.value); resetSelection(); }}>
            <option value="">Tüm öğretmenler</option>{distinctOptions(pagination?.teachers ?? rows.map((row) => [row.ogretmen, row.ogretmen_ad]))}
          </select>
          <select className="od-select" aria-label="Öğrenci" value={student} onChange={(e) => { setStudent(e.target.value); resetSelection(); }}>
            <option value="">Tüm öğrenciler</option>{distinctOptions(pagination?.students ?? rows.map((row) => [row.ogrenci, row.ogrenci_ad || '']))}
          </select>
          <select className="od-select" aria-label="Ders" value={lesson} onChange={(e) => { setLesson(e.target.value); resetSelection(); }}>
            <option value="">Tüm dersler</option>{distinctOptions(pagination?.lessons.map(([id, name]) => [id, useKisaAd && name.kisa_ad ? name.kisa_ad : name.ad]) ?? rows.map((row) => [row.ders, resolveDersLabel(row, useKisaAd)]))}
          </select>
        </div>
        <div className="od-filter-pills" role="group" aria-label="Durum">
          {statusOptions.map(([key, label]) => <button type="button" key={label} aria-pressed={status === key}
            className={`od-filter-pill${status === key ? ' active' : ''}`}
            onClick={() => { setStatus(key); resetSelection(); }}>{label}</button>)}
          {filteredByUser && <button type="button" className="od-btn od-btn-ghost od-btn-sm" onClick={() => {
            setStatus(''); setTeacher(''); setStudent(''); setLesson(''); setQuery(''); resetSelection();
          }}>Filtreleri temizle</button>}
          <button type="button" className="od-btn od-btn-ghost od-btn-sm" aria-pressed={useKisaAd} onClick={() => setUseKisaAd(!useKisaAd)}>Kısa ders adları</button>
        </div>
      </section>

      {caps?.can_approve && selectedRows.length > 0 && (
        <div className="od-bulk-bar">
          <strong>{selectedRows.length} seçili · {money.format(sumMoney(selectedRows))}</strong>
          <button type="button" className="od-btn od-btn-secondary" onClick={() => setSelected([])}>Seçimi kaldır</button>
          <button type="button" className="od-btn od-btn-success" disabled={controlsLocked}
            onClick={() => open({ type: 'approve', rows: selectedRows })}>Seçilenleri onayla</button>
        </div>
      )}

      {loadError ? <Alert type="error" showIcon message={loadError} action={<Button onClick={() => void load()}>Tekrar dene</Button>} /> : (
        <section className="od-card" aria-busy={loading} aria-label="Hakediş kayıtları">
          <div className="od-card-header">
            <h3>{period.locale('tr').format('MMMM')} kayıtları</h3>
            {currentData && <span aria-live="polite">{filteredCount} / {periodCount} kayıt · {money.format(pagination?.filtered_total ?? sumMoney(filtered.filter((row) => row.durum !== 'IPTAL')))}</span>}
          </div>
          {loading || (!currentData && ready) ? <SkeletonRows rows={5} /> : !ready || !filtered.length ? (
            <EmptyState icon={<IconWallet size={24} />} title={ready ? 'Kayıt bulunamadı' : 'Kurum ve şube seçin'}
              description={ready && periodCount ? 'Bu filtrelere uyan hakediş yok.' : 'Hakedişler seçili kurum, şube ve dönem için gösterilir.'} />
          ) : (
            <>
              <div className="od-hk-table">
                <table className="od-table">
                  <thead><tr>
                    {caps?.can_approve && <th scope="col"><input type="checkbox" aria-label="Bu sayfadaki taslakları seç" checked={checked}
                      ref={(element) => { if (element) element.indeterminate = partlyChecked; }}
                      disabled={!selectable.length || controlsLocked} onChange={() => {
                        const ids = selectable.map((row) => row.id);
                        setSelected((previous) => checked ? previous.filter((id) => !ids.includes(id)) : [...new Set([...previous, ...ids])]);
                      }} /></th>}
                    <th scope="col">Ders ve öğretmen</th><th scope="col" className="od-hk-desktop">Öğrenci</th>
                    <th scope="col" className="od-hk-desktop">Birim ücret</th><th scope="col">Tutar</th><th scope="col">Durum ve işlemler</th>
                  </tr></thead>
                  <tbody>{visibleRows.map((row) => {
                    const unit = unitNames[row.hesap_detayi?.ucret_tipi || ''];
                    return <tr key={row.id}>
                      {caps?.can_approve && <td className="od-hk-check">{row.durum === 'TASLAK' && <input type="checkbox"
                        aria-label={`${rowTitle(row)} hakedişini seç`} disabled={controlsLocked} checked={selected.includes(row.id)}
                        onChange={() => setSelected((previous) => previous.includes(row.id) ? previous.filter((id) => id !== row.id) : [...previous, row.id])} />}</td>}
                      <td><button type="button" className="od-hk-detail-link" onClick={() => open({ type: 'details', row })}>{row.ogretmen_ad}</button>
                        <span className="od-hk-row-meta">{resolveDersLabel(row, useKisaAd)} · {dayjs(row.tarih).format('DD.MM')} {row.start_time} · {row.sure_dk} dk</span>
                      </td>
                      <td className="od-hk-desktop">{row.ogrenci_ad || '—'}</td>
                      <td className="od-hk-desktop">{money.format(row.birim_ucret)}{unit ? ` / ${unit}` : ''}</td>
                      <td className="od-price">{money.format(row.tutar)}</td>
                      <td><div className="od-hk-row-tools">
                        <Badge tone={hakedisDurumTone(row.durum)}>{row.durum_display}</Badge>
                        {caps?.can_approve && row.durum === 'TASLAK' && (
                          <button type="button" className="od-btn od-btn-success od-btn-sm" disabled={controlsLocked}
                            onClick={() => open({ type: 'approve', rows: [row] })}>Onayla</button>
                        )}
                        <button type="button" className="od-btn od-btn-secondary od-btn-sm" onClick={() => open({ type: 'details', row })}>Ayrıntı</button>
                      </div></td>
                    </tr>;
                  })}</tbody>
                </table>
              </div>
              <div className="od-hk-pagination">
                <button type="button" className="od-btn od-btn-secondary" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Önceki</button>
                <span>{currentPage} / {pageCount}</span>
                <button type="button" className="od-btn od-btn-secondary" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>Sonraki</button>
              </div>
            </>
          )}
        </section>
      )}

      <Modal open={Boolean(dialog)} title={dialogTitle} onCancel={() => { if (!busy) setDialog(null); }} width={640}
        okText={dialog?.type === 'transfer' ? 'Bordroya aktar' : dialog?.type === 'approve' ? 'Onayla' : 'Uygula'}
        cancelText="Vazgeç" confirmLoading={busy} footer={viewOnly ? <Button autoFocus onClick={() => setDialog(null)}>Kapat</Button> : undefined} onOk={() => void execute()}
        okButtonProps={{ danger: dialog?.type === 'cancel', disabled: !currentData || (reasonRequired && !reason.trim())
          || (dialog?.type === 'transfer' && (Boolean(dialog.preview.engeller.length) || !dialog.preview.satirlar.length)) }}>
        {dialogError && <Alert type="error" showIcon message={dialogError} />}
        {detailsRow && <p><strong>{rowTitle(detailsRow)}</strong></p>}
        {dialog?.type === 'details' && detailsRow && <>
          <dl className="od-hk-details">
            <dt>Öğrenci</dt><dd>{detailsRow.ogrenci_ad || '—'}</dd>
            <dt>Hesap</dt><dd>{money.format(detailsRow.birim_ucret)}{unitNames[detailsRow.hesap_detayi?.ucret_tipi || ''] && ` / ${unitNames[detailsRow.hesap_detayi?.ucret_tipi || '']}`} · {detailsRow.hesap_detayi?.ucretli_dakika ?? detailsRow.sure_dk} ücretli dakika → {money.format(detailsRow.tutar)}</dd>
            <dt>Ücret kuralı</dt><dd>{ruleNames[detailsRow.hesap_detayi?.mesai_modu || ''] || 'Kural bilgisi yok'}</dd>
            <dt>Açıklama</dt><dd>{detailsRow.aciklama}</dd>
            {detailsRow.hesap_detayi?.sozlesme_id && <><dt>Sözleşme</dt><dd>#{detailsRow.hesap_detayi.sozlesme_id}</dd></>}
            {detailsRow.aylik_hakedis && <><dt>Bordro</dt><dd><Link href={`/admin/personel/sozlesmeler/puantaj?yil=${yil}&ay=${ay}&bordro=${detailsRow.aylik_hakedis}`}>Bordro #{detailsRow.aylik_hakedis}</Link></dd></>}
          </dl>
          {Boolean(detailsRow.islem_gecmisi?.length) && <ul className="od-hk-dialog-list">{detailsRow.islem_gecmisi?.map((event, index) => <li key={index}>
            {event.islem} · {dayjs(event.zaman).format('DD.MM.YYYY HH:mm')}{event.kullanici_id && ` · Kullanıcı #${event.kullanici_id}`}{event.gerekce && ` · ${event.gerekce}`}
          </li>)}</ul>}
          <div className="od-hk-row-tools">
            {caps?.can_manage && ['INCELEME', 'UCRETSIZ'].includes(detailsRow.durum) && <Button onClick={() => open({ type: 'recalculate', row: detailsRow })}>Yeniden hesapla</Button>}
            {caps?.can_approve && detailsRow.manuel_iptal && <Button onClick={() => open({ type: 'restore', row: detailsRow })}>İptali geri al</Button>}
            {caps?.can_approve && detailsRow.durum === 'ONAYLANDI' && <Button onClick={() => open({ type: 'undo', row: detailsRow })}>Onayı geri al</Button>}
            {caps?.can_approve && ['TASLAK', 'ONAYLANDI'].includes(detailsRow.durum) && <Button danger onClick={() => open({ type: 'cancel', row: detailsRow })}>Hakedişi iptal et</Button>}
          </div>
        </>}
        {dialog?.type === 'rules' && <>
          <ul className="od-hk-dialog-list">{dialog.rows.map((rule) => <li key={`${rule.oturum}:${rule.sozlesme}`}>
            <b>{rule.oturum} · {rule.sozlesme}</b><br />{rule.mesai} · {rule.kaynak} · Çevrimiçi {rule.online ? 'ücretli' : 'ücretsiz'}
          </li>)}</ul>
          <p>Saat başı tarifede yalnızca mesai dışında kalan dakika ücretlenir. Ders başı tarifede mesai dışına taşan ders için bir ders ücreti uygulanır.</p>
          <Button onClick={() => open({ type: 'seed' })}>Eksik kurum varsayılanlarını oluştur</Button>
        </>}
        {dialog?.type === 'seed' && <p>Yalnızca etkin kurum veya genel kural bulunmayan türler için varsayılan oluşturulur.</p>}
        {reasonRequired && <label>İşlem gerekçesi<Input.TextArea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
        {dialog?.type === 'recalculate' && <p>Ders, bu tarihe uygun mevcut sözleşme ve ücret kurallarıyla hesaplanır. Geçmiş bir ders için tarifeyi doğrulayın.</p>}
        {dialog?.type === 'approve' && <>
          <p><strong>{dialog.rows.length} kayıt · {money.format(sumMoney(dialog.rows))}</strong></p>
          <ul className="od-hk-dialog-list">{dialog.rows.map((row) => <li key={row.id}>{rowTitle(row)} · {money.format(row.tutar)}</li>)}</ul>
        </>}
        {dialog?.type === 'result' && <ul className="od-hk-dialog-list">{dialog.failures.map(({ row, error }) => <li key={row.id}><b>{rowTitle(row)}</b><br />{error}</li>)}</ul>}
        {dialog?.type === 'transfer' && <>
          <p>{period.locale('tr').format('MMMM YYYY')} · {dialog.teacher ? 'Seçili öğretmen' : 'Tüm öğretmenler'} · {money.format(dialog.preview.satirlar.reduce((total, row) => total + Number(row.tutar), 0))}</p>
          <ul className="od-hk-dialog-list">{dialog.preview.satirlar.map((row) => <li key={row.sozlesme_id}>
            <strong>{row.ogretmen}</strong> · {row.adet} kayıt · {money.format(Number(row.tutar))} · {row.bordro_id ? `Bordro #${row.bordro_id}` : 'Yeni bordro'}
          </li>)}</ul>
          {dialog.preview.engeller.map((row, index) => <Alert key={index} type="error" showIcon message={`${row.ogretmen} · ${row.neden}`} />)}
          {!dialog.preview.satirlar.length && !dialog.preview.engeller.length && <p>Aktarılabilir kayıt bulunamadı.</p>}
        </>}
      </Modal>
    </div>
  );
}
