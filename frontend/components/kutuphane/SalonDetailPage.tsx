'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  fetchLibrary, peekLibrary, rememberLibrary, updateLibrary, changeLibraryStatus, deleteLibrary,
  fetchSeats, bulkCreateSeats, changeSeatStatus,
  fetchSeatAssignments, endSeatAssignment,
  fetchAuditLogs,
  type Library, type Seat,
  type SeatAssignment, type AuditLog,
  type LibraryStatus, type SeatStatus,
  getSeatStudentName,
  downloadSeatListExport,
} from '@/lib/kutuphane-api';
import { useKutuphanePath } from '@/components/kutuphane/KutuphanePathProvider';
import YoklamaTab from '@/components/kutuphane/yoklama/YoklamaTab';
import { useKurum } from '@/lib/contexts/KurumContext';
import KutuphaneConfirmModal from '@/components/kutuphane/KutuphaneConfirmModal';
import { buildSeatStudentListPrintHtml, openKutuphanePrintWindow } from '@/lib/kutuphane-list-print';
import { downloadBlob } from '@/lib/download-file';
import '@/app/admin/kutuphane/salonlar/[id]/salon-detail-polish.css';
import PortalSelect from '@/components/ui/PortalSelect';

/* ════════════════════════════════════════════════════════════
   TABS  (Oturumlar kaldırıldı — ders programı kullanılıyor)
   ════════════════════════════════════════════════════════════ */
const TABS = [
  { key: 'genel',    label: 'Genel bilgiler' },
  { key: 'masalar',  label: 'Masalar' },
  { key: 'yoklama',  label: 'Yoklama' },
  { key: 'atamalar', label: 'Atamalar' },
  { key: 'loglar',   label: 'İşlem geçmişi' },
];

/* ════════════════════════════════════════════════════════════
   SABITLER
   ════════════════════════════════════════════════════════════ */
const STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Aktif', INACTIVE: 'Pasif', MAINTENANCE: 'Bakımda',
};
const STATUS_COLORS: Record<string, { bg: string; color: string; border: string }> = {
  ACTIVE:      { bg: '#ecfdf5', color: '#059669', border: '#a7f3d0' },
  INACTIVE:    { bg: '#f9fafb', color: '#6b7280', border: '#e5e7eb' },
  MAINTENANCE: { bg: '#fffbeb', color: '#d97706', border: '#fde68a' },
};

const SEAT_STATUS_LABELS: Record<string, string> = {
  AVAILABLE: 'Müsait', OCCUPIED: 'Dolu', RESERVED: 'Rezerve', OUT_OF_SERVICE: 'Hizmet Dışı',
};
const SEAT_STATUS_COLORS: Record<string, { bg: string; color: string; border: string }> = {
  AVAILABLE:      { bg: '#ecfdf5', color: '#059669', border: '#a7f3d0' },
  OCCUPIED:       { bg: '#fef2f2', color: '#dc2626', border: '#fecaca' },
  RESERVED:       { bg: '#fffbeb', color: '#d97706', border: '#fde68a' },
  OUT_OF_SERVICE: { bg: '#f9fafb', color: '#6b7280', border: '#e5e7eb' },
};

const ASSIGNMENT_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Aktif', ENDED: 'Sona Erdi', CANCELLED: 'İptal',
};

const LOG_ACTION_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  CREATE:        { label: 'Oluşturma',         color: '#067647', bg: '#ecfdf3' },
  UPDATE:        { label: 'Güncelleme',        color: '#5446dc', bg: '#eef2ff' },
  DELETE:        { label: 'Silme',             color: '#b42318', bg: '#fdf4f3' },
  STATUS_CHANGE: { label: 'Durum değişikliği', color: '#b54708', bg: '#fffaeb' },
};

/* ════════════════════════════════════════════════════════════
   YARDIMCI BİLEŞENLER
   ════════════════════════════════════════════════════════════ */
function Badge({ label, color, bg, border, className }: { label: string; color: string; bg: string; border?: string; className?: string }) {
  return (
    <span className={`sd-badge${className ? ` ${className}` : ''}`} style={{ backgroundColor: bg, color, borderColor: border || 'transparent' }}>
      {label}
    </span>
  );
}

function Card({ children, style, hover, onClick, className }: {
  children: React.ReactNode; style?: React.CSSProperties; hover?: boolean; onClick?: () => void; className?: string;
}) {
  return (
    <div
      className={`sd-card${hover ? ' is-hoverable' : ''}${className ? ` ${className}` : ''}`}
      style={{ cursor: onClick ? 'pointer' : undefined, ...style }}
      onClick={onClick}
    >
      {children}
    </div>
  );
}

function EmptyState({ title, description }: { title: string; description?: string }) {
  return (
    <div className="sd-empty">
      <strong>{title}</strong>
      {description && <span>{description}</span>}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════
   TABLO STİLLERİ
   ════════════════════════════════════════════════════════════ */
const thStyle: React.CSSProperties = {
  padding: '10px 14px', textAlign: 'left', fontSize: '12px', fontWeight: 650,
  color: '#5c6778', backgroundColor: '#f7f8fa', borderBottom: '1px solid #e6e9ee',
};
const tdStyle: React.CSSProperties = {
  padding: '11px 14px', fontSize: '13px', color: '#344054',
  borderBottom: '1px solid #f0f2f5',
};

/* ════════════════════════════════════════════════════════════
   ANA BİLEŞEN
   ════════════════════════════════════════════════════════════ */
export default function SalonDetayPage() {
  const { href, isCoachMode } = useKutuphanePath();
  const { activeKurum } = useKurum();
  const params = useParams();
  const router = useRouter();
  const libraryId = params.id as string;
  const searchParams = useSearchParams();
  const attendanceTab = searchParams.get('tab') === 'yoklama';
  const requestedDate = searchParams.get('date');
  const parsedDate = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
    ? new Date(`${requestedDate}T00:00:00Z`) : undefined;
  const attendanceDate = parsedDate && Number.isFinite(parsedDate.getTime())
    && parsedDate.toISOString().slice(0, 10) === requestedDate ? requestedDate : undefined;

  const [library, setLibrary] = useState<Library | null>(() => peekLibrary(libraryId) || null);
  const [activeTab, setActiveTab] = useState(attendanceTab ? 'yoklama' : 'genel');
  const [loading, setLoading] = useState(() => !peekLibrary(libraryId));
  const [error, setError] = useState<string | null>(null);

  const [seats, setSeats] = useState<Seat[]>([]);
  const [seatAssignments, setSeatAssignments] = useState<SeatAssignment[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [showBulkSeatForm, setShowBulkSeatForm] = useState(false);
  const [endSeatConfirmId, setEndSeatConfirmId] = useState<string | null>(null);
  const [endingSeat, setEndingSeat] = useState(false);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 4000);
  };

  /* ─── Kütüphane Yükle ─── */
  const loadLibrary = useCallback(async () => {
    try {
      const res = await fetchLibrary(libraryId);
      if (res.success && res.data) {
        const data = res.data as Library;
        setLibrary(data);
        rememberLibrary(data);
        setError(null);
      } else if (!peekLibrary(libraryId)) {
        setError('Salon bulunamadı');
      }
    } catch {
      if (!peekLibrary(libraryId)) setError('Yükleme hatası');
    } finally {
      setLoading(false);
    }
  }, [libraryId]);

  useEffect(() => {
    const cached = peekLibrary(libraryId);
    if (cached) {
      setLibrary(cached);
      setLoading(false);
      setError(null);
    } else {
      setLibrary(null);
      setLoading(true);
    }
    loadLibrary();
  }, [libraryId, loadLibrary]);

  useEffect(() => {
    setActiveTab(attendanceTab ? 'yoklama' : 'genel');
  }, [libraryId, attendanceTab, attendanceDate]);

  /* ─── Tab Verisi Yükle (içeriği silmeden — kaybolup-gelme yok) ─── */
  const loadTabData = useCallback(async (tab: string) => {
    try {
      switch (tab) {
        case 'masalar': {
          const r = await fetchSeats(libraryId);
          if (r.success && r.data) setSeats(r.data as Seat[]);
          break;
        }
        case 'yoklama': {
          // Yoklama tabı kendi verilerini yükler
          break;
        }
        case 'atamalar': {
          const r = await fetchSeatAssignments(libraryId);
          if (r.success && r.data) setSeatAssignments(r.data as SeatAssignment[]);
          break;
        }
        case 'loglar': {
          const r = await fetchAuditLogs(libraryId);
          if (r.success && r.data) setAuditLogs(r.data as AuditLog[]);
          break;
        }
      }
    } catch { /* ignore */ }
  }, [libraryId]);

  useEffect(() => { if (activeTab !== 'genel') loadTabData(activeTab); }, [activeTab, loadTabData]);

  /* ─── Durum Değiştir ─── */
  const handleStatusChange = async (newStatus: LibraryStatus) => {
    try {
      const res = await changeLibraryStatus(libraryId, newStatus);
      if (res.success) { loadLibrary(); showToast('success', 'Durum güncellendi'); }
    } catch { showToast('error', 'Hata oluştu'); }
  };

  /* ─── Sil ─── */
  const handleDelete = async () => {
    if (!confirm('Bu salonu silmek istediğinize emin misiniz?')) return;
    try {
      const res = await deleteLibrary(libraryId);
      if (res.success) router.push(href('salonlar'));
    } catch { showToast('error', 'Silme hatası'); }
  };

  /* ─── Toplu Masa Oluştur ─── */
  const handleBulkCreateSeats = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const baslangic = Number(fd.get('baslangic_no')) || 1;
    const adet = Number(fd.get('adet'));
    try {
      const res = await bulkCreateSeats(libraryId, {
        baslangic,
        bitis: baslangic + adet - 1,
        masa_tipi: (fd.get('masa_tipi') as string) || 'STANDARD',
      });
      if (res.success) {
        showToast('success', 'Masalar oluşturuldu');
        setShowBulkSeatForm(false);
        loadTabData('masalar');
      }
    } catch { showToast('error', 'Hata oluştu'); }
  };

  /* ─── Masa Durum Değiştir ─── */
  const handleSeatStatusChange = async (seatId: string, newStatus: SeatStatus) => {
    try {
      const res = await changeSeatStatus(libraryId, seatId, newStatus);
      if (res.success) loadTabData('masalar');
    } catch { showToast('error', 'Hata oluştu'); }
  };

  /* ─── Atama Sonlandır ─── */
  const handleEndSeatAssignment = (assignmentId: string) => {
    setEndSeatConfirmId(assignmentId);
  };

  const confirmEndSeatAssignment = async () => {
    if (!endSeatConfirmId) return;
    setEndingSeat(true);
    try {
      const res = await endSeatAssignment(libraryId, endSeatConfirmId);
      if (res.success) {
        loadTabData('atamalar');
        showToast('success', 'Masa ataması sonlandırıldı');
      } else {
        showToast('error', res.error || 'Hata oluştu');
      }
    } catch {
      showToast('error', 'Hata oluştu');
    } finally {
      setEndingSeat(false);
      setEndSeatConfirmId(null);
    }
  };

  /* ─── Yükleniyor / Hata — skeleton/fade yok; önbellek varsa anında göster ─── */
  if (!library) {
    if (loading) {
      return (
        <div className="kutuphane-salon-detail">
          <PageLoadingCard label="Salon yükleniyor…" />
        </div>
      );
    }
    return (
      <div className="kutuphane-salon-detail">
        <div className="sd-card sd-empty-page">
          <h2>{error || 'Salon bulunamadı'}</h2>
          <Link href={href('salonlar')}>Salonlara dön</Link>
        </div>
      </div>
    );
  }

  const statusInfo = STATUS_COLORS[library.durum] || STATUS_COLORS.INACTIVE;
  const doluluk = library.doluluk_orani ?? library.doluluk_yuzde ?? 0;

  const metaBits = [library.sube_adi, library.kod].filter(Boolean);

  return (
    <div className="kutuphane-salon-detail">
      {toast && (
        <div className={`sd-toast is-${toast.type}`} role="status">
          {toast.msg}
        </div>
      )}

      <header className="sd-head">
        <div>
          <nav className="sd-crumb" aria-label="Konum">
            <a href={href()}>Kütüphane</a>
            <span aria-hidden>/</span>
            <a href={href('salonlar')}>Salonlar</a>
            <span aria-hidden>/</span>
            <span>{library.ad}</span>
          </nav>
          <div className="sd-title-row">
            <h1>{library.ad}</h1>
            <Badge
              label={STATUS_LABELS[library.durum] || library.durum}
              color={statusInfo.color}
              bg={statusInfo.bg}
              border={statusInfo.border}
            />
          </div>
          {metaBits.length > 0 && <p className="sd-meta">{metaBits.join(' · ')}</p>}
        </div>
        <div className="sd-actions">
          {library.durum !== 'ACTIVE' && (
            <button type="button" className="sd-btn" onClick={() => handleStatusChange('ACTIVE')}>Aktifleştir</button>
          )}
          {library.durum === 'ACTIVE' && (
            <button type="button" className="sd-btn" onClick={() => handleStatusChange('MAINTENANCE')}>Bakıma al</button>
          )}
          {library.durum !== 'INACTIVE' && (
            <button type="button" className="sd-btn" onClick={() => handleStatusChange('INACTIVE')}>Pasifleştir</button>
          )}
          <button type="button" className="sd-btn sd-btn-danger" onClick={handleDelete}>Sil</button>
        </div>
      </header>

      <section className="sd-metrics" aria-label="Salon özeti">
        {[
          { label: 'Toplam masa', value: library.toplam_masa ?? 0 },
          { label: 'Aktif masa', value: library.aktif_masa ?? 0 },
          { label: 'Dolu', value: library.dolu_masa ?? 0 },
          { label: 'Boş', value: library.bos_masa ?? 0 },
          { label: 'Doluluk', value: `%${doluluk}`, accent: true },
        ].map((kpi) => (
          <div key={kpi.label} className={`sd-metric${kpi.accent ? ' is-accent' : ''}`}>
            <span>{kpi.label}</span>
            <strong>{kpi.value}</strong>
          </div>
        ))}
      </section>

      <div className="sd-tabs" role="tablist" aria-label="Salon yönetim bölümleri">
        {TABS.map(tab => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            role="tab"
            aria-selected={activeTab === tab.key}
            className="sd-tab"
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ════ TAB CONTENT ════ */}
      {activeTab === 'genel' && <GenelTab library={library} onSave={loadLibrary} showToast={showToast} />}
      {activeTab === 'masalar' && (
        <MasalarTab
          libraryId={libraryId}
          seats={seats}
          salonAdi={library.ad}
          subeAdi={library.sube_adi}
          kurumBranding={activeKurum}
          showBulkForm={showBulkSeatForm}
          onToggleBulkForm={() => setShowBulkSeatForm(p => !p)}
          onBulkCreate={handleBulkCreateSeats}
          onStatusChange={handleSeatStatusChange}
        />
      )}
      {activeTab === 'yoklama' && (
        <YoklamaTab
          key={`${libraryId}:${attendanceDate ?? ""}`}
          initialDate={attendanceDate}
          libraryId={libraryId}
          libraryName={library.ad}
          librarySubeId={library.sube_id}
          librarySubeAdi={library.sube_adi}
        />
      )}
      {activeTab === 'atamalar' && (
        <AtamalarTab
          seatAssignments={seatAssignments}
          salonAdi={library.ad}
          subeAdi={library.sube_adi}
          kurumBranding={activeKurum}
          onEnd={handleEndSeatAssignment}
        />
      )}
      {activeTab === 'loglar' && <LoglarTab logs={auditLogs} />}

      <KutuphaneConfirmModal
        open={endSeatConfirmId !== null}
        title="Masa atamasını sonlandır"
        message="Bu öğrencinin masa atamasını sonlandırmak istediğinize emin misiniz? Masa tekrar müsait hale gelecektir."
        confirmLabel="Evet, sonlandır"
        cancelLabel="Vazgeç"
        tone="danger"
        loading={endingSeat}
        onConfirm={confirmEndSeatAssignment}
        onCancel={() => !endingSeat && setEndSeatConfirmId(null)}
      />
    </div>
  );
}



/* ════════════════════════════════════════════════════════════
   TAB: GENEL BİLGİLER
   ════════════════════════════════════════════════════════════ */
function GenelTab({ library, onSave, showToast, readOnly = false }: {
  library: Library; onSave: () => void; showToast: (t: 'success' | 'error', m: string) => void; readOnly?: boolean;
}) {
  const [editMode, setEditMode] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    const fd = new FormData(e.currentTarget);
    try {
      const res = await updateLibrary(library.id, {
        ad: fd.get('ad') as string,
        aciklama: fd.get('aciklama') as string,
        kapasite: Number(fd.get('kapasite')),
        kurallar: fd.get('kurallar') as string,
      });
      if (res.success) {
        showToast('success', 'Bilgiler güncellendi');
        setEditMode(false);
        onSave();
      }
    } catch { showToast('error', 'Kaydetme hatası'); }
    setSaving(false);
  };

  return (
    <Card style={{ padding: '18px 20px' }}>
      <div className="sd-panel-head">
        <div>
          <h2>Salon bilgileri</h2>
          <p>Ad, kapasite ve salon kuralları</p>
        </div>
        {!editMode && !readOnly && (
          <button type="button" className="sd-btn" onClick={() => setEditMode(true)}>Düzenle</button>
        )}
      </div>

      {editMode ? (
        <form onSubmit={handleSave} className="sd-form">
          <FormField label="Salon adı" name="ad" defaultValue={library.ad} required />
          <FormField label="Kapasite" name="kapasite" defaultValue={String(library.kapasite)} type="number" required />
          <FormField label="Açıklama" name="aciklama" defaultValue={library.aciklama} textarea />
          <FormField label="Kurallar" name="kurallar" defaultValue={library.kurallar} textarea />
          <div className="sd-form-actions sd-field-wide">
            <button type="button" className="sd-btn" onClick={() => setEditMode(false)}>İptal</button>
            <button type="submit" className="sd-btn sd-btn-primary" disabled={saving}>
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </form>
      ) : (
        <div className="sd-facts">
          <InfoRow label="Salon adı" value={library.ad} />
          <InfoRow label="Kod" value={library.kod} mono />
          <InfoRow label="Kapasite" value={String(library.kapasite)} />
          <InfoRow label="Dolap" value={library.dolap_var_mi ? `Var (${library.dolap_sayisi} adet)` : 'Yok'} />
          <InfoRow label="Açıklama" value={library.aciklama || '—'} wide />
          <InfoRow label="Kurallar" value={library.kurallar || '—'} wide />
        </div>
      )}
    </Card>
  );
}

function InfoRow({ label, value, mono, wide }: { label: string; value: string; mono?: boolean; wide?: boolean }) {
  return (
    <div className={`sd-fact${wide ? ' is-wide' : ''}`}>
      <dt>{label}</dt>
      <dd className={mono ? 'is-mono' : undefined}>{value}</dd>
    </div>
  );
}

function FormField({ label, name, defaultValue, type, required, textarea }: {
  label: string; name: string; defaultValue?: string; type?: string; required?: boolean; textarea?: boolean;
}) {
  return (
    <div className={`sd-field${textarea ? ' sd-field-wide' : ''}`}>
      <label>
        {label} {required && <span className="sd-req">*</span>}
      </label>
      {textarea ? (
        <textarea className="sd-input is-area" name={name} defaultValue={defaultValue} rows={3} />
      ) : (
        <input className="sd-input" name={name} type={type || 'text'} defaultValue={defaultValue} required={required} />
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════
   TAB: MASALAR
   ════════════════════════════════════════════════════════════ */
const MASA_TIPI_LABELS: Record<string, string> = {
  STANDARD: 'Standart',
  COMPUTER: 'Bilgisayar',
  GROUP: 'Grup',
};

function buildSeatExportRows(seats: Seat[]) {
  return seats.map((seat) => {
    const ogrenci = getSeatStudentName(seat);
    const ozellikler = [seat.priz_var_mi && 'Priz', seat.lamba_var_mi && 'Lamba'].filter(Boolean).join(', ');
    return {
      masaNo: seat.masa_no || seat.id,
      tip: MASA_TIPI_LABELS[seat.masa_tipi] || seat.masa_tipi,
      durum: SEAT_STATUS_LABELS[seat.durum] || seat.durum,
      ogrenci,
      ozellikler,
      baslangic: seat.aktif_atama?.baslangic_tarihi
        ? new Date(seat.aktif_atama.baslangic_tarihi).toLocaleDateString('tr-TR')
        : '',
    };
  });
}

async function downloadSeatListExportFile(
  libraryId: string,
  salonAdi: string,
  filtered: Seat[],
  format: 'csv' | 'xlsx',
) {
  const exportRows = buildSeatExportRows(filtered);
  const columns = [
    { key: 'sira', label: '#' },
    { key: 'masa_no', label: 'Masa No' },
    { key: 'tip', label: 'Tip' },
    { key: 'durum', label: 'Durum' },
    { key: 'ogrenci', label: 'Öğrenci' },
    { key: 'baslangic', label: 'Başlangıç' },
    { key: 'ozellikler', label: 'Özellikler' },
  ];
  const rows = exportRows.map((row, idx) => ({
    sira: String(idx + 1),
    masa_no: row.masaNo,
    tip: row.tip,
    durum: row.durum,
    ogrenci: row.ogrenci,
    baslangic: row.baslangic,
    ozellikler: row.ozellikler,
  }));
  const blob = await downloadSeatListExport(libraryId, { columns, rows, format });
  const safeName = salonAdi.replace(/[^\w\-]+/g, '_').replace(/_+/g, '_') || 'salon';
  downloadBlob(blob, `${safeName}_oturma_plani.${format}`);
}

function MasalarTab({ libraryId, seats, salonAdi, subeAdi, kurumBranding, showBulkForm, onToggleBulkForm, onBulkCreate, onStatusChange, readOnly = false }: {
  libraryId: string;
  seats: Seat[];
  salonAdi: string;
  subeAdi?: string;
  kurumBranding?: import('@/lib/contexts/KurumContext').Kurum | null;
  showBulkForm: boolean;
  onToggleBulkForm: () => void;
  onBulkCreate: (e: React.FormEvent<HTMLFormElement>) => void;
  onStatusChange: (id: string, s: SeatStatus) => void;
  readOnly?: boolean;
}) {
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [bulkMasaTipi, setBulkMasaTipi] = useState<string>('STANDARD');
  const [exporting, setExporting] = useState<'csv' | 'xlsx' | 'pdf' | null>(null);
  const [pdfMenuOpen, setPdfMenuOpen] = useState(false);

  useEffect(() => {
    if (!pdfMenuOpen) return;
    const close = () => setPdfMenuOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [pdfMenuOpen]);

  const filtered = filterStatus === 'ALL' ? seats : seats.filter(s => s.durum === filterStatus);

  const stats = useMemo(() => {
    const s = { total: seats.length, available: 0, occupied: 0, reserved: 0, oos: 0 };
    seats.forEach(seat => {
      if (seat.durum === 'AVAILABLE') s.available++;
      else if (seat.durum === 'OCCUPIED') s.occupied++;
      else if (seat.durum === 'RESERVED') s.reserved++;
      else s.oos++;
    });
    return s;
  }, [seats]);

  const exportMeta = useMemo(
    () => ({
      title: 'Oturma Planı',
      subtitle: salonAdi,
      subeAdi,
      kurumBranding,
    }),
    [salonAdi, subeAdi, kurumBranding],
  );

  const handleDownloadExport = async (format: 'csv' | 'xlsx') => {
    if (filtered.length === 0) {
      alert('Dışa aktarılacak masa bulunamadı.');
      return;
    }
    setExporting(format);
    try {
      await downloadSeatListExportFile(libraryId, salonAdi, filtered, format);
    } catch (err) {
      const detail = err instanceof Error && err.message ? `: ${err.message}` : '';
      alert(`${format === 'xlsx' ? 'Excel' : 'CSV'} dosyası oluşturulurken hata oluştu${detail}`);
    } finally {
      setExporting(null);
    }
  };

  const handlePrintList = (scope: 'occupied' | 'empty') => {
    const status = scope === 'occupied' ? 'OCCUPIED' : 'AVAILABLE';
    const source = seats.filter((seat) => seat.durum === status);
    const rows = buildSeatExportRows(source).map((row) => ({
      no: String(row.masaNo),
      ogrenci: row.ogrenci || '—',
      tip: row.tip,
      baslangic: row.baslangic,
      durum: row.durum,
    }));

    if (rows.length === 0) {
      alert(scope === 'occupied' ? 'Dolu masa bulunamadı.' : 'Boş masa bulunamadı.');
      return;
    }

    setExporting('pdf');
    try {
      const html = buildSeatStudentListPrintHtml({
        meta: {
          ...exportMeta,
          title: scope === 'occupied' ? 'Dolu Masalar' : 'Boş Masalar',
        },
        rows,
        salonAdi,
        scope,
      });
      const opened = openKutuphanePrintWindow(html);
      if (!opened) {
        alert('Yazdırma penceresi açıldı. Pop-up engellendi ise yeni sekmeden yazdırın veya PDF olarak kaydedin.');
      }
    } catch {
      alert('PDF listesi oluşturulurken hata oluştu.');
    } finally {
      setExporting(null);
    }
  };

  return (
    <div>
      <Card style={{ padding: '12px 14px', marginBottom: 12 }}>
        <div className="sd-toolbar">
          <div className="sd-toolbar-group">
            <span className="sd-count">
              <b>{stats.total}</b> masa
              <span className="sd-dot" style={{ color: '#067647' }}> · {stats.available} müsait</span>
              <span className="sd-dot" style={{ color: '#b42318' }}> · {stats.occupied} dolu</span>
              <span className="sd-dot" style={{ color: '#b54708' }}> · {stats.reserved} rezerve</span>
            </span>
            <PortalSelect
              size="sm"
              ariaLabel="Masa durumu"
              value={filterStatus}
              onChange={(val) => setFilterStatus(val)}
              options={[
                { value: 'ALL', label: 'Tümü' },
                ...Object.entries(SEAT_STATUS_LABELS).map(([k, v]) => ({ value: k, label: v })),
              ]}
            />
          </div>
          <div className="sd-toolbar-group is-actions">
            <button type="button" className="sd-btn sd-btn-sm" onClick={() => handleDownloadExport('xlsx')} disabled={exporting !== null}>
              {exporting === 'xlsx' ? 'Hazırlanıyor…' : 'Excel'}
            </button>
            <button type="button" className="sd-btn sd-btn-sm" onClick={() => handleDownloadExport('csv')} disabled={exporting !== null}>
              {exporting === 'csv' ? 'Hazırlanıyor…' : 'CSV'}
            </button>
            <div style={{ position: 'relative' }} onClick={e => e.stopPropagation()}>
              <button type="button" className="sd-btn sd-btn-sm" onClick={() => setPdfMenuOpen(open => !open)} disabled={exporting !== null} aria-expanded={pdfMenuOpen}>
                {exporting === 'pdf' ? 'Hazırlanıyor…' : 'PDF / Yazdır'}
              </button>
              {pdfMenuOpen && (
                <div className="sd-menu" role="menu">
                  <button type="button" onClick={() => { setPdfMenuOpen(false); handlePrintList('occupied'); }}>Dolu masalar</button>
                  <button type="button" onClick={() => { setPdfMenuOpen(false); handlePrintList('empty'); }}>Boş masalar</button>
                </div>
              )}
            </div>
            <div className="sd-segment" role="group" aria-label="Görünüm">
              {(['grid', 'table'] as const).map(m => (
                <button key={m} type="button" aria-pressed={viewMode === m} onClick={() => setViewMode(m)}>
                  {m === 'grid' ? 'Izgara' : 'Tablo'}
                </button>
              ))}
            </div>
            {!readOnly && (
              <button type="button" className="sd-btn sd-btn-primary sd-btn-sm" onClick={onToggleBulkForm}>Toplu ekle</button>
            )}
          </div>
        </div>
      </Card>

      {showBulkForm && !readOnly && (
        <Card style={{ padding: '16px', marginBottom: 12 }}>
          <h3 className="sd-section-title" style={{ marginBottom: 12 }}>Toplu masa oluştur</h3>
          <form onSubmit={onBulkCreate}>
            <div className="sd-bulk">
              <div className="sd-field">
                <label>Adet <span className="sd-req">*</span></label>
                <input className="sd-input" name="adet" type="number" min={1} max={100} required placeholder="10" />
              </div>
              <div className="sd-field">
                <label>Masa tipi</label>
                <input type="hidden" name="masa_tipi" value={bulkMasaTipi} />
                <PortalSelect
                  fullWidth
                  ariaLabel="Masa tipi"
                  value={bulkMasaTipi}
                  onChange={(val) => setBulkMasaTipi(val)}
                  options={[
                    { value: 'STANDARD', label: 'Standart' },
                    { value: 'COMPUTER', label: 'Bilgisayar' },
                    { value: 'GROUP', label: 'Grup' },
                  ]}
                />
              </div>
              <div className="sd-field">
                <label>Başlangıç no</label>
                <input className="sd-input" name="baslangic_no" type="number" min={1} defaultValue={1} />
              </div>
              <button type="submit" className="sd-btn sd-btn-primary">Oluştur</button>
              <button type="button" className="sd-btn" onClick={onToggleBulkForm}>İptal</button>
            </div>
          </form>
        </Card>
      )}

      {filtered.length === 0 ? (
        <EmptyState title="Masa bulunamadı" description="Toplu masa ekleme ile masaları oluşturabilirsiniz" />
      ) : viewMode === 'grid' ? (
        <div className="sd-seat-grid">
          {filtered.map(seat => {
            const sc = SEAT_STATUS_COLORS[seat.durum] || SEAT_STATUS_COLORS.AVAILABLE;
            const ogrenciAdi = getSeatStudentName(seat);
            return (
              <Card key={seat.id} className="sd-seat" style={{ padding: 14 }}>
                <div className="sd-seat-no">{seat.masa_no}</div>
                <Badge label={SEAT_STATUS_LABELS[seat.durum] || seat.durum} color={sc.color} bg={sc.bg} border={sc.border} />
                {ogrenciAdi && <div className="sd-seat-student">{ogrenciAdi}</div>}
                {(seat.priz_var_mi || seat.lamba_var_mi) && (
                  <div className="sd-seat-flags">
                    {seat.priz_var_mi && <span>Priz</span>}
                    {seat.lamba_var_mi && <span>Lamba</span>}
                  </div>
                )}
                <PortalSelect
                  size="sm"
                  fullWidth
                  ariaLabel={`${seat.masa_no} durumu`}
                  value={seat.durum}
                  onChange={(val) => onStatusChange(seat.id, val as SeatStatus)}
                  options={Object.entries(SEAT_STATUS_LABELS).map(([k, v]) => ({ value: k, label: v }))}
                />
              </Card>
            );
          })}
        </div>
      ) : (
        <Card className="sd-table-card">
          <table>
            <thead>
              <tr>
                <th style={thStyle}>Masa no</th>
                <th style={thStyle}>Tip</th>
                <th style={thStyle}>Durum</th>
                <th style={thStyle}>Öğrenci</th>
                <th style={thStyle}>Özellikler</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>İşlem</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(seat => {
                const sc = SEAT_STATUS_COLORS[seat.durum] || SEAT_STATUS_COLORS.AVAILABLE;
                const ogrenciAdi = getSeatStudentName(seat);
                const ozellik = [seat.priz_var_mi && 'Priz', seat.lamba_var_mi && 'Lamba'].filter(Boolean).join(', ');
                return (
                  <tr key={seat.id}>
                    <td style={tdStyle}><span style={{ fontWeight: 650 }}>{seat.masa_no}</span></td>
                    <td style={tdStyle}>{MASA_TIPI_LABELS[seat.masa_tipi] || seat.masa_tipi}</td>
                    <td style={tdStyle}><Badge label={SEAT_STATUS_LABELS[seat.durum] || seat.durum} color={sc.color} bg={sc.bg} border={sc.border} /></td>
                    <td style={tdStyle}>{ogrenciAdi || '—'}</td>
                    <td style={tdStyle}>{ozellik || '—'}</td>
                    <td style={{ ...tdStyle, textAlign: 'right' }}>
                      <PortalSelect
                        size="sm"
                        align="right"
                        ariaLabel={`${seat.masa_no} durumu`}
                        style={{ minWidth: 120 }}
                        value={seat.durum}
                        onChange={(val) => onStatusChange(seat.id, val as SeatStatus)}
                        options={Object.entries(SEAT_STATUS_LABELS).map(([k, v]) => ({ value: k, label: v }))}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════
   TAB: YOKLAMA  (ayrı modüle taşındı)
   ════════════════════════════════════════════════════════════ */
export { YoklamaTab };

/* ════════════════════════════════════════════════════════════
   TAB: ATAMALAR
   ════════════════════════════════════════════════════════════ */
function AtamalarTab({ seatAssignments, salonAdi, subeAdi, kurumBranding, onEnd }: {
  seatAssignments: SeatAssignment[];
  salonAdi: string;
  subeAdi?: string;
  kurumBranding?: import('@/lib/contexts/KurumContext').Kurum | null;
  onEnd: (id: string) => void;
}) {
  const { href } = useKutuphanePath();
  const activeAssignments = seatAssignments.filter(a => a.durum === 'ACTIVE');
  const pastAssignments = seatAssignments.filter(a => a.durum !== 'ACTIVE');

  const handlePrintList = () => {
    const rows = seatAssignments.map((a) => ({
      no: a.masa_no || a.masa_id,
      ogrenci: a.ogrenci_adi || `#${a.ogrenci_id}`,
      tip: a.atama_tipi,
      baslangic: new Date(a.baslangic_tarihi).toLocaleDateString('tr-TR'),
      durum: ASSIGNMENT_STATUS_LABELS[a.durum] || a.durum,
    }));
    const html = buildSeatStudentListPrintHtml({
      meta: {
        title: 'Oturma Planı',
        subtitle: salonAdi,
        subeAdi,
        kurumBranding,
      },
      rows,
      salonAdi,
    });
    openKutuphanePrintWindow(html);
  };

  return (
    <div>
      <Card style={{ padding: '12px 14px', marginBottom: 12 }}>
        <div className="sd-toolbar">
          <span className="sd-count">
            <b>{seatAssignments.length}</b> atama
            <span style={{ color: '#067647' }}> · {activeAssignments.length} aktif</span>
            <span> · {pastAssignments.length} geçmiş</span>
          </span>
          <button type="button" className="sd-btn sd-btn-sm" onClick={handlePrintList}>PDF listesi</button>
        </div>
      </Card>

      {seatAssignments.length === 0 ? (
        <EmptyState title="Henüz masa ataması yok" description="Öğrenciler masalara atandığında burada görünecektir" />
      ) : (
        <Card className="sd-table-card">
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={thStyle}>Masa</th>
                <th style={thStyle}>Öğrenci</th>
                <th style={thStyle}>Tip</th>
                <th style={thStyle}>Başlangıç</th>
                <th style={thStyle}>Durum</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>İşlem</th>
              </tr>
            </thead>
            <tbody>
              {seatAssignments.map(a => {
                const isActive = a.durum === 'ACTIVE';
                return (
                  <tr key={a.id} style={{ backgroundColor: isActive ? '#fafffe' : undefined }}>
                    <td style={tdStyle}><span style={{ fontWeight: 700, fontSize: '13px' }}>{a.masa_no || a.masa_id}</span></td>
                    <td style={tdStyle}>{a.ogrenci_adi || `#${a.ogrenci_id}`}</td>
                    <td style={tdStyle}><span style={{ fontSize: '12px' }}>{a.atama_tipi}</span></td>
                    <td style={tdStyle}>{new Date(a.baslangic_tarihi).toLocaleDateString('tr-TR')}</td>
                    <td style={tdStyle}>
                      <Badge
                        label={ASSIGNMENT_STATUS_LABELS[a.durum] || a.durum}
                        color={isActive ? '#059669' : '#6b7280'}
                        bg={isActive ? '#ecfdf5' : '#f9fafb'}
                        border={isActive ? '#a7f3d0' : '#e5e7eb'}
                      />
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right' }}>
                      {isActive && (
                        <button type="button" className="sd-btn sd-btn-sm sd-btn-danger" onClick={() => onEnd(a.id)}>Sonlandır</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      <p className="sd-note-bar">
        Dolap atamaları kurum genelinde yönetilir.{' '}
        <Link href={href('atamalar')}>Atamalar sayfasına git</Link>
      </p>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════
   TAB: LOGLAR (Dinamik — filtreleme + arama)
   ════════════════════════════════════════════════════════════ */
function LoglarTab({ logs }: { logs: AuditLog[] }) {
  const [filterAction, setFilterAction] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const filteredLogs = useMemo(() => {
    let result = logs;
    if (filterAction !== 'ALL') {
      result = result.filter(l => l.action === filterAction);
    }
    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase();
      result = result.filter(l =>
        (l.entity_type || '').toLowerCase().includes(term) ||
        (l.description || '').toLowerCase().includes(term) ||
        (l.performed_by || '').toLowerCase().includes(term)
      );
    }
    return result;
  }, [logs, filterAction, searchTerm]);

  const stats = useMemo(() => {
    const s: Record<string, number> = {};
    logs.forEach(l => { s[l.action] = (s[l.action] || 0) + 1; });
    return s;
  }, [logs]);

  return (
    <div>
      <Card style={{ padding: '12px 14px', marginBottom: 12 }}>
        <div className="sd-toolbar">
          <div className="sd-inline">
            <span className="sd-count"><b>{logs.length}</b> kayıt</span>
            {Object.entries(stats).map(([action, count]) => {
              const info = LOG_ACTION_LABELS[action] || { label: action, icon: '', color: '#5c6778', bg: '#f6f7f9' };
              return <Badge key={action} label={`${info.label} ${count}`} color={info.color} bg={info.bg} />;
            })}
          </div>
          <div className="sd-inline">
            <input
              className="sd-input"
              type="search"
              placeholder="Ara"
              aria-label="İşlem geçmişinde ara"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              style={{ width: 180 }}
            />
            <PortalSelect
              size="sm"
              align="right"
              ariaLabel="İşlem türü"
              value={filterAction}
              onChange={(val) => setFilterAction(val)}
              options={[
                { value: 'ALL', label: 'Tüm işlemler' },
                ...Object.entries(LOG_ACTION_LABELS).map(([k, v]) => ({ value: k, label: v.label })),
              ]}
            />
          </div>
        </div>
      </Card>

      {filteredLogs.length === 0 ? (
        <EmptyState title="İşlem geçmişi bulunamadı" description={logs.length > 0 ? 'Filtreleri değiştirerek tekrar deneyin' : 'Henüz kayıt yok'} />
      ) : (
        <div className="sd-list">
          {filteredLogs.map(log => {
            const info = LOG_ACTION_LABELS[log.action] || { label: log.action, icon: '', color: '#5c6778', bg: '#f6f7f9' };
            const dateStr = log.performed_at || log.created_at;
            const when = !dateStr ? '—' : (() => {
              const d = new Date(dateStr);
              return isNaN(d.getTime()) ? '—' : d.toLocaleString('tr-TR');
            })();
            return (
              <div key={log.id} className="sd-list-row sd-log-row">
                <div className="sd-log-main">
                  <div className="sd-inline">
                    <Badge label={info.label} color={info.color} bg={info.bg} />
                    <strong style={{ fontSize: 13 }}>{log.entity_type}</strong>
                  </div>
                  {log.description && <span className="sd-log-desc">{log.description}</span>}
                  {log.performed_by && <span className="sd-log-desc">{log.performed_by}</span>}
                </div>
                <time className="sd-log-time">{when}</time>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}



