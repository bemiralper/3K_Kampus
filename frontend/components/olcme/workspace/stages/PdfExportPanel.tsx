'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, CheckCircle2, Download, FileText } from 'lucide-react';
import { examApi } from '../../api';
import type { AnswerKey, ExamDetail } from '../../types';
import { WsSegmented, WsSelect } from '../controls/WsControls';
import w from '../theme.module.css';
import a from './answerStudio.module.css';

export default function PdfExportPanel({
  exam,
  answerKeys,
  bookletOptions,
  pdfMeta,
  filledA,
  unsaved,
  hasB,
  hasCD,
  onError,
}: {
  exam: ExamDetail;
  answerKeys: AnswerKey[];
  bookletOptions: { value: string; label: string }[];
  pdfMeta: { has_uploaded: boolean; can_generate: boolean; filename: string } | null;
  filledA: number;
  unsaved: boolean;
  hasB: boolean;
  hasCD: boolean;
  onError: (msg: string) => void;
}) {
  const [pdfCopies, setPdfCopies] = useState<'2' | '4' | '6'>(exam.booklet_type === 'ABCD' ? '4' : '2');
  const [pdfBooklet, setPdfBooklet] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);

  const savedBooklets = useMemo(
    () => [...new Set(answerKeys.map(item => (item.booklet || '').trim().toUpperCase()).filter(Boolean))].sort(),
    [answerKeys],
  );

  const downloadPdf = async () => {
    setPdfBusy(true);
    try {
      const covering: 2 | 4 | 6 = savedBooklets.length > 4 ? 6 : savedBooklets.length > 2 ? 4 : 2;
      const requested = Number(pdfCopies) as 2 | 4 | 6;
      const copies = pdfBooklet || requested >= covering ? requested : covering;
      await examApi.downloadAnswerKeyPdf(exam.id, {
        source: 'generated',
        copies,
        booklet: pdfBooklet || undefined,
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'PDF indirilemedi.');
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div className={a.pdfGrid}>
      <section className={w.card}>
        <div className={w.cardHead}>
          <div className={w.cardTitleGroup}>
            <span className={w.cardIcon}><FileText size={16} /></span>
            <h3 className={w.cardTitle}>Otomatik Cevap Anahtarı PDF</h3>
          </div>
        </div>
        <div className={w.cardBody} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className={w.field}>
            <span className={w.label}>Sayfa başına kopya</span>
            <WsSegmented
              ariaLabel="Sayfa başına kopya"
              value={pdfCopies}
              options={[
                { value: '2', label: '2’li' },
                { value: '4', label: '4’lü' },
                { value: '6', label: '6’lı' },
              ]}
              onChange={v => setPdfCopies(v as '2' | '4' | '6')}
            />
          </div>
          <div className={w.field}>
            <span className={w.label}>Kitapçık</span>
            <WsSelect
              ariaLabel="PDF kitapçık"
              value={pdfBooklet}
              options={[
                { value: '', label: 'Tüm kayıtlı kitapçıklar' },
                ...(hasB ? [{ value: 'A', label: 'Yalnız A' }, { value: 'B', label: 'Yalnız B' }] : []),
                ...(hasCD ? [{ value: 'C', label: 'Yalnız C' }, { value: 'D', label: 'Yalnız D' }] : []),
              ]}
              onChange={setPdfBooklet}
            />
          </div>
          <button
            type="button"
            className={w.btnPrimary}
            disabled={pdfBusy || unsaved || (!filledA && !pdfMeta?.can_generate)}
            onClick={() => void downloadPdf()}
          >
            <Download size={15} />
            {pdfBusy ? 'Hazırlanıyor…' : 'PDF İndir'}
          </button>
          {unsaved && <span className={w.hintWarn}>Önce kaydedilmemiş değişiklikleri kaydedin.</span>}
        </div>
      </section>

      <section className={w.card}>
        <div className={w.cardHead}>
          <div className={w.cardTitleGroup}>
            <span className={w.cardIcon}><BookOpen size={16} /></span>
            <h3 className={w.cardTitle}>Kayıtlı Kitapçıklar &amp; Yayın Durumu</h3>
          </div>
        </div>
        <div className={w.cardBody} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className={a.bookletPills}>
            {bookletOptions.map(opt => {
              const isSaved = opt.value === 'A'
                ? savedBooklets.includes('A') || answerKeys.some(k => !k.booklet && k.items.length > 0)
                : savedBooklets.includes(opt.value);
              return (
                <span key={opt.value} className={`${a.bookletPill} ${isSaved ? a.bookletPillOk : ''}`}>
                  {isSaved ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} style={{ color: 'var(--ws-muted)' }} />}
                  {opt.value} Kitapçığı · {isSaved ? 'Hazır' : 'Yok'}
                </span>
              );
            })}
          </div>
          {pdfMeta?.has_uploaded && (
            <div className={a.noticeWarn} style={{ padding: '10px 12px' }}>
              <span>
                Bu sınava yüklenmiş özel PDF var (<strong>{pdfMeta.filename}</strong>); mesajlarda o dosya gönderilir.
              </span>
            </div>
          )}
          <p className={w.hint} style={{ margin: 0, fontSize: 12.5 }}>
            {filledA > 0
              ? 'Cevap anahtarı hazır. Otomatik PDF oluşturup Analiz & Yayın aşamasından öğrenci ve velilere gönderebilirsiniz.'
              : 'Önce Cevap Girişi sekmesinden soruları girip kaydedin.'}
          </p>
        </div>
      </section>
    </div>
  );
}
