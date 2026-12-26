'use client';

import Link from 'next/link';
import {
  Cake,
  CalendarClock,
  CalendarDays,
  ChevronRight,
  FileText,
  Palmtree,
} from 'lucide-react';
import { type AdminDashboardData } from '@/lib/admin-dashboard-api';

interface AgendaCardProps {
  ajanda: AdminDashboardData['komuta']['ajanda'];
}

const shortDateFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' });

function fmtShortDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return shortDateFmt.format(d);
}

function dayPillLabel(kalanGun: number, iso: string | null): string {
  if (kalanGun === 0) return 'Bugün';
  if (kalanGun === 1) return 'Yarın';
  return fmtShortDate(iso);
}

function birthdayBadge(kalanGun: number): string {
  if (kalanGun === 0) return 'Bugün';
  if (kalanGun === 1) return 'Yarın';
  return `${kalanGun} gün`;
}

export default function AgendaCard({ ajanda }: AgendaCardProps) {
  const nextExam = ajanda.yaklasan_sinavlar[0] || null;
  const nextHoliday = ajanda.yaklasan_tatil;
  const upcomingBirthdays = ajanda.dogum_gunleri.yaklasan_7_gun ?? ajanda.dogum_gunleri.bugun;
  const pencereGun = ajanda.pencere_gun || 14;

  return (
    <article className="cmd-card cmd-agenda" aria-label="Kurum ajandası">
      <header className="cmd-agenda__head">
        <div className="cmd-agenda__head-left">
          <span className="cmd-agenda__icon-wrap" aria-hidden="true">
            <CalendarDays size={20} strokeWidth={1.85} />
          </span>
          <div>
            <h2 className="cmd-card__title">Kurum Ajandası</h2>
            <p className="cmd-card__subtitle">Yaklaşan sınavlar, etkinlikler, tatiller ve doğum günleri</p>
          </div>
        </div>
        <span className="cmd-pill-muted">Önümüzdeki {pencereGun} gün</span>
      </header>

      {/* Üst 2'li dengeli şerit (Bugünkü Ders üst KPI şeridine taşındı — mükerrerlik yok) */}
      <div className="cmd-agenda__strip">
        <Link href="/admin/olcme-degerlendirme/deneme-takvimi" className="cmd-strip-item">
          <span className="cmd-strip-item__label">
            <FileText size={14} strokeWidth={2} aria-hidden="true" />
            Sıradaki Deneme
          </span>
          <strong className="cmd-strip-item__value">
            {nextExam ? nextExam.ad : 'Sınav yok'}
          </strong>
          <span className="cmd-strip-item__meta">
            {nextExam
              ? `${dayPillLabel(nextExam.kalan_gun, nextExam.tarih)} · ${nextExam.tur}`
              : 'Önümüzdeki 30 gün'}
          </span>
        </Link>

        <Link href="/admin/takvim/resmi-tatiller" className="cmd-strip-item">
          <span className="cmd-strip-item__label">
            <Palmtree size={14} strokeWidth={2} aria-hidden="true" />
            Yaklaşan Tatil
          </span>
          <strong className="cmd-strip-item__value">
            {nextHoliday ? nextHoliday.baslik : 'Yakın tatil yok'}
          </strong>
          <span className="cmd-strip-item__meta">
            {nextHoliday
              ? `${dayPillLabel(nextHoliday.kalan_gun, nextHoliday.tarih)}${
                  nextHoliday.kalan_gun > 1 ? ` · ${nextHoliday.kalan_gun} gün sonra` : ''
                }`
              : 'Önümüzdeki 30 gün'}
          </span>
        </Link>
      </div>

      {/* Alt eşit 2 sütun */}
      <div className="cmd-agenda__cols">
        <section className="cmd-list-sec">
          <div className="cmd-list-sec__head">
            <h3>
              <CalendarClock size={15} strokeWidth={1.9} aria-hidden="true" />
              Kurum Takvimi
            </h3>
            <Link href="/admin/takvim/genel" className="cmd-inline-link">
              Takvim <ChevronRight size={13} strokeWidth={2} aria-hidden="true" />
            </Link>
          </div>
          {ajanda.yaklasan_etkinlikler.length === 0 ? (
            <p className="cmd-list-empty">Önümüzdeki {pencereGun} günde kurumsal etkinlik yok.</p>
          ) : (
            <ul className="cmd-hairline-list">
              {ajanda.yaklasan_etkinlikler.slice(0, 4).map((ev) => (
                <li key={ev.id}>
                  <Link href="/admin/takvim/genel" className="cmd-hairline-row">
                    <span className="cmd-date-pill">{dayPillLabel(ev.kalan_gun, ev.tarih)}</span>
                    <span className="cmd-hairline-row__text">
                      <strong>{ev.baslik}</strong>
                      <span>
                        {ev.tum_gun ? 'Tüm gün' : ev.saat || '—'} ·{' '}
                        {ev.kategori === 'TATIL' ? 'Resmi tatil' : ev.tur}
                      </span>
                    </span>
                    <ChevronRight size={14} strokeWidth={1.9} className="cmd-hairline-row__chev" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="cmd-list-sec">
          <div className="cmd-list-sec__head">
            <h3>
              <Cake size={15} strokeWidth={1.9} aria-hidden="true" />
              Doğum Günleri
            </h3>
            <span className="cmd-list-sec__hint">Bugün &amp; 7 gün</span>
          </div>
          {upcomingBirthdays.length === 0 ? (
            <p className="cmd-list-empty">Önümüzdeki 7 günde doğum günü olan öğrenci yok.</p>
          ) : (
            <ul className="cmd-hairline-list">
              {upcomingBirthdays.slice(0, 4).map((b) => (
                <li key={b.ogrenci_id}>
                  <Link href={`/ogrenciler/${b.ogrenci_id}`} className="cmd-hairline-row">
                    <span className={`cmd-date-pill${b.kalan_gun === 0 ? ' is-today' : ''}`}>
                      {birthdayBadge(b.kalan_gun)}
                    </span>
                    <span className="cmd-hairline-row__text">
                      <strong>{b.ad_soyad}</strong>
                      <span>
                        {b.sinif} · {b.yas} yaş
                      </span>
                    </span>
                    <ChevronRight size={14} strokeWidth={1.9} className="cmd-hairline-row__chev" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </article>
  );
}
