'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, Check, Download, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import {
  createEtutExemption,
  createEtutSchedule,
  deleteEtutExemption,
  deleteEtutSchedule,
  downloadEtutExportFile,
  etutExportUrl,
  fetchEtutExemptions,
  fetchEtutOverview,
  fetchEtutSchedules,
  fetchEtutStudentResources,
  patchEtutSchedule,
  todayIstanbulIso,
  type EtutExemption,
  type EtutSchedule,
  type EtutScheduleSlot,
  type EtutStudentResourceRow,
  type RepeatMode,
} from '@/lib/etut-merkezi-api';
import { EtutShell } from './EtutShell';
import { EtutConfirmModal, EtutOverlay, EtutToast } from './EtutModalStack';
import { EtutTimetableEditor } from './EtutTimetableEditor';
import AppDatePicker from '@/components/ui/AppDatePicker';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';

const DAYS_TR = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const PERIOD_ORDER = [
  { kod: 'MORNING', label: 'Sabah' },
  { kod: 'AFTERNOON', label: 'Öğle' },
  { kod: 'EVENING', label: 'Akşam' },
] as const;

const DEFAULT_SLOTS: EtutScheduleSlot[] = [
  { kod: 'MORNING', ad: 'Sabah', baslangic: '09:00', bitis: '13:00' },
  { kod: 'AFTERNOON', ad: 'Öğle', baslangic: '14:00', bitis: '17:00' },
  { kod: 'EVENING', ad: 'Akşam', baslangic: '18:00', bitis: '20:50' },
];

export function ProgramIzinView() {
  const [isAdmin, setIsAdmin] = useState(false);
  const [schedules, setSchedules] = useState<EtutSchedule[]>([]);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>('');
  const schedule = useMemo(
    () => schedules.find((s) => s.id === selectedScheduleId) || schedules.find((s) => s.aktif_mi) || schedules[0] || null,
    [schedules, selectedScheduleId],
  );
  const [newSchedOpen, setNewSchedOpen] = useState(false);
  const [newSchedName, setNewSchedName] = useState('');
  const [newSchedCopyCurrent, setNewSchedCopyCurrent] = useState(true);
  const [newSchedActivate, setNewSchedActivate] = useState(false);
  const [confirmDeleteSched, setConfirmDeleteSched] = useState<EtutSchedule | null>(null);
  const [exportingSched, setExportingSched] = useState(false);
  const [exemptions, setExemptions] = useState<EtutExemption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stuSearch, setStuSearch] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // İzin Drawer
  const [exOpen, setExOpen] = useState(false);
  const [studentQ, setStudentQ] = useState('');
  const [students, setStudents] = useState<EtutStudentResourceRow[]>([]);
  const [exForm, setExForm] = useState<{
    ogrenci_id: number | null;
    tekrar_modu: RepeatMode;
    gunler: number[];
    periyotlar: string[];
    baslangic_tarihi: string;
    bitis_tarihi: string;
    suresiz: boolean;
    sebep: string;
    notlar: string;
  }>({
    ogrenci_id: null,
    tekrar_modu: 'WEEKLY',
    gunler: [0],
    periyotlar: ['MORNING'],
    baslangic_tarihi: todayIstanbulIso(),
    bitis_tarihi: todayIstanbulIso(),
    suresiz: true,
    sebep: 'Haftalık İzin',
    notlar: '',
  });
  const [savingEx, setSavingEx] = useState(false);
  const [confirmDeleteEx, setConfirmDeleteEx] = useState<EtutExemption | null>(null);

  // Satır içi Ders Programı Düzenleme (eski kütüphane ders-programi mantığı)
  const [savingSched, setSavingSched] = useState(false);
  const [tableEditMode, setTableEditMode] = useState(false);
  const [tableDraftPlan, setTableDraftPlan] = useState<Record<string, EtutScheduleSlot[]>>({});
  const [tableDraftName, setTableDraftName] = useState('');
  const [savingTable, setSavingTable] = useState(false);

  const exemptionCountByDay = useMemo(() => {
    const out: Record<number, number> = {};
    for (let i = 0; i < 7; i++) {
      out[i] = new Set(
        exemptions.filter((e) => e.gunler.length === 0 || e.gunler.includes(i)).map((e) => e.ogrenci_id),
      ).size;
    }
    return out;
  }, [exemptions]);

  const enterTableEdit = () => {
    const copy: Record<string, EtutScheduleSlot[]> = {};
    for (let i = 0; i < 7; i++) {
      copy[String(i)] = JSON.parse(JSON.stringify(schedule?.haftalik_plan?.[String(i)] || []));
    }
    setTableDraftPlan(copy);
    setTableDraftName(schedule?.ad || 'Varsayılan Program');
    setMobileSheetOpen(false);
    setTableEditMode(true);
  };

  const handleSaveTablePlan = async () => {
    setSavingTable(true);
    const cleanName = tableDraftName.trim() || 'Varsayılan Program';
    const res = schedule
      ? await patchEtutSchedule(schedule.id, { ad: cleanName, haftalik_plan: tableDraftPlan })
      : await createEtutSchedule({ ad: cleanName, haftalik_plan: tableDraftPlan, activate: true });
    setSavingTable(false);
    if (res.success && res.data) {
      setSelectedScheduleId(res.data.id);
      setTableEditMode(false);
      showToast('success', 'Ders programı saatleri kaydedildi.');
      void load();
    } else {
      showToast('error', res.error || 'Program kaydedilemedi.');
    }
  };

  const openScheduleEditor = () => {
    enterTableEdit();
  };

  const handleCreateProgram = async () => {
    const ad = newSchedName.trim();
    if (!ad) {
      showToast('error', 'Lütfen program adı girin.');
      return;
    }
    const basePlan: Record<string, EtutScheduleSlot[]> = {};
    if (newSchedCopyCurrent && schedule?.haftalik_plan) {
      for (let i = 0; i < 7; i++) {
        basePlan[String(i)] = JSON.parse(JSON.stringify(schedule.haftalik_plan[String(i)] || []));
      }
    } else {
      [0, 1, 2, 3, 4, 5].forEach((d) => {
        basePlan[String(d)] = DEFAULT_SLOTS;
      });
    }
    setSavingSched(true);
    const res = await createEtutSchedule({ ad, haftalik_plan: basePlan, activate: newSchedActivate });
    setSavingSched(false);
    if (res.success && res.data) {
      setNewSchedOpen(false);
      setNewSchedName('');
      setSelectedScheduleId(res.data.id);
      showToast('success', `"${res.data.ad}" programı oluşturuldu.`);
      void load();
    } else {
      showToast('error', res.error || 'Program oluşturulamadı.');
    }
  };

  const handleActivateProgram = async (sc: EtutSchedule) => {
    const res = await patchEtutSchedule(sc.id, { aktif_mi: true });
    if (res.success) {
      setSelectedScheduleId(sc.id);
      showToast('success', `"${sc.ad}" aktif program yapıldı.`);
      void load();
    } else {
      showToast('error', res.error || 'Aktif program değiştirilemedi.');
    }
  };

  const handleConfirmDeleteSched = async () => {
    if (!confirmDeleteSched) return;
    const res = await deleteEtutSchedule(confirmDeleteSched.id);
    if (res.success) {
      showToast('success', `"${confirmDeleteSched.ad}" silindi.`);
      setConfirmDeleteSched(null);
      setSelectedScheduleId('');
      void load();
    } else {
      showToast('error', res.error || 'Program silinemedi.');
    }
  };

  const handleExportSchedule = async (fmt: 'csv' | 'xlsx' | 'pdf') => {
    if (!schedule) {
      showToast('error', 'Dışa aktarılacak program bulunamadı.');
      return;
    }
    setExportingSched(true);
    try {
      const url = etutExportUrl('schedule', { schedule_id: schedule.id, format: fmt });
      await downloadEtutExportFile(url, `etut_program.${fmt}`);
      showToast('success', `Program (${fmt.toUpperCase()}) indirildi.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Program indirilemedi.');
    } finally {
      setExportingSched(false);
    }
  };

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
    const [ov, sc, ex] = await Promise.all([
      fetchEtutOverview(),
      fetchEtutSchedules({ include_all: true }),
      fetchEtutExemptions(),
    ]);
    if (ov.success && ov.data) setIsAdmin(ov.data.role.is_admin);
    if (sc.success && sc.data) {
      setSchedules(sc.data);
      setSelectedScheduleId((prev) => {
        if (prev && sc.data!.some((item) => item.id === prev)) return prev;
        return sc.data!.find((item) => item.aktif_mi)?.id || sc.data![0]?.id || '';
      });
    }
    if (ex.success && ex.data) setExemptions(ex.data);
    else setError(ex.error || 'İzinler yüklenemedi.');
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!exOpen) return;
    const t = setTimeout(() => {
      void fetchEtutStudentResources({ search: studentQ, page_size: 12 }).then((r) => {
        if (r.success && r.data) setStudents(r.data.items);
      });
    }, 200);
    return () => clearTimeout(t);
  }, [exOpen, studentQ]);

  const studentGroups = useMemo(() => {
    const map = new Map<number, { ogrenci_id: number; ad_soyad: string; items: EtutExemption[] }>();
    exemptions.forEach((ex) => {
      if (!map.has(ex.ogrenci_id)) {
        map.set(ex.ogrenci_id, { ogrenci_id: ex.ogrenci_id, ad_soyad: ex.ogrenci_adi, items: [] });
      }
      map.get(ex.ogrenci_id)!.items.push(ex);
    });
    const list = Array.from(map.values()).sort((a, b) => a.ad_soyad.localeCompare(b.ad_soyad, 'tr'));
    const q = stuSearch.trim().toLocaleLowerCase('tr');
    if (!q) return list;
    return list.filter((g) => g.ad_soyad.toLocaleLowerCase('tr').includes(q));
  }, [exemptions, stuSearch]);

  const selectedGroup = useMemo(() => {
    if (selectedStudentId) {
      return studentGroups.find((g) => g.ogrenci_id === selectedStudentId) || null;
    }
    return studentGroups[0] || null;
  }, [studentGroups, selectedStudentId]);

  const findCellExemption = (studentId: number, dayIdx: number, periodCode: string) =>
    exemptions.find(
      (ex) =>
        ex.ogrenci_id === studentId &&
        (ex.gunler.length === 0 || ex.gunler.includes(dayIdx)) &&
        (ex.periyotlar.length === 0 || ex.periyotlar.includes(periodCode)),
    ) || null;

  const handleToggleCell = async (studentId: number, dayIdx: number, periodCode: string) => {
    const existing = findCellExemption(studentId, dayIdx, periodCode);
    if (existing) {
      // Eski onaysız tek-tık silme hatası yerine güvenli onay modalı
      setConfirmDeleteEx(existing);
      return;
    }
    const res = await createEtutExemption({
      ogrenci_id: studentId,
      tekrar_modu: 'WEEKLY',
      gunler: [dayIdx],
      periyotlar: [periodCode],
      baslangic_tarihi: todayIstanbulIso(),
      bitis_tarihi: null,
      suresiz: true,
      sebep: 'Haftalık İzin',
      notlar: '',
    });
    if (res.success) {
      showToast('success', `${DAYS_TR[dayIdx]} ${periodCode === 'MORNING' ? 'Sabah' : periodCode === 'AFTERNOON' ? 'Öğle' : 'Akşam'} izni eklendi.`);
      void load();
    } else {
      showToast('error', res.error || 'İzin eklenemedi.');
    }
  };

  const handleSaveExemption = async () => {
    if (!exForm.ogrenci_id) {
      showToast('error', 'Lütfen öğrenci seçin.');
      return;
    }
    const isRange = exForm.tekrar_modu === 'RANGE';
    const effectiveSuresiz = isRange ? false : exForm.suresiz;
    if (!effectiveSuresiz && (!exForm.bitis_tarihi || exForm.bitis_tarihi < exForm.baslangic_tarihi)) {
      showToast('error', 'Bitiş tarihi başlangıç tarihinden önce olamaz.');
      return;
    }
    setSavingEx(true);
    const res = await createEtutExemption({
      ogrenci_id: exForm.ogrenci_id,
      tekrar_modu: exForm.tekrar_modu,
      gunler: isRange ? [] : exForm.gunler,
      periyotlar: exForm.periyotlar,
      baslangic_tarihi: exForm.baslangic_tarihi,
      bitis_tarihi: effectiveSuresiz ? null : exForm.bitis_tarihi,
      suresiz: effectiveSuresiz,
      sebep: exForm.sebep,
      notlar: exForm.notlar,
    });
    setSavingEx(false);
    if (res.success) {
      showToast('success', 'İzin kaydedildi.');
      setSelectedStudentId(exForm.ogrenci_id);
      setExOpen(false);
      void load();
    } else {
      showToast('error', res.error || 'İzin kaydedilemedi.');
    }
  };

  const handleConfirmDeleteEx = async () => {
    if (!confirmDeleteEx) return;
    const res = await deleteEtutExemption(confirmDeleteEx.id);
    if (res.success) {
      showToast('success', 'İzin kaldırıldı.');
      setConfirmDeleteEx(null);
      void load();
    } else {
      showToast('error', res.error || 'İzin kaldırılamadı.');
    }
  };

  const toggleDay = (dayIdx: number) => {
    setExForm((prev) => ({
      ...prev,
      gunler: prev.gunler.includes(dayIdx)
        ? prev.gunler.filter((d) => d !== dayIdx)
        : [...prev.gunler, dayIdx].sort(),
    }));
  };

  const togglePeriod = (pk: string) => {
    setExForm((prev) => ({
      ...prev,
      periyotlar: prev.periyotlar.includes(pk)
        ? prev.periyotlar.filter((p) => p !== pk)
        : [...prev.periyotlar, pk],
    }));
  };

  const totalSessions = useMemo(() => {
    if (!schedule) return 0;
    return Object.values(schedule.haftalik_plan || {}).reduce((acc, list) => acc + (list?.length || 0), 0);
  }, [schedule]);

  return (
    <EtutShell
      activeTab="program"
      title="Zaman & İzin"
      subtitle="Gerçek etüt çalışma saatleri ve bu saatlere bağlı öğrenci izin matrisi"
      isAdmin={isAdmin}
      actions={
        <>
          <button type="button" className="etut-btn" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} /> Yenile
          </button>
          {isAdmin ? (
            <button type="button" className="etut-btn" onClick={openScheduleEditor}>
              Saatleri Düzenle
            </button>
          ) : (
            <span className="etut-badge is-muted" title="Çalışma saatlerini düzenlemek için Yönetici yetkisi gerekir.">
              Saatler: Yönetici
            </span>
          )}
          <button type="button" className="etut-btn is-primary" onClick={() => setExOpen(true)}>
            <CalendarPlus size={15} /> İzin Ekle
          </button>
        </>
      }
    >
      {error && <div className="etut-banner"><span>{error}</span></div>}

      <section className="etut-kpi-grid">
        <div className="etut-kpi"><div><div className="etut-kpi-label">Aktif Gün</div><div className="etut-kpi-val">{schedule ? Object.values(schedule.haftalik_plan || {}).filter((x) => x.length > 0).length : 0}</div></div></div>
        <div className="etut-kpi"><div><div className="etut-kpi-label">Haftalık Periyot</div><div className="etut-kpi-val">{totalSessions}</div></div></div>
        <div className="etut-kpi"><div><div className="etut-kpi-label">İzinli Öğrenci</div><div className="etut-kpi-val">{studentGroups.length}</div></div></div>
        <div className="etut-kpi"><div><div className="etut-kpi-label">Toplam İzin Kaydı</div><div className="etut-kpi-val">{exemptions.length}</div></div></div>
      </section>

      {/* Çoklu Çalışma Programı Seçici + Ders Programı Görünümü & Dışa Aktarma */}
      <section className="etut-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Çalışma Programları</h2>
            {schedules.map((sc) => (
              <button
                key={sc.id}
                type="button"
                className={`etut-btn is-sm ${schedule?.id === sc.id ? 'is-primary' : ''}`}
                onClick={() => setSelectedScheduleId(sc.id)}
              >
                {sc.aktif_mi && <Check size={12} />}
                <span>{sc.ad}</span>
                {sc.aktif_mi && <span style={{ fontSize: 10, opacity: 0.8 }}>(Aktif)</span>}
              </button>
            ))}
            {isAdmin && (
              <button type="button" className="etut-btn is-sm" onClick={() => setNewSchedOpen(true)}>
                <Plus size={13} /> Yeni Program
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {isAdmin && schedule && !schedule.aktif_mi && (
              <>
                <button type="button" className="etut-btn is-sm is-primary" onClick={() => void handleActivateProgram(schedule)}>
                  <Check size={13} /> Aktif Yap
                </button>
                <button type="button" className="etut-btn is-sm is-danger" onClick={() => setConfirmDeleteSched(schedule)} aria-label="Programı sil">
                  <Trash2 size={13} />
                </button>
              </>
            )}
            <button type="button" className="etut-btn is-sm" disabled={exportingSched || !schedule} onClick={() => void handleExportSchedule('csv')}>
              <Download size={13} /> CSV
            </button>
            <button type="button" className="etut-btn is-sm" disabled={exportingSched || !schedule} onClick={() => void handleExportSchedule('xlsx')}>
              <Download size={13} /> Excel
            </button>
            <button type="button" className="etut-btn is-sm is-primary" disabled={exportingSched || !schedule} onClick={() => void handleExportSchedule('pdf')}>
              <Download size={13} /> PDF
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ fontSize: 12, color: 'var(--etut-muted)' }}>
            {tableEditMode ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong>Program Adı:</strong>
                <input
                  className="etut-input"
                  style={{ minHeight: 32, padding: '4px 10px', width: 240 }}
                  value={tableDraftName}
                  onChange={(e) => setTableDraftName(e.target.value)}
                />
              </span>
            ) : (
              <>
                Seçili program: <strong>{schedule?.ad || 'Tanımsız'}</strong>
                {schedule?.aktif_mi ? ' · Şu an aktif program' : ' · Taslak / pasif program'}
              </>
            )}
          </div>

          {isAdmin && tableEditMode && (
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="etut-btn is-sm" onClick={() => setTableEditMode(false)}>
                Vazgeç
              </button>
              <button type="button" className="etut-btn is-sm is-primary" disabled={savingTable} onClick={() => void handleSaveTablePlan()}>
                {savingTable ? 'Kaydediliyor…' : 'Programı Kaydet'}
              </button>
            </div>
          )}
        </div>

        <EtutTimetableEditor
          plan={tableEditMode ? tableDraftPlan : (schedule?.haftalik_plan || {})}
          editMode={tableEditMode}
          exemptionCountByDay={exemptionCountByDay}
          onChange={setTableDraftPlan}
          onNotify={showToast}
        />
      </section>

      {/* Çalışma Saatlerine Göre Öğrenci İzin Matrisi */}
      <section aria-labelledby="etut-izin-matrisi-heading" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <h2 id="etut-izin-matrisi-heading" style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
            İzin Matrisi
          </h2>
          <span style={{ fontSize: 12, color: 'var(--etut-muted)' }}>
            {studentGroups.length} öğrenci · {exemptions.length} aktif kayıt
          </span>
        </div>
        <div className="etut-exemption-split">
        <div className="etut-card etut-exemption-list">
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 12, color: 'var(--etut-muted)' }} />
            <input
              className="etut-input"
              style={{ paddingLeft: 32 }}
              placeholder="İzinli öğrenci ara…"
              value={stuSearch}
              onChange={(e) => setStuSearch(e.target.value)}
            />
          </div>
          {studentGroups.length === 0 ? (
            <div className="etut-empty" style={{ padding: 20 }}>İzinli öğrenci bulunamadı.</div>
          ) : (
            studentGroups.map((g) => (
              <button
                key={g.ogrenci_id}
                type="button"
                className={`etut-btn ${selectedGroup?.ogrenci_id === g.ogrenci_id ? 'is-primary' : ''}`}
                style={{ justifyContent: 'space-between', width: '100%' }}
                onClick={() => {
                  setSelectedStudentId(g.ogrenci_id);
                  setMobileSheetOpen(true);
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.ad_soyad}</span>
                <span className="etut-badge is-muted" style={{ fontSize: 11 }}>{g.items.length}</span>
              </button>
            ))
          )}
        </div>

        {mobileSheetOpen && selectedGroup && (
          <div
            className="etut-sheet-backdrop"
            aria-hidden="true"
            onClick={() => setMobileSheetOpen(false)}
          />
        )}
        <div
          className={`etut-card etut-exemption-detail ${mobileSheetOpen && selectedGroup ? 'is-sheet-open' : ''}`}
        >
          <div className="etut-sheet-grab" aria-hidden="true" />
          {selectedGroup ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{selectedGroup.ad_soyad}</h3>
                  <div style={{ fontSize: 12, color: 'var(--etut-muted)' }}>
                    Hücreye tıklayarak çalışma saatine göre haftalık izin aç/kapat (kaldırmada onay sorulur).
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="etut-badge">{selectedGroup.items.length} aktif kayıt</span>
                  <button
                    type="button"
                    className="etut-btn is-sm etut-sheet-close"
                    onClick={() => setMobileSheetOpen(false)}
                    aria-label="Kapat"
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>

              <div className="etut-table-wrap">
                <table className="etut-table">
                  <thead>
                    <tr>
                      <th>Periyot</th>
                      {DAYS_TR.map((d) => <th key={d} style={{ textAlign: 'center' }}>{d}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {PERIOD_ORDER.map((per) => (
                      <tr key={per.kod}>
                        <td><strong>{per.label}</strong></td>
                        {DAYS_TR.map((d, di) => {
                          const hit = findCellExemption(selectedGroup.ogrenci_id, di, per.kod);
                          return (
                            <td key={`${per.kod}-${di}`} style={{ textAlign: 'center', padding: 3 }}>
                              <button
                                type="button"
                                className={`etut-btn is-sm ${hit ? 'is-primary' : ''}`}
                                style={{ width: '100%', minWidth: 32, padding: '0 4px', fontSize: 11 }}
                                onClick={() => void handleToggleCell(selectedGroup.ogrenci_id, di, per.kod)}
                              >
                                {hit ? 'İzinli' : '—'}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Detaylı liste — aynı gün×periyot tekrarları gruplanmış */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {Array.from(
                  selectedGroup.items.reduce((acc, ex) => {
                    const key = `${ex.gunler.map((g) => DAYS_TR[g]).join(',') || 'Tüm günler'} · ${ex.periyotlar.map((p) => (p === 'MORNING' ? 'Sabah' : p === 'AFTERNOON' ? 'Öğle' : 'Akşam')).join(',') || 'Tam Gün'}`;
                    if (!acc.has(key)) acc.set(key, { ex, count: 0 });
                    acc.get(key)!.count += 1;
                    return acc;
                  }, new Map<string, { ex: EtutExemption; count: number }>()).entries(),
                ).map(([label, { ex, count }]) => (
                  <span key={label} className="etut-badge is-warn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 10px', whiteSpace: 'nowrap' }}>
                    {label}{count > 1 ? ` ×${count}` : ''}
                    <button
                      type="button"
                      style={{ border: 0, background: 'transparent', cursor: 'pointer', color: 'inherit', padding: 0, minWidth: 32, minHeight: 32, margin: '-4px -6px -4px 0', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                      onClick={() => setConfirmDeleteEx(ex)}
                      aria-label="İzni kaldır"
                    >
                      <Trash2 size={12} />
                    </button>
                  </span>
                ))}
              </div>
            </>
          ) : (
            <div className="etut-empty">Sol taraftan bir öğrenci seçin veya yeni izin ekleyin.</div>
          )}
        </div>
        </div>
      </section>

      <EtutOverlay
        open={exOpen}
        variant="drawer"
        title="Öğrenci İzin Ekle"
        onClose={() => setExOpen(false)}
        footer={
          <>
            <button type="button" className="etut-btn" onClick={() => setExOpen(false)}>Vazgeç</button>
            <button type="button" className="etut-btn is-primary" disabled={savingEx} onClick={() => void handleSaveExemption()}>
              {savingEx ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </>
        }
      >
        <div className="etut-field">
          <label htmlFor="ex-stu-q">Öğrenci</label>
          <input id="ex-stu-q" className="etut-input" placeholder="Ad, soyad veya TC…" value={studentQ} onChange={(e) => setStudentQ(e.target.value)} />
          <AuraSelect
            size="sm"
            value={exForm.ogrenci_id ? String(exForm.ogrenci_id) : ''}
            placeholder="Öğrenci seçin"
            ariaLabel="Öğrenci seçin"
            options={[
              { value: '', label: 'Öğrenci seçin' },
              ...students.map((s) => ({ value: String(s.ogrenci_id), label: s.ad_soyad })),
            ]}
            onChange={(val) => setExForm({ ...exForm, ogrenci_id: Number(val) || null })}
          />
        </div>
        <div className="etut-toolbar">
          <button
            type="button"
            className={`etut-btn is-sm ${exForm.tekrar_modu === 'WEEKLY' ? 'is-primary' : ''}`}
            onClick={() => setExForm((prev) => ({ ...prev, tekrar_modu: 'WEEKLY', suresiz: true }))}
          >
            Haftalık Tekrar
          </button>
          <button
            type="button"
            className={`etut-btn is-sm ${exForm.tekrar_modu === 'RANGE' ? 'is-primary' : ''}`}
            onClick={() => setExForm((prev) => ({
              ...prev,
              tekrar_modu: 'RANGE',
              suresiz: false,
              bitis_tarihi: !prev.bitis_tarihi || prev.bitis_tarihi < prev.baslangic_tarihi ? prev.baslangic_tarihi : prev.bitis_tarihi,
            }))}
          >
            Tarih Aralığı
          </button>
        </div>
        {exForm.tekrar_modu === 'WEEKLY' && (
          <div className="etut-field">
            <label>Günler (boş = Tüm günler)</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {DAYS_TR.map((d, i) => (
                <button key={d} type="button" className={`etut-btn is-sm ${exForm.gunler.includes(i) ? 'is-primary' : ''}`} onClick={() => toggleDay(i)}>
                  {d}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="etut-field">
          <label>Periyotlar (boş = Tam Gün)</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {PERIOD_ORDER.map((p) => (
              <button key={p.kod} type="button" className={`etut-btn is-sm ${exForm.periyotlar.includes(p.kod) ? 'is-primary' : ''}`} onClick={() => togglePeriod(p.kod)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div className="etut-row-2">
          <div className="etut-field">
            <label htmlFor="ex-start">{exForm.tekrar_modu === 'RANGE' ? 'Başlangıç Tarihi' : 'Geçerlilik Başlangıcı'}</label>
            <AppDatePicker
              id="ex-start"
              value={exForm.baslangic_tarihi}
              allowClear={false}
              onChange={(val) => {
                if (!val) return;
                setExForm((prev) => ({
                  ...prev,
                  baslangic_tarihi: val,
                  bitis_tarihi: prev.tekrar_modu === 'RANGE' && (!prev.bitis_tarihi || prev.bitis_tarihi < val) ? val : prev.bitis_tarihi,
                }));
              }}
            />
          </div>
          {(exForm.tekrar_modu === 'RANGE' || !exForm.suresiz) && (
            <div className="etut-field">
              <label htmlFor="ex-end">Bitiş Tarihi</label>
              <AppDatePicker id="ex-end" value={exForm.bitis_tarihi} allowClear={false} onChange={(val) => setExForm({ ...exForm, bitis_tarihi: val || exForm.baslangic_tarihi })} />
            </div>
          )}
        </div>
        {exForm.tekrar_modu === 'WEEKLY' && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={exForm.suresiz} onChange={(e) => setExForm({ ...exForm, suresiz: e.target.checked })} />
            Süresiz devam et (bitiş tarihi belirtme)
          </label>
        )}
        <div className="etut-field">
          <label htmlFor="ex-sebep">Sebep</label>
          <AuraSelect
            id="ex-sebep"
            size="sm"
            value={exForm.sebep}
            options={[
              { value: 'Haftalık İzin', label: 'Haftalık İzin' },
              { value: 'Sağlık / Rapor', label: 'Sağlık / Rapor' },
              { value: 'Aile İzni', label: 'Aile İzni' },
              { value: 'Özel Ders / Kurs', label: 'Özel Ders / Kurs' },
              { value: 'Sınav / Etkinlik', label: 'Sınav / Etkinlik' },
              { value: 'Diğer', label: 'Diğer' },
            ]}
            onChange={(val) => setExForm({ ...exForm, sebep: val })}
          />
        </div>
        <div className="etut-field">
          <label htmlFor="ex-not">Not</label>
          <textarea id="ex-not" className="etut-textarea" value={exForm.notlar} onChange={(e) => setExForm({ ...exForm, notlar: e.target.value })} />
        </div>
      </EtutOverlay>

      <EtutConfirmModal
        open={Boolean(confirmDeleteEx)}
        title="İzni Kaldır"
        message={`"${confirmDeleteEx?.ogrenci_adi || ''}" öğrencisine ait bu izni kaldırmak istediğinize emin misiniz?`}
        confirmLabel="İzni Kaldır"
        danger
        onCancel={() => setConfirmDeleteEx(null)}
        onConfirm={() => void handleConfirmDeleteEx()}
      />

      <EtutOverlay
        open={newSchedOpen}
        title="Yeni Çalışma Programı Oluştur"
        onClose={() => setNewSchedOpen(false)}
        footer={
          <>
            <button type="button" className="etut-btn" onClick={() => setNewSchedOpen(false)}>Vazgeç</button>
            <button type="button" className="etut-btn is-primary" disabled={savingSched} onClick={() => void handleCreateProgram()}>
              {savingSched ? 'Oluşturuluyor…' : 'Programı Oluştur'}
            </button>
          </>
        }
      >
        <div className="etut-field">
          <label htmlFor="new-sched-name">Program Adı</label>
          <input
            id="new-sched-name"
            className="etut-input"
            value={newSchedName}
            onChange={(e) => setNewSchedName(e.target.value)}
            placeholder="Örn. Sınav Haftası / Yaz Kampı / Hafta Sonu"
          />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input type="checkbox" checked={newSchedCopyCurrent} onChange={(e) => setNewSchedCopyCurrent(e.target.checked)} />
          Mevcut programın saatlerini kopyala
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input type="checkbox" checked={newSchedActivate} onChange={(e) => setNewSchedActivate(e.target.checked)} />
          Oluşturduktan sonra hemen aktif program yap
        </label>
      </EtutOverlay>

      <EtutConfirmModal
        open={Boolean(confirmDeleteSched)}
        title="Programı Sil"
        message={`"${confirmDeleteSched?.ad || ''}" programını kalıcı olarak silmek istiyor musunuz?`}
        confirmLabel="Programı Sil"
        danger
        onCancel={() => setConfirmDeleteSched(null)}
        onConfirm={() => void handleConfirmDeleteSched()}
      />

      <EtutToast toast={toast} />
    </EtutShell>
  );
}
