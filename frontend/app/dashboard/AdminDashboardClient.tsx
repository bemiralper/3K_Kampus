'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Building2, RefreshCw } from 'lucide-react';
import { useAuth } from '@/lib/contexts/AuthContext';
import { useKurum } from '@/lib/contexts/KurumContext';
import {
  fetchAdminDashboard,
  type AdminDashboardData,
} from '@/lib/admin-dashboard-api';
import CommandKpiGrid from './components/CommandKpiGrid';
import AttentionFocusCard from './components/AttentionFocusCard';
import AgendaCard from './components/AgendaCard';
import { GelirGiderChart, KayitAkisiChart } from './components/CommandCharts';
import './admin-dashboard.css';

function greetingForNow(fullName?: string): string {
  const hour = new Date().getHours();
  const base = hour < 12 ? 'Günaydın' : hour < 18 ? 'İyi günler' : 'İyi akşamlar';
  const first = (fullName || '').trim().split(/\s+/)[0];
  return first ? `${base}, ${first}` : base;
}

function formatTodayLabel(iso?: string): string {
  const d = iso ? new Date(`${iso}T12:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    weekday: 'long',
  }).format(d);
}

function DashboardSkeleton() {
  return (
    <div className="cmd-dash" aria-busy="true" aria-label="Panel yükleniyor">
      <div className="cmd-head">
        <div className="cmd-skel cmd-skel--title" />
        <div className="cmd-skel cmd-skel--btn" />
      </div>
      <div className="cmd-kpi-grid">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="cmd-skel cmd-skel--kpi" />
        ))}
      </div>
      <div className="cmd-bento">
        <div className="cmd-skel cmd-skel--focus" />
        <div className="cmd-skel cmd-skel--agenda" />
      </div>
      <div className="cmd-charts">
        <div className="cmd-skel cmd-skel--chart" />
        <div className="cmd-skel cmd-skel--chart" />
      </div>
    </div>
  );
}

export default function AdminDashboardClient() {
  const { user } = useAuth();
  const { activeKurum, activeSube, activeEgitimYili } = useKurum();
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const kurumId = activeKurum?.id ?? null;
  const subeId = activeSube?.id ?? null;
  const egitimYiliId = activeEgitimYili?.id ?? null;

  const load = useCallback(
    async (isManual = false) => {
      if (!kurumId || !subeId || !egitimYiliId) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (isManual) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminDashboard();
        setData(res);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Yönetim paneli yüklenemedi.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [kurumId, subeId, egitimYiliId],
  );

  useEffect(() => {
    load(false);
  }, [load]);

  const greeting = useMemo(() => {
    const u = user as { full_name?: string; first_name?: string; ad?: string } | null;
    return greetingForNow(u?.full_name || u?.first_name || u?.ad);
  }, [user]);

  if (!activeKurum || !activeSube || !activeEgitimYili) {
    return (
      <div className="cmd-dash">
        <div className="cmd-card cmd-state">
          <span className="cmd-state__icon" aria-hidden="true">
            <Building2 size={28} strokeWidth={1.7} />
          </span>
          <h2>Kurum bağlamı seçilmedi</h2>
          <p>Üst menüden kurum, şube ve eğitim yılını seçtiğinizde komuta merkezi yüklenir.</p>
        </div>
      </div>
    );
  }

  if (loading && !data) return <DashboardSkeleton />;

  if ((error || !data) && !refreshing) {
    return (
      <div className="cmd-dash">
        <div className="cmd-card cmd-state is-error">
          <span className="cmd-state__icon" aria-hidden="true">
            <AlertTriangle size={28} strokeWidth={1.7} />
          </span>
          <h2>Panel yüklenemedi</h2>
          <p>{error || 'Sunucudan veri alınamadı.'}</p>
          <button type="button" className="cmd-btn" onClick={() => load(false)}>
            <RefreshCw size={15} strokeWidth={2} aria-hidden="true" />
            Tekrar dene
          </button>
        </div>
      </div>
    );
  }

  if (!data) return <DashboardSkeleton />;

  const canViewFinans = Boolean(data.permissions?.can_view_finans);
  const dateLabel = formatTodayLabel(data.context.referans_tarih);

  return (
    <div className="cmd-dash">
      {/* Başlık + Yenile */}
      <header className="cmd-head">
        <div>
          <h1 className="cmd-head__title">{greeting}</h1>
          <p className="cmd-head__sub">{dateLabel} · Kurum genel durumu</p>
        </div>
        <button
          type="button"
          className="cmd-refresh-btn"
          onClick={() => load(true)}
          disabled={refreshing}
          aria-label="Panel verilerini yenile"
        >
          <RefreshCw
            size={15}
            strokeWidth={2}
            className={refreshing ? 'is-spinning' : undefined}
            aria-hidden="true"
          />
          <span>Yenile</span>
        </button>
      </header>

      {/* Satır içi yenileme hatası (eski veri ekranda kalır) */}
      {error && (
        <div className="cmd-inline-error" role="alert">
          <AlertTriangle size={15} strokeWidth={2} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" onClick={() => load(true)}>
            Tekrar dene
          </button>
        </div>
      )}

      {/* 1. Üst Pulse KPI Kartları (finansal rakamlar Finans panelinde) */}
      <CommandKpiGrid kpi={data.komuta.kpi} />

      {/* 2 & 3. Ana Bento Satırı: Dikkat Gerektirenler (5) + Bugün & Bu Hafta (7) */}
      <section className="cmd-bento" aria-label="Operasyon özeti">
        <AttentionFocusCard satirlar={data.komuta.dikkat.satirlar} />
        <AgendaCard ajanda={data.komuta.ajanda} />
      </section>

      {/* 4. Trend Grafikleri */}
      <section
        className={`cmd-charts${canViewFinans ? '' : ' cmd-charts--single'}`}
        aria-label="12 aylık trendler"
      >
        {canViewFinans && <GelirGiderChart data={data.komuta.trendler.gelir_gider_12_ay} />}
        <KayitAkisiChart
          data={data.komuta.trendler.kayit_akisi_12_ay}
          spanFull={!canViewFinans}
        />
      </section>
    </div>
  );
}
