'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  XCircle,
} from 'lucide-react';
import p from './liveSendProgress.module.css';

export interface FeedItem {
  label: string;
  detail: string;
  tone: 'ok' | 'err' | 'pending';
}

interface Props {
  title: string;
  subtitle?: string;
  total: number;
  queued?: number;
  sent: number;
  delivered?: number;
  read?: number;
  failed: number;
  active: boolean;
  errorText?: string;
  campaignId?: string | null;
  note?: string;
  feed?: FeedItem[];
  onClose: () => void;
}

function fmtElapsed(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function LiveSendProgress({
  title,
  subtitle,
  total,
  queued,
  sent,
  delivered,
  read,
  failed,
  active,
  errorText,
  campaignId,
  note,
  feed,
  onClose,
}: Props) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setElapsed(s => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [active]);

  const safeTotal = Math.max(total || queued || 1, 1);
  const processed = Math.min(safeTotal, Math.max(0, sent + failed));
  const pending = Math.max(0, safeTotal - processed);
  const rawPct = active && processed === 0 ? 6 : Math.round((processed / safeTotal) * 100);
  const pct = active ? Math.min(98, rawPct) : (errorText && processed === 0 ? 0 : Math.min(100, rawPct || 100));

  const hasErr = Boolean(errorText);
  const partialFail = !active && !hasErr && failed > 0;
  const allOk = !active && !hasErr && failed === 0;

  const etaSec = active && processed > 0 && elapsed > 0
    ? Math.max(1, Math.round((pending / (processed / elapsed))))
    : null;

  const stepIndex = hasErr
    ? 0
    : !active
      ? 4
      : (delivered ?? 0) > 0
        ? 3
        : sent > 0
          ? 2
          : 1;

  const steps = ['Kuyruğa Alındı', 'Gönderiliyor', 'İletildi', 'Tamamlandı'];

  return (
    <div className={p.wrap} aria-live="polite">
      <div className={p.hero}>
        <div className={p.heroLeft}>
          <span
            className={`${p.statusIcon} ${allOk ? p.statusOk : partialFail ? p.statusWarn : hasErr ? p.statusErr : ''}`}
          >
            {active && <Loader2 size={21} className={p.spin} />}
            {allOk && <CheckCircle2 size={22} />}
            {partialFail && <AlertTriangle size={21} />}
            {hasErr && <XCircle size={22} />}
          </span>
          <div>
            <h4 className={p.heroTitle}>{title}</h4>
            <p className={p.heroSub}>
              {subtitle && <span>{subtitle}</span>}
              <span><Clock size={11} style={{ verticalAlign: -1, marginRight: 3 }} />{fmtElapsed(elapsed)}</span>
              {etaSec != null && <span>· ~{fmtElapsed(etaSec)} kaldı</span>}
            </p>
          </div>
        </div>
        <span className={`${p.pctBig} ${allOk ? p.pctOk : hasErr ? p.pctErr : ''}`}>
          %{pct}
        </span>
      </div>

      <div className={p.stepper}>
        {steps.map((label, idx) => {
          const done = stepIndex > idx + 1 || (!active && !hasErr);
          const current = active && stepIndex === idx + 1;
          return (
            <div
              key={label}
              className={`${p.stepItem} ${done ? p.stepDone : current ? p.stepActive : ''}`}
            >
              <span className={`${p.stepDot} ${current ? p.stepPulse : ''}`} />
              <span>{label}</span>
            </div>
          );
        })}
      </div>

      <div className={p.barBox}>
        <div className={p.track} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div
            className={`${p.fill} ${active ? p.fillStriped : ''} ${allOk ? p.fillOk : hasErr ? p.fillErr : ''}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className={p.barMeta}>
          <span>{processed} / {safeTotal} alıcı işlendi</span>
          <span>
            {active
              ? (pending > 0 ? `${pending} kuyrukta bekliyor` : 'Sonuçlar doğrulanıyor…')
              : (failed > 0 ? `${failed} alıcıya ulaşılamadı` : 'Tüm gönderimler işlendi')}
          </span>
        </div>
      </div>

      <div className={p.statsGrid}>
        <div className={p.statCard}>
          <span className={p.statLabel}>Toplam</span>
          <span className={p.statVal}>{safeTotal}</span>
        </div>
        <div className={p.statCard}>
          <span className={p.statLabel}>Gönderildi</span>
          <span className={`${p.statVal} ${p.statBrand}`}>{sent}</span>
        </div>
        {delivered !== undefined && (
          <div className={p.statCard}>
            <span className={p.statLabel}>İletildi</span>
            <span className={`${p.statVal} ${p.statGood}`}>{delivered}</span>
          </div>
        )}
        {read !== undefined && (
          <div className={p.statCard}>
            <span className={p.statLabel}>Okundu</span>
            <span className={`${p.statVal} ${p.statGood}`}>{read}</span>
          </div>
        )}
        <div className={p.statCard}>
          <span className={p.statLabel}>Kuyrukta</span>
          <span className={p.statVal}>{pending}</span>
        </div>
        <div className={p.statCard}>
          <span className={p.statLabel}>Hata</span>
          <span className={`${p.statVal} ${failed > 0 ? p.statBad : ''}`}>{failed}</span>
        </div>
      </div>

      {feed && feed.length > 0 && (
        <div className={p.feed}>
          {feed.map((item, idx) => (
            <div key={idx} className={p.feedRow}>
              <strong>{item.label}</strong>
              <span className={`${p.feedMeta} ${item.tone === 'ok' ? p.statGood : item.tone === 'err' ? p.statBad : ''}`}>
                {item.detail}
              </span>
            </div>
          ))}
        </div>
      )}

      {(errorText || note) && (
        <p className={p.note}>{errorText || note}</p>
      )}

      <div className={p.actions}>
        {campaignId && (
          <Link href={`/admin/iletisim/kampanyalar?campaign=${campaignId}`} className={p.btnPrimary}>
            Gönderim geçmişi <ExternalLink size={13} />
          </Link>
        )}
        <button type="button" className={p.btnGhost} onClick={onClose}>
          {active ? 'Arka planda sürdür (Kapat)' : 'Kapat'}
        </button>
      </div>
    </div>
  );
}
