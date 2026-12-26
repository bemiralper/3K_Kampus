'use client';

import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  DoorOpen,
  FileText,
  Pencil,
  Users,
} from 'lucide-react';
import {
  BOOKLET_TYPES,
  EXAM_TYPES,
  SCHEDULE_PREFERENCES,
  examSupportsOptionalPhilosophy,
} from '../types';
import type {
  ExamCreateForm,
  ExamRoomItem,
  LookupItem,
  PreviewStudent,
  SessionCreateForm,
} from '../types';
import { candidateSeats, seatNumbers } from './seating';
import s from './stepSummaryPanel.module.css';

const MODE_LABELS: Record<string, string> = {
  shuffle: 'Karışık',
  cross: 'Çapraz',
  sequential: 'Sıralı',
};

const fmtDate = (iso?: string | null) => {
  if (!iso) return '—';
  const datePart = iso.slice(0, 10);
  const d = new Date(`${datePart}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  const dateStr = d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' });
  const timeMatch = iso.match(/T(\d{2}:\d{2})/);
  return timeMatch ? `${dateStr} · ${timeMatch[1]}` : dateStr;
};

export type StepSummaryPanelProps = {
  form: ExamCreateForm;
  sessions: SessionCreateForm[];
  sectionCountLabel: string;
  kurumDefaultYear: number;
  sinifSeviyeleri: LookupItem[];
  siniflar: LookupItem[];
  denemePaketleri: LookupItem[];
  roster: PreviewStudent[];
  removedCount: number;
  manualCount: number;
  rooms: ExamRoomItem[];
  unplacedCount: number;
  capError: string;
  duplicateName: boolean;
  onJumpStep: (step: number) => void;
};

/** Adım 6 — 2 sütunlu Bento Kayıt Özeti & Ön-Kontrol Listesi. */
export default function StepSummaryPanel({
  form,
  sessions,
  sectionCountLabel,
  kurumDefaultYear,
  sinifSeviyeleri,
  siniflar,
  denemePaketleri,
  roster,
  removedCount,
  manualCount,
  rooms,
  unplacedCount,
  capError,
  duplicateName,
  onJumpStep,
}: StepSummaryPanelProps) {
  const typeLabel = form.exam_type
    ? (EXAM_TYPES.find(t => t.value === form.exam_type)?.label || form.exam_type)
    : '—';
  const bookletLabel = BOOKLET_TYPES.find(b => b.value === form.booklet_type)?.label || form.booklet_type;
  const penaltyLabel = form.wrong_answer_count === '0'
    ? 'Yok'
    : `${form.wrong_answer_count} yanlış → 1 doğru`;
  const puanYearLabel = form.puan_yili != null
    ? `${form.puan_yili} YKS`
    : `Kurum varsayılanı (${kurumDefaultYear})`;

  const selectedSeviyeNames = sinifSeviyeleri
    .filter(x => form.sinif_seviyesi_ids.includes(x.id))
    .map(x => x.ad.trim());
  const selectedPaketNames = denemePaketleri
    .filter(x => form.deneme_paketi_ids.includes(x.id))
    .map(x => x.ad.trim());
  const selectedSinifNames = siniflar
    .filter(x => form.sinif_ids.includes(x.id))
    .map(x => x.ad.trim());

  let weekdayCount = 0;
  let weekendCount = 0;
  for (const st of roster) {
    if (st.schedule_group === 'HAFTA_SONU') weekendCount += 1;
    else weekdayCount += 1;
  }

  const activeRooms = rooms.filter(rm => rm.name.trim());
  const totalSeats = activeRooms.reduce((acc, rm) => acc + seatNumbers(rm).length, 0);

  /* Ön-kontrol listesi (engelleyici & uyarı) */
  const checks: { label: string; step: number; danger?: boolean }[] = [];
  if (capError) checks.push({ label: capError, step: 4, danger: true });
  if (unplacedCount > 0 && !capError) checks.push({ label: `${unplacedCount} öğrenci yerleşemedi`, step: 5, danger: true });
  if (sessions.length === 0 || !sessions.some(ss => ss.session_date)) {
    checks.push({ label: 'Tarihsiz sınav (takvimde görünmez)', step: 1 });
  }
  if (roster.length === 0) checks.push({ label: 'Henüz katılımcı yok (0 kişi)', step: 2 });
  if (activeRooms.length === 0) checks.push({ label: 'Salon tanımlanmadı', step: 4 });
  if (duplicateName) checks.push({ label: 'Aynı adlı bir sınav zaten var', step: 1 });

  const hasDanger = checks.some(c => c.danger);
  const bannerClass = hasDanger
    ? `${s.banner} ${s.bannerDanger}`
    : checks.length > 0
      ? `${s.banner} ${s.bannerWarn}`
      : s.banner;

  const optionFlags = [
    form.per_section_penalty ? 'Bölüm bazlı ceza' : '',
    form.booklet_auto_detect ? 'Kitapçık otomatik tespit' : '',
    examSupportsOptionalPhilosophy(form.exam_type) && form.include_optional_philosophy
      ? 'Felsefe (Seçmeli) dahil'
      : '',
  ].filter(Boolean);

  return (
    <div className={s.wrap}>
      {/* ── Ön-Kontrol Bandı ──────────────────────────────────────────────── */}
      <div className={bannerClass} role={hasDanger ? 'alert' : 'status'}>
        <div className={s.bannerHead}>
          {hasDanger ? <AlertTriangle size={16} /> : checks.length > 0 ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
          <span>
            {hasDanger
              ? 'Oluşturmadan önce aşağıdaki kritik sorunu düzeltin'
              : checks.length > 0
                ? 'Sınav oluşturmaya hazır — isteğe bağlı kontroller:'
                : 'Tüm kontroller tamam — sınav oluşturmaya hazır'}
          </span>
        </div>
        {checks.length > 0 && (
          <div className={s.checkChips}>
            {checks.map((c, idx) => (
              <button
                key={idx}
                type="button"
                className={`${s.checkChip} ${c.danger ? s.checkChipDanger : ''}`}
                onClick={() => onJumpStep(c.step)}
              >
                <span>{c.label}</span>
                <span style={{ opacity: 0.72 }}>→ Adım {c.step}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── 4 Modüler Bento Kartı ─────────────────────────────────────────── */}
      <div className={s.grid}>
        {/* 1. Sınav Bilgileri & Puanlama */}
        <section className={s.card}>
          <div className={s.cardHead}>
            <div className={s.cardTitleWrap}>
              <span className={s.cardIcon}><FileText size={15} /></span>
              <h3 className={s.cardTitle}>Sınav bilgileri</h3>
            </div>
            <button type="button" className={s.editBtn} onClick={() => onJumpStep(1)}>
              <Pencil size={11} />
              Düzenle
            </button>
          </div>
          <div className={s.rows}>
            <div className={s.row}>
              <span className={s.rowLabel}>Sınav adı</span>
              <span className={s.rowVal}>{form.name.trim() || '—'}</span>
            </div>
            <div className={s.row}>
              <span className={s.rowLabel}>Tür</span>
              <span className={s.rowVal}>{typeLabel}</span>
            </div>
            <div className={s.row}>
              <span className={s.rowLabel}>Bölüm / Soru</span>
              <span className={s.rowVal}>{sectionCountLabel}</span>
            </div>
            <div className={s.row}>
              <span className={s.rowLabel}>Süre</span>
              <span className={s.rowVal}>{form.duration_minutes ? `${form.duration_minutes} dk` : '—'}</span>
            </div>
            <div className={s.row}>
              <span className={s.rowLabel}>Kitapçık</span>
              <span className={s.rowVal}>{bookletLabel}</span>
            </div>
            <div className={s.row}>
              <span className={s.rowLabel}>Yanlış düzeltme</span>
              <span className={s.rowVal}>{penaltyLabel}</span>
            </div>
            <div className={s.row}>
              <span className={s.rowLabel}>Puan yılı</span>
              <span className={s.rowVal}>{puanYearLabel}</span>
            </div>
            {(form.result_publish_date || form.answer_key_publish_date) && (
              <>
                {form.result_publish_date && (
                  <div className={s.row}>
                    <span className={s.rowLabel}>Sonuç yayını</span>
                    <span className={s.rowVal}>{fmtDate(form.result_publish_date)}</span>
                  </div>
                )}
                {form.answer_key_publish_date && (
                  <div className={s.row}>
                    <span className={s.rowLabel}>Cevap anahtarı</span>
                    <span className={s.rowVal}>{fmtDate(form.answer_key_publish_date)}</span>
                  </div>
                )}
              </>
            )}
          </div>
          {optionFlags.length > 0 && (
            <div className={s.pills}>
              {optionFlags.map(f => (
                <span key={f} className={`${s.pill} ${s.pillBrand}`}>{f}</span>
              ))}
            </div>
          )}
        </section>

        {/* 2. Oturumlar */}
        <section className={s.card}>
          <div className={s.cardHead}>
            <div className={s.cardTitleWrap}>
              <span className={s.cardIcon}><CalendarClock size={15} /></span>
              <h3 className={s.cardTitle}>Oturumlar ({sessions.length})</h3>
            </div>
            <button type="button" className={s.editBtn} onClick={() => onJumpStep(1)}>
              <Pencil size={11} />
              Düzenle
            </button>
          </div>
          {sessions.length === 0 ? (
            <p className={s.emptyText}>
              Oturum eklenmedi. Sınav tarihsiz kaydedilir ve takvimde görünmez; dilerseniz sonradan ekleyebilirsiniz.
            </p>
          ) : (
            <div className={s.subList}>
              {sessions.map((ss, idx) => {
                const pref = SCHEDULE_PREFERENCES.find(p => p.value === ss.schedule_preference)?.label || '';
                const timeRange = [ss.start_time, ss.end_time].filter(Boolean).join(' – ');
                return (
                  <div key={idx} className={s.subItem}>
                    <div>
                      <div className={s.subItemTitle}>{ss.name || `${idx + 1}. Oturum`}</div>
                      <div className={s.subItemMeta}>
                        {ss.session_date ? fmtDate(ss.session_date) : 'Tarihsiz'}
                        {timeRange ? ` · ${timeRange}` : ''}
                        {ss.duration_minutes ? ` · ${ss.duration_minutes} dk` : ''}
                      </div>
                    </div>
                    {pref && <span className={s.pill}>{pref}</span>}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 3. Katılımcılar & Kitle */}
        <section className={s.card}>
          <div className={s.cardHead}>
            <div className={s.cardTitleWrap}>
              <span className={s.cardIcon}><Users size={15} /></span>
              <h3 className={s.cardTitle}>Katılımcılar & kitle</h3>
            </div>
            <div className={s.editBtns}>
              <button type="button" className={s.editBtn} onClick={() => onJumpStep(2)}>
                Kitle
              </button>
              <button type="button" className={s.editBtn} onClick={() => onJumpStep(3)}>
                Liste
              </button>
            </div>
          </div>

          <div className={s.kpiMini}>
            <div className={s.kpiBox}>
              <span className={s.kpiBoxVal}>{roster.length}</span>
              <span className={s.kpiBoxLbl}>Dahil</span>
            </div>
            <div className={s.kpiBox}>
              <span className={s.kpiBoxVal}>{weekdayCount}</span>
              <span className={s.kpiBoxLbl}>Hafta İçi</span>
            </div>
            <div className={s.kpiBox}>
              <span className={s.kpiBoxVal}>{weekendCount}</span>
              <span className={s.kpiBoxLbl}>Hafta Sonu</span>
            </div>
            {manualCount > 0 && (
              <div className={s.kpiBox}>
                <span className={s.kpiBoxVal}>{manualCount}</span>
                <span className={s.kpiBoxLbl}>Manuel</span>
              </div>
            )}
            {removedCount > 0 && (
              <div className={s.kpiBox}>
                <span className={s.kpiBoxVal}>{removedCount}</span>
                <span className={s.kpiBoxLbl}>Çıkarılan</span>
              </div>
            )}
          </div>

          <div className={s.rows}>
            <div className={s.row}>
              <span className={s.rowLabel}>Seviyeler</span>
              <span className={s.rowVal}>{selectedSeviyeNames.length ? selectedSeviyeNames.join(', ') : '—'}</span>
            </div>
            <div className={s.row}>
              <span className={s.rowLabel}>Paketler</span>
              <span className={s.rowVal}>{selectedPaketNames.length ? selectedPaketNames.join(', ') : '—'}</span>
            </div>
            <div className={s.row}>
              <span className={s.rowLabel}>Ek sınıflar</span>
              <span className={s.rowVal}>{selectedSinifNames.length ? selectedSinifNames.join(', ') : '—'}</span>
            </div>
          </div>
        </section>

        {/* 4. Salonlar & Oturma Düzeni */}
        <section className={s.card}>
          <div className={s.cardHead}>
            <div className={s.cardTitleWrap}>
              <span className={s.cardIcon}><DoorOpen size={15} /></span>
              <h3 className={s.cardTitle}>Salonlar & oturma ({activeRooms.length})</h3>
            </div>
            <div className={s.editBtns}>
              <button type="button" className={s.editBtn} onClick={() => onJumpStep(4)}>
                Salon
              </button>
              <button type="button" className={s.editBtn} onClick={() => onJumpStep(5)}>
                Oturma
              </button>
            </div>
          </div>

          {activeRooms.length === 0 ? (
            <p className={s.emptyText}>
              Salon tanımlanmadı. Sınavı salonsuz oluşturup daha sonra Salonlar & Oturma sekmesinden ekleyebilirsiniz.
            </p>
          ) : (
            <div className={s.subList}>
              {activeRooms.map((rm, idx) => {
                const usable = seatNumbers(rm).length;
                const passive = Math.max(0, candidateSeats(rm).length - usable);
                const modeLbl = MODE_LABELS[rm.seating_mode || 'shuffle'] || 'Karışık';
                const sessLbl = rm.session_index != null
                  ? (sessions[rm.session_index]?.name || `${rm.session_index + 1}. Oturum`)
                  : (sessions.length > 1 ? 'Tüm oturumlar' : '');
                return (
                  <div key={idx} className={s.subItem}>
                    <div>
                      <div className={s.subItemTitle}>{rm.name}</div>
                      <div className={s.subItemMeta}>
                        {usable} kullanılabilir yer
                        {passive > 0 ? ` · ${passive} pasif` : ''}
                        {sessLbl ? ` · ${sessLbl}` : ''}
                      </div>
                    </div>
                    <span className={`${s.pill} ${s.pillBrand}`}>{modeLbl}</span>
                  </div>
                );
              })}
              <div className={s.row} style={{ paddingTop: 4 }}>
                <span className={s.rowLabel}>Toplam kullanılabilir kapasite</span>
                <span className={s.rowVal}>{totalSeats} yer</span>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
