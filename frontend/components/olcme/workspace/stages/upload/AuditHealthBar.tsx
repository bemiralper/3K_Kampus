'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UserMinus,
} from 'lucide-react';
import type { AuditFlag, SessionAuditReport } from '../../../types';
import u from './uploadStudio.module.css';

export const AUDIT_FLAG_META: Record<AuditFlag, { label: string; short: string; tone: 'bad' | 'warn' | 'info' }> = {
  booklet_suspect: { label: 'Kitapçık şüphesi', short: 'Kitapçık?', tone: 'bad' },
  absent_with_result: { label: 'Yoklamada yok · DAT var', short: 'Yoklama!', tone: 'bad' },
  duplicate_raw: { label: 'Mükerrer no/TC', short: 'Mükerrer', tone: 'bad' },
  invalid_chars: { label: 'Geçersiz karakter', short: 'Geçersiz kr', tone: 'warn' },
  low_fill: { label: 'Düşük doluluk', short: 'Az kodlu', tone: 'warn' },
  single_choice: { label: 'Tek şık yoğun', short: 'Tek şık', tone: 'warn' },
  weak_match: { label: 'Zayıf isim eşleşmesi', short: 'Kontrol', tone: 'warn' },
  unlisted: { label: 'Katılımcı listesinde yok', short: 'Listede yok', tone: 'info' },
};

const FLAG_ORDER: AuditFlag[] = [
  'booklet_suspect',
  'absent_with_result',
  'duplicate_raw',
  'invalid_chars',
  'low_fill',
  'single_choice',
  'weak_match',
  'unlisted',
];

interface Props {
  audit: SessionAuditReport | null;
  loading: boolean;
  activeFlag: AuditFlag | null;
  onSelectFlag: (flag: AuditFlag | null) => void;
  onRealign: () => void;
  realigning: boolean;
  onExportCsv: (scope: 'all' | 'issues') => void;
  exporting: boolean;
  onExportDat: () => void;
  exportingDat: boolean;
}

export default function AuditHealthBar({
  audit,
  loading,
  activeFlag,
  onSelectFlag,
  onRealign,
  realigning,
  onExportCsv,
  exporting,
  onExportDat,
  exportingDat,
}: Props) {
  const [showMissing, setShowMissing] = useState(false);

  if (loading && !audit) {
    return (
      <div className={u.auditBar}>
        <div className={u.auditLeft}>
          <Loader2 size={14} className="animate-spin" style={{ color: 'var(--ws-primary)' }} />
          <span className={u.cardMeta}>DAT sağlık ve yoklama denetimi yapılıyor…</span>
        </div>
      </div>
    );
  }

  if (!audit || !audit.counts) return null;

  const counts = audit.counts;
  const activeFlags = FLAG_ORDER.filter(f => (counts[f] || 0) > 0);
  const missingCount = counts.missing_present || 0;
  const unmatchedCount = counts.unmatched || 0;
  const issueRowCount = audit.issue_row_count || 0;
  const allClean = activeFlags.length === 0 && missingCount === 0;

  return (
    <section className={u.auditCard} aria-label="DAT sağlık denetimi">
      <div className={u.auditBar}>
        <div className={u.auditLeft}>
          {allClean ? (
            <>
              <span className={u.auditIconOk}><ShieldCheck size={15} /></span>
              <span className={u.auditTitleOk}>Tüm kontroller temiz</span>
              <span className={u.cardMeta}>
                {audit.has_roster ? 'Yoklama, kitapçık ve cevap kalitesi tutarlı.' : 'Kitapçık ve cevap kalitesi tutarlı.'}
              </span>
            </>
          ) : (
            <>
              <span className={u.auditIconWarn}><AlertTriangle size={15} /></span>
              <span className={u.auditTitle}>Denetim</span>
              <div className={u.auditChips}>
                {activeFlags.map(flag => {
                  const meta = AUDIT_FLAG_META[flag];
                  const isOn = activeFlag === flag;
                  return (
                    <button
                      key={flag}
                      type="button"
                      className={`${u.auditChip} ${
                        meta.tone === 'bad' ? u.auditChipBad : meta.tone === 'warn' ? u.auditChipWarn : u.auditChipInfo
                      } ${isOn ? u.auditChipActive : ''}`}
                      onClick={() => onSelectFlag(isOn ? null : flag)}
                      title={`${meta.label} — filtrelemek için tıklayın`}
                    >
                      <span>{meta.label}</span>
                      <strong>{counts[flag]}</strong>
                    </button>
                  );
                })}
                {missingCount > 0 && (
                  <button
                    type="button"
                    className={`${u.auditChip} ${u.auditChipBad} ${showMissing ? u.auditChipActive : ''}`}
                    onClick={() => setShowMissing(v => !v)}
                    title="Yoklamada 'Geldi' görünüp DAT dosyasında sonucu bulunmayan öğrenciler"
                  >
                    <UserMinus size={12} />
                    <span>Yoklamada var · DAT yok</span>
                    <strong>{missingCount}</strong>
                    {showMissing ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        <div className={u.auditActions}>
          {audit.can_realign && (
            <button
              type="button"
              className={u.auditActionBtn}
              disabled={realigning}
              onClick={onRealign}
              title="Kayıtlı DAT dosyası ve alan eşleştirmesiyle cevapları yeniden hizala"
            >
              {realigning ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              <span>Hizala</span>
            </button>
          )}
          <button
            type="button"
            className={u.auditActionBtn}
            disabled={exportingDat}
            onClick={onExportDat}
            title="Düzeltilmiş cevaplar, kitapçık ve kimliklerle sabit genişlikli .dat dosyasını indir (Windows-1254)"
          >
            {exportingDat ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            <span>DAT indir</span>
          </button>
          <button
            type="button"
            className={u.auditActionBtn}
            disabled={exporting}
            onClick={() => onExportCsv(issueRowCount > 0 || unmatchedCount > 0 ? 'issues' : 'all')}
            title={issueRowCount > 0 || unmatchedCount > 0 ? 'Sorunlu/eşleşmeyen satırları CSV indir' : 'Tüm sonuçları CSV indir'}
          >
            {exporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            <span>{issueRowCount > 0 || unmatchedCount > 0 ? 'Sorunlu CSV' : 'CSV'}</span>
          </button>
          {(issueRowCount > 0 || unmatchedCount > 0) && (
            <button
              type="button"
              className={u.auditActionBtn}
              disabled={exporting}
              onClick={() => onExportCsv('all')}
              title="Tüm sonuçları CSV olarak indir"
            >
              <span>Tümü CSV</span>
            </button>
          )}
        </div>
      </div>

      {showMissing && missingCount > 0 && (
        <div className={u.missingDrawer}>
          <div className={u.missingHead}>
            <span className={u.missingTitle}>
              <CheckCircle2 size={13} style={{ color: 'var(--ws-bad-text)' }} />
              Yoklamada &ldquo;Geldi&rdquo; işaretli ama DAT&apos;ta sonucu olmayan öğrenciler ({missingCount})
            </span>
            <span className={u.cardMeta}>Okuyucuya takılan, unutulan veya eşleşmeyen formları kontrol edin.</span>
          </div>
          <div className={u.missingGrid}>
            {(audit.missing_present ?? []).map(st => (
              <div key={st.student_id} className={u.missingPill}>
                <span className={u.missingName}>{st.full_name}</span>
                <span className={u.missingMeta}>
                  {[
                    st.room_name ? `${st.room_name}${st.seat_no ? ` · #${st.seat_no}` : ''}` : '',
                    st.okul_no ? `No ${st.okul_no}` : '',
                  ].filter(Boolean).join(' · ') || 'Kayıtlı'}
                </span>
              </div>
            ))}
          </div>
          {audit.missing_present_truncated && (
            <span className={u.cardMeta}>İlk 120 öğrenci gösteriliyor.</span>
          )}
        </div>
      )}
    </section>
  );
}
