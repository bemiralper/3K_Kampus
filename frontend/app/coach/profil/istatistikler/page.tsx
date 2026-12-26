"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Inbox,
  ListChecks,
  MessageSquare,
  Sparkles,
  UserCheck,
  Users,
  XCircle,
} from "lucide-react";
import CoachProfilNav from "@/components/coach/CoachProfilNav";
import { fetchCoachMeStats, type CoachSelfStats } from "@/lib/coach-profile-api";
import "./istatistikler.css";

type Tone = "blue" | "green" | "amber" | "rose" | "slate";

function RingCard({
  pct,
  label,
  sub,
  tone,
}: {
  pct: number;
  label: string;
  sub: string;
  tone: "blue" | "green" | "amber";
}) {
  const safe = Math.max(0, Math.min(100, Math.round(pct)));
  const r = 26;
  const c = 2 * Math.PI * r;
  const offset = c - (safe / 100) * c;
  return (
    <div className="cstats-ring-card">
      <div className="cstats-ring-box" aria-hidden>
        <svg viewBox="0 0 66 66" className="cstats-ring-svg">
          <circle cx="33" cy="33" r={r} className="cstats-ring-track" />
          <circle
            cx="33"
            cy="33"
            r={r}
            className={`cstats-ring-fill is-${tone}`}
            strokeDasharray={c}
            strokeDashoffset={offset}
          />
        </svg>
        <span className="cstats-ring-val">%{safe}</span>
      </div>
      <div className="cstats-ring-meta">
        <span>{label}</span>
        <small>{sub}</small>
      </div>
    </div>
  );
}

function Tile({
  value,
  label,
  href,
  tone,
  icon,
}: {
  value: number;
  label: string;
  href?: string;
  tone: Tone;
  icon: ReactNode;
}) {
  const content = (
    <>
      <span className={`cstats-tile-icon is-${tone}`}>{icon}</span>
      <span className="cstats-tile-body">
        <span>{label}</span>
        <strong>{value}</strong>
      </span>
      {href && <ChevronRight size={15} className="cstats-tile-arrow" aria-hidden />}
    </>
  );
  if (!href) return <div className="cstats-tile">{content}</div>;
  return (
    <Link href={href} className="cstats-tile is-link">
      {content}
    </Link>
  );
}

export default function CoachIstatistiklerPage() {
  const [stats, setStats] = useState<CoachSelfStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCoachMeStats()
      .then((res) => {
        if (res.success && res.data) {
          setStats(res.data);
        } else {
          setError(res.error || "İstatistikler yüklenemedi.");
        }
      })
      .catch(() => setError("İstatistikler yüklenemedi."))
      .finally(() => setLoading(false));
  }, []);

  const derived = useMemo(() => {
    if (!stats) return null;
    const { ogrenciler, odevler, gorusmeler, gorevler } = stats;
    const capPct =
      ogrenciler.kapasite > 0 ? (ogrenciler.aktif_ogrenci / ogrenciler.kapasite) * 100 : 0;
    const hwTotal = Math.max(
      1,
      odevler.tamamlanan + odevler.devam_eden + odevler.geciken,
    );
    const hwDonePct = odevler.verilen.toplam > 0
      ? (odevler.tamamlanan / odevler.verilen.toplam) * 100
      : 0;
    const hwBarDone = (odevler.tamamlanan / hwTotal) * 100;
    const hwBarProg = (odevler.devam_eden / hwTotal) * 100;
    const hwBarOver = (odevler.geciken / hwTotal) * 100;

    const taskDenom = gorevler.tamamlanan + gorevler.bekleyen + gorevler.geciken + gorevler.tamamlanamayan;
    const taskPct = taskDenom > 0 ? (gorevler.tamamlanan / taskDenom) * 100 : 0;

    const totalMeetings = gorusmeler.ogrenci.toplam + gorusmeler.veli.toplam;
    const weekMeetings = gorusmeler.ogrenci.bu_hafta + gorusmeler.veli.bu_hafta;

    let headline = "Güçlü bir takip temposu yakaladın.";
    let detail = "Aşağıda öğrenci kapasitesi, ödev tamamlama, görüşme ve görev performansının anlık özeti yer alıyor.";
    if (hwDonePct >= 85 && odevler.geciken <= 2) {
      headline = `Ödev tamamlama oranın %${Math.round(hwDonePct)} — harika gidiyorsun!`;
      detail =
        ogrenciler.odev_takibi > 0
          ? `Toplam ${odevler.tamamlanan} ödev tamamlandı. Şimdi ${ogrenciler.odev_takibi} takip bekleyen öğrenciye odaklanmak fark yaratır.`
          : `Toplam ${odevler.tamamlanan} ödev tamamlandı ve geciken işler kontrol altında.`;
    } else if (odevler.geciken > 0) {
      headline = `Öncelikli odak: ${odevler.geciken} geciken ödev kontrolü`;
      detail = `Toplam ${odevler.tamamlanan} ödev tamamlandı (%${Math.round(hwDonePct)}). Gecikenleri kapattığında oranın hızla yükselecek.`;
    }

    return {
      capPct,
      hwDonePct,
      hwBarDone,
      hwBarProg,
      hwBarOver,
      taskPct,
      totalMeetings,
      weekMeetings,
      headline,
      detail,
    };
  }, [stats]);

  if (loading) {
    return (
      <div className="cstats-page">
        <CoachProfilNav />
        <div className="cstats-skeleton" style={{ height: 120 }} />
        <div className="cstats-grid">
          <div className="cstats-skeleton" style={{ height: 220 }} />
          <div className="cstats-skeleton" style={{ height: 220 }} />
          <div className="cstats-skeleton" style={{ height: 220 }} />
          <div className="cstats-skeleton" style={{ height: 220 }} />
        </div>
      </div>
    );
  }

  if (!stats || !derived) {
    return (
      <div className="cstats-page">
        <CoachProfilNav />
        <div className="cstats-error" role="alert">
          <span>{error || "Veri bulunamadı."}</span>
        </div>
      </div>
    );
  }

  const { ogrenciler, odevler, gorusmeler, gorevler } = stats;

  return (
    <div className="cstats-page">
      <CoachProfilNav />

      {/* ─── Üst Hero: 3 Performans Halkası ─── */}
      <section className="cstats-hero" aria-label="Genel performans özeti">
        <div className="cstats-hero-copy">
          <span className="cstats-eyebrow">
            <Sparkles size={14} strokeWidth={2.2} aria-hidden />
            <span>Koçluk Performans Özeti</span>
          </span>
          <h2>{derived.headline}</h2>
          <p>{derived.detail}</p>
        </div>

        <div className="cstats-rings">
          <RingCard
            pct={derived.hwDonePct}
            label="Ödev Başarısı"
            sub={`${odevler.tamamlanan}/${odevler.verilen.toplam}`}
            tone="green"
          />
          <RingCard
            pct={derived.capPct}
            label="Kapasite Doluluğu"
            sub={`${ogrenciler.aktif_ogrenci}/${ogrenciler.kapasite}`}
            tone="blue"
          />
          <RingCard
            pct={derived.taskPct}
            label="Görev Başarısı"
            sub={`${gorevler.tamamlanan} tamamlandı`}
            tone="amber"
          />
        </div>
      </section>

      {/* ─── 2×2 Bento Paneller ─── */}
      <div className="cstats-grid">
        {/* 1. Öğrencilerim */}
        <section className="cstats-panel">
          <div className="cstats-panel-head">
            <h3 className="cstats-panel-title">
              <Users size={17} strokeWidth={2} aria-hidden />
              <span>Öğrencilerim</span>
            </h3>
            <Link href="/coach/ogrenciler" className="cstats-link">
              <span>Listeyi Aç</span>
              <ArrowUpRight size={14} aria-hidden />
            </Link>
          </div>

          <div className="cstats-stack-wrap">
            <div className="cstats-stack-bar" aria-label="Kapasite doluluğu">
              <div
                className="cstats-stack-seg is-blue"
                style={{ width: `${Math.min(100, derived.capPct)}%` }}
              />
            </div>
            <div className="cstats-legend">
              <span>
                <i className="is-blue" /> {ogrenciler.aktif_ogrenci} aktif / {ogrenciler.kapasite} kapasite
              </span>
              <span>
                <i className="is-green" /> {ogrenciler.bos_kapasite} boş yer
              </span>
            </div>
          </div>

          <div className="cstats-tiles">
            <Tile
              value={ogrenciler.aktif_ogrenci}
              label="Aktif öğrenci"
              tone="blue"
              icon={<Users size={17} strokeWidth={2} />}
            />
            <Tile
              value={ogrenciler.bos_kapasite}
              label="Boş kapasite"
              tone="green"
              icon={<UserCheck size={17} strokeWidth={2} />}
            />
            <Tile
              value={ogrenciler.riskli_ogrenci}
              label="Riskli öğrenci"
              tone="rose"
              href="/coach/ogrenciler?filter=risk"
              icon={<AlertTriangle size={17} strokeWidth={2} />}
            />
            <Tile
              value={ogrenciler.odev_takibi}
              label="Ödev takibi"
              tone="amber"
              href="/coach/ogrenciler?filter=needs_meeting"
              icon={<BookOpen size={17} strokeWidth={2} />}
            />
          </div>
        </section>

        {/* 2. Ödevlerim */}
        <section className="cstats-panel">
          <div className="cstats-panel-head">
            <h3 className="cstats-panel-title">
              <BookOpen size={17} strokeWidth={2} aria-hidden />
              <span>Ödevlerim</span>
            </h3>
            <Link href="/coach/odev/kontrol" className="cstats-link">
              <span>Ödev Kontrol</span>
              <ArrowUpRight size={14} aria-hidden />
            </Link>
          </div>

          <div className="cstats-stack-wrap">
            <div className="cstats-stack-bar" aria-label="Ödev dağılımı">
              <div className="cstats-stack-seg is-green" style={{ width: `${derived.hwBarDone}%` }} />
              <div className="cstats-stack-seg is-blue" style={{ width: `${derived.hwBarProg}%` }} />
              <div className="cstats-stack-seg is-rose" style={{ width: `${derived.hwBarOver}%` }} />
            </div>
            <div className="cstats-legend">
              <span><i className="is-green" /> Tamamlanan ({odevler.tamamlanan})</span>
              <span><i className="is-blue" /> Devam ({odevler.devam_eden})</span>
              <span><i className="is-rose" /> Geciken ({odevler.geciken})</span>
            </div>
          </div>

          <div className="cstats-tiles">
            <Tile
              value={odevler.verilen.toplam}
              label="Verilen toplam"
              tone="blue"
              icon={<BookOpen size={17} strokeWidth={2} />}
            />
            <Tile
              value={odevler.tamamlanan}
              label="Tamamlanan"
              tone="green"
              icon={<CheckCircle2 size={17} strokeWidth={2} />}
            />
            <Tile
              value={odevler.geciken}
              label="Geciken"
              tone="rose"
              href="/coach/odev/kontrol?status=OVERDUE"
              icon={<AlertTriangle size={17} strokeWidth={2} />}
            />
            <Tile
              value={odevler.bekleyen_kontrol}
              label="Bugün kontrol"
              tone="amber"
              href="/coach/odev/kontrol?due_today=1"
              icon={<Calendar size={17} strokeWidth={2} />}
            />
          </div>

          <div className="cstats-splits">
            <div className="cstats-split">
              <span>Bu hafta verilen</span>
              <strong>{odevler.verilen.bu_hafta}</strong>
            </div>
            <div className="cstats-split">
              <span>Bu ay verilen</span>
              <strong>{odevler.verilen.bu_ay}</strong>
            </div>
          </div>
        </section>

        {/* 3. Görüşmelerim */}
        <section className="cstats-panel">
          <div className="cstats-panel-head">
            <h3 className="cstats-panel-title">
              <MessageSquare size={17} strokeWidth={2} aria-hidden />
              <span>Görüşmelerim</span>
            </h3>
            <Link href="/coach/gorusmeler" className="cstats-link">
              <span>Görüşmelere Git</span>
              <ArrowUpRight size={14} aria-hidden />
            </Link>
          </div>

          <div className="cstats-tiles">
            <Tile
              value={gorusmeler.ogrenci.toplam}
              label="Öğrenci toplam"
              tone="blue"
              icon={<Users size={17} strokeWidth={2} />}
            />
            <Tile
              value={gorusmeler.veli.toplam}
              label="Veli toplam"
              tone="slate"
              icon={<MessageSquare size={17} strokeWidth={2} />}
            />
            <Tile
              value={gorusmeler.tamamlanan_toplam}
              label="Tamamlanan"
              tone="green"
              icon={<CheckCircle2 size={17} strokeWidth={2} />}
            />
            <Tile
              value={gorusmeler.bugun_planli}
              label="Bugün planlı"
              tone="amber"
              href="/coach/gorusmeler"
              icon={<Calendar size={17} strokeWidth={2} />}
            />
          </div>

          <div className="cstats-splits">
            <div className="cstats-split">
              <span>Öğrenci · bu hafta</span>
              <strong>{gorusmeler.ogrenci.bu_hafta}</strong>
            </div>
            <div className="cstats-split">
              <span>Öğrenci · bu ay</span>
              <strong>{gorusmeler.ogrenci.bu_ay}</strong>
            </div>
            <div className="cstats-split">
              <span>Veli · bu hafta</span>
              <strong>{gorusmeler.veli.bu_hafta}</strong>
            </div>
            <div className="cstats-split">
              <span>Veli · bu ay</span>
              <strong>{gorusmeler.veli.bu_ay}</strong>
            </div>
          </div>

          {derived.totalMeetings === 0 && (
            <div className="cstats-cta-note">
              <span>Henüz kayıtlı görüşme yok. İlk görüşmeni planlayarak takip ivmeni başlat!</span>
              <Link href="/coach/gorusmeler" className="cstats-link">
                <span>Görüşme Planla</span>
                <ArrowUpRight size={14} aria-hidden />
              </Link>
            </div>
          )}
        </section>

        {/* 4. Görevlerim */}
        <section className="cstats-panel">
          <div className="cstats-panel-head">
            <h3 className="cstats-panel-title">
              <ListChecks size={17} strokeWidth={2} aria-hidden />
              <span>Görevlerim</span>
            </h3>
            <Link href="/coach/gorevler" className="cstats-link">
              <span>Görevleri Aç</span>
              <ArrowUpRight size={14} aria-hidden />
            </Link>
          </div>

          <div className="cstats-tiles">
            <Tile
              value={gorevler.bekleyen}
              label="Bekleyen"
              tone="blue"
              href="/coach/gorevler"
              icon={<Inbox size={17} strokeWidth={2} />}
            />
            <Tile
              value={gorevler.bugun}
              label="Bugün"
              tone="amber"
              href="/coach/gorevler"
              icon={<Clock size={17} strokeWidth={2} />}
            />
            <Tile
              value={gorevler.geciken}
              label="Geciken"
              tone="rose"
              href="/coach/gorevler?tab=geciken"
              icon={<AlertTriangle size={17} strokeWidth={2} />}
            />
            <Tile
              value={gorevler.tamamlanan}
              label="Tamamlanan"
              tone="green"
              icon={<CheckCircle2 size={17} strokeWidth={2} />}
            />
            <Tile
              value={gorevler.tamamlanamayan}
              label="Tamamlanamayan"
              tone="slate"
              icon={<XCircle size={17} strokeWidth={2} />}
            />
          </div>
        </section>
      </div>
    </div>
  );
}
