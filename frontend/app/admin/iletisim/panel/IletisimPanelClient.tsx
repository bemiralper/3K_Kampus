"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CommunicationPageShell from "@/components/communication/CommunicationPageShell";
import "@/components/communication/communication.css";
import {
  CommunicationDashboardData,
  fetchCommunicationDashboard,
} from "@/lib/communication-api";
import { createCoalescedRefresh } from "@/lib/coalesced-refresh";
import { formatPhone } from "@/lib/phone-format";
import { AgingChart, DonutChart, HoursChart, TrendChart } from "./panel-charts";
import "./iletisim-panel.css";

const DEFAULT_REFRESH_MS = 20_000;
const CONTEXT_STORAGE_KEYS = new Set([
  "3k_active_kurum",
  "3k_active_sube",
  "3k_active_egitim_yili",
]);

function deltaLabel(today: number, yesterday?: number): { text: string; tone: "up" | "down" | "" } {
  if (yesterday == null) return { text: "dünle karşılaştırma yok", tone: "" };
  const diff = today - yesterday;
  if (diff === 0) return { text: "dünle aynı", tone: "" };
  if (diff > 0) return { text: `dünden +${diff.toLocaleString("tr-TR")}`, tone: "up" };
  return { text: `dünden ${diff.toLocaleString("tr-TR")}`, tone: "down" };
}

function coachLabel(row: { coach_name?: string; assigned_coach_id: number }): string {
  return (row.coach_name || "").trim() || `Koç #${row.assigned_coach_id}`;
}

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("tr-TR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString("tr-TR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function minutesLabel(seconds: number | null | undefined): string {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds} sn`;
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${totalMin} dk`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours < 24) return mins ? `${hours} sa ${mins} dk` : `${hours} sa`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours ? `${days} g ${remHours} sa` : `${days} g`;
}

const SHORTCUTS = [
  { href: "/admin/iletisim/sohbetler", label: "Sohbetler", desc: "Gelen kutusu ve SLA kuyruğu" },
  { href: "/admin/iletisim/kampanyalar?view=queue", label: "Mesaj Kuyruğu", desc: "Bekleyen / başarısız gönderimler" },
  { href: "/admin/iletisim/toplu-gonder", label: "Toplu Gönderim", desc: "Duyuru ve kampanya başlat" },
  { href: "/admin/iletisim/sablonlar?tab=auto", label: "Otomatik Bildirimler", desc: "Otomatik olay şablonları" },
];

export default function IletisimPanelClient({ embedded = false }: { embedded?: boolean }) {
  const [data, setData] = useState<CommunicationDashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const reqSeqRef = useRef(0);

  const load = useCallback(async (silent = false) => {
    const seq = ++reqSeqRef.current;
    if (!silent) setRefreshing(true);
    try {
      const next = await fetchCommunicationDashboard();
      if (seq !== reqSeqRef.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (seq !== reqSeqRef.current) return;
      if (!silent) {
        setError(e instanceof Error ? e.message : "Yüklenemedi");
      }
    } finally {
      if (seq === reqSeqRef.current && !silent) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, DEFAULT_REFRESH_MS);
    const onSseRefresh = createCoalescedRefresh(() => {
      if (document.visibilityState === "visible") void load(true);
    }, 2000);
    const onContext = () => void load(true);
    const onStorage = (event: StorageEvent) => {
      if (!event.key || CONTEXT_STORAGE_KEYS.has(event.key)) {
        void load(true);
      }
    };
    window.addEventListener("lms:notifications-refresh", onSseRefresh);
    window.addEventListener("storage", onStorage);
    window.addEventListener("3k-context-changed", onContext);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("lms:notifications-refresh", onSseRefresh);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("3k-context-changed", onContext);
      onSseRefresh.cancel();
    };
  }, [load]);

  const inboundDelta = deltaLabel(data?.daily_inbound ?? 0, data?.yesterday_inbound);
  const outboundDelta = deltaLabel(data?.daily_outbound ?? 0, data?.yesterday_outbound);
  const coachLoadMax = useMemo(
    () => Math.max(1, ...(data?.by_coach_active || []).map((row) => row.count)),
    [data],
  );
  const replyMax = useMemo(
    () => Math.max(1, ...(data?.by_coach_reply_time || []).map((row) => row.avg_reply_seconds || 0)),
    [data],
  );

  const failedLive = data?.queue?.failed || 0;
  const failedArchive = data?.queue?.failed_archive || 0;
  const recentFailuresHref =
    failedLive === 0 && failedArchive > 0
      ? "/admin/iletisim/kampanyalar?view=queue&status=FAILED&scope=archive"
      : "/admin/iletisim/kampanyalar?view=queue&status=FAILED";

  const content = (
    <>
      {embedded && (
        <div className="comm-dash-refresh" style={{ justifyContent: "flex-end", marginBottom: 12 }}>
          <span className="ipanel-live">
            <i aria-hidden="true" className={`ipanel-dot${refreshing ? " is-busy" : ""}`} />
            {data?.generated_at
              ? `Canlı · ${formatClock(data.generated_at)}`
              : refreshing ? "Yenileniyor…" : "20 sn"}
          </span>
          <button
            type="button"
            className="comm-btn-secondary"
            onClick={() => void load()}
            disabled={refreshing}
          >
            Yenile
          </button>
        </div>
      )}

      {error && (
        <div className="comm-alert comm-alert-danger" role="alert">
          {error}
        </div>
      )}

      {!data && !error && (
        <div className="ipanel" role="status" aria-busy="true" aria-label="Özet verileri yükleniyor">
          <div className="ipanel-kpis">
            {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="ipanel-skel" />)}
          </div>
        </div>
      )}

      {data && (
        <div className="ipanel">
          {(data.worker_health || []).length > 0 && (
            <div className="ipanel-workers" role="status" aria-label="Arka plan işçi sağlığı">
              {data.worker_health!.map((w) => {
                const ageLabel =
                  w.age_seconds == null
                    ? "henüz kayıt yok"
                    : w.age_seconds < 60
                      ? `${w.age_seconds} sn önce`
                      : w.age_seconds < 3600
                        ? `${Math.round(w.age_seconds / 60)} dk önce`
                        : `${Math.round(w.age_seconds / 3600)} sa önce`;
                const tooltip = w.error
                  ? w.error
                  : w.last_run_at
                    ? `Son çalışma: ${formatWhen(w.last_run_at)}`
                    : "İşçi henüz çalışma kaydı bırakmadı.";
                return (
                  <span
                    key={w.key}
                    className={`ipanel-worker-pill is-${w.status}`}
                    title={tooltip}
                  >
                    <i aria-hidden="true" className="ipanel-worker-dot" />
                    <span>{w.label}</span>
                    <span className="ipanel-worker-age">· {ageLabel}</span>
                  </span>
                );
              })}
            </div>
          )}

          {(data.alerts || []).length > 0 && (
            <div className="ipanel-alerts">
              {data.alerts!.map((alert) => (
                <Link
                  key={alert.key}
                  href={alert.href || "/admin/iletisim/sohbetler"}
                  className={`ipanel-alert ${alert.tone}`}
                >
                  {alert.label}
                </Link>
              ))}
            </div>
          )}

          <div className="ipanel-kpis">
            <Link href="/admin/iletisim/sohbetler" className="ipanel-kpi" style={{ "--kpi-accent": "#0262a7" } as never}>
              <div className="ipanel-kpi-label">Aktif sohbet</div>
              <div className="ipanel-kpi-value">{data.active_conversations.toLocaleString("tr-TR")}</div>
              <div className="ipanel-kpi-meta">{(data.unassigned_active || 0).toLocaleString("tr-TR")} atamasız</div>
            </Link>
            <Link href="/admin/iletisim/sohbetler" className="ipanel-kpi" style={{ "--kpi-accent": "#f59e0b" } as never}>
              <div className="ipanel-kpi-label">Bekleyen</div>
              <div className="ipanel-kpi-value">{data.waiting_conversations.toLocaleString("tr-TR")}</div>
              <div className="ipanel-kpi-meta">{data.unanswered_messages.toLocaleString("tr-TR")} cevapsız</div>
            </Link>
            <Link href="/admin/iletisim/sohbetler" className="ipanel-kpi" style={{ "--kpi-accent": "#be123c" } as never}>
              <div className="ipanel-kpi-label">SLA ihlali</div>
              <div className="ipanel-kpi-value">{data.sla_breaches.toLocaleString("tr-TR")}</div>
              <div className={`ipanel-kpi-meta${data.sla_breaches ? " hot" : ""}`}>30 dk cevap yoksa destek</div>
            </Link>
            <div className="ipanel-kpi" style={{ "--kpi-accent": "#0ea5e9" } as never}>
              <div className="ipanel-kpi-label">Bugün gelen</div>
              <div className="ipanel-kpi-value">{data.daily_inbound.toLocaleString("tr-TR")}</div>
              <div className={`ipanel-kpi-meta ${inboundDelta.tone}`}>{inboundDelta.text}</div>
            </div>
            <div className="ipanel-kpi" style={{ "--kpi-accent": "#10b981" } as never}>
              <div className="ipanel-kpi-label">Bugün giden</div>
              <div className="ipanel-kpi-value">{data.daily_outbound.toLocaleString("tr-TR")}</div>
              <div className={`ipanel-kpi-meta ${outboundDelta.tone}`}>{outboundDelta.text}</div>
            </div>
            <Link
              href="/admin/iletisim/kampanyalar?view=queue"
              className="ipanel-kpi"
              style={{ "--kpi-accent": "#0f766e" } as never}
            >
              <div className="ipanel-kpi-label">Kuyruk / hata</div>
              <div className="ipanel-kpi-value">
                {((data.queue?.pending || 0) + (data.queue?.sending || 0)).toLocaleString("tr-TR")}
              </div>
              <div className={`ipanel-kpi-meta${data.today_failed || failedLive ? " hot" : ""}`}>
                {(data.today_failed || 0).toLocaleString("tr-TR")} başarısız · {failedLive.toLocaleString("tr-TR")} kuyruk hatası
                {failedArchive > 0 ? ` · ${failedArchive.toLocaleString("tr-TR")} arşiv` : ""}
              </div>
            </Link>
          </div>

          {(data.by_status || []).length > 0 && (
            <div className="ipanel-alerts">
              {data.by_status!.map((row) => (
                <span key={row.key} className="ipanel-alert info">
                  {row.label}: {row.count.toLocaleString("tr-TR")}
                </span>
              ))}
            </div>
          )}

          <div className="ipanel-shortcuts">
            {SHORTCUTS.map((item) => (
              <Link key={item.href} href={item.href} className="ipanel-shortcut">
                <strong>{item.label}</strong>
                <span>{item.desc}</span>
              </Link>
            ))}
          </div>

          <div className="ipanel-grid">
            <section className="ipanel-card">
              <div className="ipanel-card-head">
                <div>
                  <h2>14 günlük trafik</h2>
                  <p>Gelen, giden ve başarısız gönderimler</p>
                </div>
              </div>
              <TrendChart data={data.daily_trend || []} />
            </section>
            <section className="ipanel-card">
              <div className="ipanel-card-head">
                <div>
                  <h2>Yoğun saatler</h2>
                  <p>Son 7 gün gelen mesajlar</p>
                </div>
              </div>
              <HoursChart data={data.busy_hours || []} />
            </section>
          </div>

          <div className="ipanel-grid-3">
            <section className="ipanel-card">
              <div className="ipanel-card-head">
                <div>
                  <h2>Departman</h2>
                  <p>Aktif sohbet kırılımı</p>
                </div>
              </div>
              <DonutChart data={data.by_department || []} emptyText="Aktif sohbet yok" centerLabel="sohbet" />
            </section>
            <section className="ipanel-card">
              <div className="ipanel-card-head">
                <div>
                  <h2>Bugünkü teslimat</h2>
                  <p>Giden mesaj durumları</p>
                </div>
                <Link href="/admin/iletisim/kampanyalar?view=queue" className="ipanel-link">Kuyruk</Link>
              </div>
              <DonutChart data={data.today_delivery || []} emptyText="Bugün giden mesaj yok" centerLabel="mesaj" />
            </section>
            <section className="ipanel-card">
              <div className="ipanel-card-head">
                <div>
                  <h2>Cevapsız bekleme</h2>
                  <p>İlk cevapsızdan bu yana</p>
                </div>
              </div>
              <AgingChart data={data.sla_aging || []} />
            </section>
          </div>

          <div className="ipanel-grid">
            <section className="ipanel-card">
              <div className="ipanel-card-head">
                <div>
                  <h2>Koç yükü ve cevap süresi</h2>
                  <p>Atanmış aktif sohbet ve ortalama yanıt</p>
                </div>
              </div>
              {(data.by_coach_active || []).length === 0 ? (
                <div className="ipanel-empty">
                  {data.active_conversations === 0
                    ? "Aktif sohbet yok."
                    : `${(data.unassigned_active || 0).toLocaleString("tr-TR")} aktif sohbet var, henüz koça atanmamış.`}
                </div>
              ) : (
                <div className="ipanel-rank">
                  {data.by_coach_active.map((row) => {
                    const reply = (data.by_coach_reply_time || []).find(
                      (item) => item.assigned_coach_id === row.assigned_coach_id,
                    );
                    const pct = Math.round((row.count / coachLoadMax) * 100);
                    return (
                      <div key={row.assigned_coach_id} className="ipanel-rank-row">
                        <div className="ipanel-rank-name">{coachLabel(row)}</div>
                        <div className="ipanel-rank-val">
                          {row.count.toLocaleString("tr-TR")} sohbet · {minutesLabel(reply?.avg_reply_seconds)}
                        </div>
                        <div
                          className="ipanel-bar"
                          role="progressbar"
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`${coachLabel(row)} aktif sohbet yoğunluğu`}
                        >
                          <span style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {(data.by_coach_reply_time || []).length > 0 && (data.by_coach_active || []).length === 0 && (
                <div className="ipanel-rank" style={{ marginTop: 12 }}>
                  {(data.by_coach_reply_time || []).map((row) => {
                    const pct = Math.round(((row.avg_reply_seconds || 0) / replyMax) * 100);
                    return (
                      <div key={row.assigned_coach_id} className="ipanel-rank-row">
                        <div className="ipanel-rank-name">{coachLabel(row)}</div>
                        <div className="ipanel-rank-val">{minutesLabel(row.avg_reply_seconds)}</div>
                        <div
                          className="ipanel-bar"
                          role="progressbar"
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`${coachLabel(row)} ortalama yanıt süresi`}
                        >
                          <span style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="ipanel-card">
              <div className="ipanel-card-head">
                <div>
                  <h2>Son başarısız gönderimler</h2>
                  <p>Meta / kuyruk hataları anlık görünür</p>
                </div>
                <Link href={recentFailuresHref} className="ipanel-link">Tümü</Link>
              </div>
              {(data.recent_failures || []).length === 0 ? (
                <div className="ipanel-empty">Son dönemde başarısız gönderim yok</div>
              ) : (
                <div className="ipanel-fail">
                  {data.recent_failures!.map((item) => {
                    const contact =
                      item.contact_name
                      || (item.contact_phone ? formatPhone(item.contact_phone) : "")
                      || "Alıcı";
                    return (
                      <div key={item.id} className="ipanel-fail-item">
                        <strong>{contact} · {item.source_label}</strong>
                        <span>{item.reason}</span>
                        <em>{formatWhen(item.at)}</em>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          <div className="ipanel-grid">
            <section className="ipanel-card">
              <div className="ipanel-card-head">
                <div>
                  <h2>WhatsApp hatları</h2>
                  <p>Bugünkü giden hacim ve hat durumu</p>
                </div>
                <Link href="/admin/iletisim/whatsapp-hesaplari" className="ipanel-link">Hesaplar</Link>
              </div>
              {(data.accounts || []).length === 0 ? (
                <div className="ipanel-empty">Tanımlı WhatsApp hesabı yok</div>
              ) : (
                <div className="ipanel-accounts">
                  {data.accounts!.map((acc) => {
                    const phoneLabel = acc.display_phone ? formatPhone(acc.display_phone) : acc.department_label;
                    return (
                      <div key={acc.id} className="ipanel-account">
                        <div>
                          <b>{acc.name}</b>
                          <small>{phoneLabel} · bugün {acc.today_outbound.toLocaleString("tr-TR")}</small>
                        </div>
                        <span className={`ipanel-pill ${acc.is_active ? "on" : "off"}`}>
                          {acc.is_active ? "Aktif" : "Pasif"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="ipanel-card">
              <div className="ipanel-card-head">
                <div>
                  <h2>Kaynak ve kişi tipi</h2>
                  <p>Son 7 gün giden + aktif sohbet kişileri</p>
                </div>
                <Link href="/admin/iletisim/kampanyalar" className="ipanel-link">
                  {(data.campaigns?.active || 0).toLocaleString("tr-TR")} aktif kampanya
                </Link>
              </div>
              <DonutChart data={data.by_source || []} emptyText="Modül kaynağı yok" centerLabel="giden" />
              {(data.by_contact_type || []).length > 0 && (
                <ul className="ipanel-legend" style={{ marginTop: 16 }}>
                  {data.by_contact_type!.map((row) => (
                    <li key={row.key}>
                      {row.label}: <strong>{row.count.toLocaleString("tr-TR")}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );

  if (embedded) return content;

  return (
    <CommunicationPageShell
      title="İletişim Paneli"
      subtitle="Canlı sohbet, gönderim sağlığı ve hat performansı"
      maxWidth="full"
      actions={
        <div className="comm-dash-refresh">
          <span className="ipanel-live">
            <i aria-hidden="true" className={`ipanel-dot${refreshing ? " is-busy" : ""}`} />
            {data?.generated_at
              ? `Canlı · ${formatClock(data.generated_at)}`
              : refreshing ? "Yenileniyor…" : "20 sn"}
          </span>
          <button
            type="button"
            className="comm-btn-secondary"
            onClick={() => void load()}
            disabled={refreshing}
          >
            Yenile
          </button>
        </div>
      }
    >
      {content}
    </CommunicationPageShell>
  );
}
