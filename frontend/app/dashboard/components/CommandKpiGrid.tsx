'use client';

import Link from 'next/link';
import {
  BookOpenCheck,
  ClipboardCheck,
  Clock3,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { fmtNum, type AdminDashboardData } from '@/lib/admin-dashboard-api';

interface CommandKpiGridProps {
  kpi: AdminDashboardData['komuta']['kpi'];
}

export default function CommandKpiGrid({ kpi }: CommandKpiGridProps) {
  const {
    aktif_ogrenci: ogr,
    bugunku_yoklama: yok,
    bugunku_dersler: ders,
    kocluk_aktivitesi: kocluk,
  } = kpi;
  const ogrDeltaPositive = ogr.bu_ay_yeni >= ogr.bu_ay_ayrilan;

  const yoklamaValue = yok.oran === null ? '—' : `%${yok.oran}`;
  const yoklamaHint =
    yok.toplam_kayit === 0 && yok.bekleyen_sinif === 0
      ? 'Bugün yoklama kaydı yok'
      : [
          `${fmtNum(yok.yok)} devamsız`,
          yok.bekleyen_sinif > 0 ? `${fmtNum(yok.bekleyen_sinif)} sınıf bekliyor` : 'Tüm sınıflar tam',
        ].join(' · ');

  const dersValue =
    ders.toplam > 0 ? `${fmtNum(ders.tamamlanan)} / ${fmtNum(ders.toplam)}` : 'Ders yok';
  const dersHint =
    ders.toplam > 0
      ? `${fmtNum(ders.devam_eden)} sürüyor · ${fmtNum(ders.planlanan)} planlı`
      : 'Bugün planlı oturum yok';

  const koclukHint = [
    kocluk.gecikmis_odev > 0
      ? `${fmtNum(kocluk.gecikmis_odev)} gecikmiş ödev`
      : 'Gecikmiş ödev yok',
    `bugün ${fmtNum(kocluk.gorusme_bugun)} görüşme`,
  ].join(' · ');

  return (
    <section className="cmd-kpi-grid" aria-label="Temel göstergeler">
      {/* 1. Aktif Öğrenci */}
      <Link href="/ogrenciler" className="cmd-kpi is-primary">
        <div className="cmd-kpi__head">
          <span className="cmd-kpi__label">Aktif Öğrenci</span>
          <span className="cmd-kpi__icon" aria-hidden="true">
            <Users size={19} strokeWidth={1.9} />
          </span>
        </div>
        <strong className="cmd-kpi__value">{fmtNum(ogr.toplam)}</strong>
        <span className={`cmd-kpi__hint ${ogrDeltaPositive ? 'is-good' : 'is-warn'}`}>
          {ogrDeltaPositive ? (
            <TrendingUp size={13} strokeWidth={2.2} aria-hidden="true" />
          ) : (
            <TrendingDown size={13} strokeWidth={2.2} aria-hidden="true" />
          )}
          <span>
            Bu ay +{fmtNum(ogr.bu_ay_yeni)} yeni · {fmtNum(ogr.bu_ay_ayrilan)} ayrılan
          </span>
        </span>
      </Link>

      {/* 2. Bugünkü Yoklama */}
      <Link
        href="/admin/yoklama"
        className={`cmd-kpi${
          yok.bekleyen_sinif > 0 ? ' is-warn' : yok.oran !== null ? ' is-good' : ''
        }`}
      >
        <div className="cmd-kpi__head">
          <span className="cmd-kpi__label">Bugünkü Yoklama</span>
          <span className="cmd-kpi__icon" aria-hidden="true">
            <ClipboardCheck size={19} strokeWidth={1.9} />
          </span>
        </div>
        <strong className="cmd-kpi__value">{yoklamaValue}</strong>
        <span className="cmd-kpi__hint">{yoklamaHint}</span>
      </Link>

      {/* 3. Bugünkü Ders */}
      <Link
        href="/admin/yoklama"
        className={`cmd-kpi${
          ders.toplam > 0 && ders.tamamlanan === ders.toplam ? ' is-good' : ''
        }`}
      >
        <div className="cmd-kpi__head">
          <span className="cmd-kpi__label">Bugünkü Ders</span>
          <span className="cmd-kpi__icon" aria-hidden="true">
            <Clock3 size={19} strokeWidth={1.9} />
          </span>
        </div>
        <strong className="cmd-kpi__value">{dersValue}</strong>
        <span className="cmd-kpi__hint">{dersHint}</span>
      </Link>

      {/* 4. Koçluk Aktivitesi */}
      <Link
        href="/admin/odev/kontrol"
        className={`cmd-kpi${kocluk.gecikmis_odev > 0 ? ' is-warn' : ' is-good'}`}
      >
        <div className="cmd-kpi__head">
          <span className="cmd-kpi__label">Koçluk Aktivitesi</span>
          <span className="cmd-kpi__icon" aria-hidden="true">
            <BookOpenCheck size={19} strokeWidth={1.9} />
          </span>
        </div>
        <strong className="cmd-kpi__value">
          {fmtNum(kocluk.aktif_odev)} <span className="cmd-kpi__unit">aktif ödev</span>
        </strong>
        <span className={`cmd-kpi__hint${kocluk.gecikmis_odev > 0 ? ' is-warn' : ' is-good'}`}>
          {koclukHint}
        </span>
      </Link>
    </section>
  );
}
