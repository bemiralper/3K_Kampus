'use client';

import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ClipboardX,
  ListTodo,
  MessageSquareWarning,
  ReceiptText,
} from 'lucide-react';
import type { DikkatSatiri } from '@/lib/admin-dashboard-api';

interface AttentionFocusCardProps {
  satirlar: DikkatSatiri[];
}

function rowIcon(id: string) {
  switch (id) {
    case 'yoklama_eksik':
      return <ClipboardX size={18} strokeWidth={1.85} aria-hidden="true" />;
    case 'gecikmis_tahsilat':
      return <ReceiptText size={18} strokeWidth={1.85} aria-hidden="true" />;
    case 'whatsapp_bekleyen':
      return <MessageSquareWarning size={18} strokeWidth={1.85} aria-hidden="true" />;
    case 'gecikmis_gorev':
      return <ListTodo size={18} strokeWidth={1.85} aria-hidden="true" />;
    case 'riskli_ogrenci':
      return <AlertTriangle size={18} strokeWidth={1.85} aria-hidden="true" />;
    default:
      return <AlertCircle size={18} strokeWidth={1.85} aria-hidden="true" />;
  }
}

export default function AttentionFocusCard({ satirlar }: AttentionFocusCardProps) {
  const isAllClear = satirlar.length === 0;

  return (
    <article className="cmd-focus" aria-label="Dikkat gerektirenler">
      <div className="cmd-focus__glow" aria-hidden="true" />
      <div className="cmd-focus__inner">
        <header className="cmd-focus__head">
          <div className="cmd-focus__head-left">
            <span className="cmd-focus__icon-wrap" aria-hidden="true">
              {isAllClear ? (
                <CheckCircle2 size={20} strokeWidth={1.9} />
              ) : (
                <AlertCircle size={20} strokeWidth={1.9} />
              )}
            </span>
            <div>
              <h2 className="cmd-focus__title">Dikkat Gerektirenler</h2>
              <p className="cmd-focus__subtitle">
                {isAllClear
                  ? 'Bugün için acil işlem bulunmuyor'
                  : `Öncelikli ${satirlar.length} operasyon başlığı`}
              </p>
            </div>
          </div>
          {!isAllClear && (
            <span className="cmd-focus__total" aria-label={`${satirlar.length} başlık`}>
              {satirlar.length}
            </span>
          )}
        </header>

        {isAllClear ? (
          <div className="cmd-focus__clear">
            <CheckCircle2 size={34} strokeWidth={1.6} aria-hidden="true" />
            <strong>Her şey yolunda</strong>
            <p>Yoklama, tahsilat, mesaj, görev ve risk takibinde bekleyen kritik başlık yok.</p>
          </div>
        ) : (
          <ul className="cmd-focus__list">
            {satirlar.map((row) => (
              <li key={row.id}>
                <Link href={row.href} className="cmd-focus__row">
                  <span className={`cmd-focus__row-icon is-${row.oncelik}`}>
                    {rowIcon(row.id)}
                  </span>
                  <span className="cmd-focus__row-text">
                    <strong>{row.baslik}</strong>
                    <span>{row.detay}</span>
                  </span>
                  <span className="cmd-focus__badge">{row.badge}</span>
                  <ChevronRight size={16} strokeWidth={2} className="cmd-focus__chev" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}
