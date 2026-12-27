"use client";

import { useMemo, useState } from "react";
import {
  Activity,
  Calendar,
  Clock,
  Globe,
  KeyRound,
  LogIn,
  LogOut,
  Monitor,
  Pencil,
  Smartphone,
  Tablet,
  Trash2,
  XCircle,
} from "lucide-react";
import { AktiviteLog, PersonelStats } from "../../types";
import { formatDateTime, timeAgo } from "../../utils";

interface AktiviteTabProps {
  aktiviteler: AktiviteLog[];
  stats: PersonelStats;
}

type FilterId = "all" | "LOGIN" | "LOGOUT" | "LOGIN_FAILED" | "PASSWORD" | "ACCOUNT";

const FILTERS: { id: FilterId; label: string }[] = [
  { id: "all", label: "Tümü" },
  { id: "LOGIN", label: "Giriş" },
  { id: "LOGOUT", label: "Çıkış" },
  { id: "LOGIN_FAILED", label: "Başarısız" },
  { id: "PASSWORD", label: "Şifre" },
  { id: "ACCOUNT", label: "Hesap" },
];

const PASSWORD_EYLEMLER = new Set(["PASSWORD_CHANGE", "PASSWORD_RESET"]);
const ACCOUNT_EYLEMLER = new Set([
  "PROFILE_VIEW",
  "PROFILE_UPDATE",
  "DATA_CREATE",
  "DATA_UPDATE",
  "DATA_DELETE",
  "EXPORT",
  "IMPORT",
]);

function getActivityTone(eylem: string) {
  switch (eylem) {
    case "LOGIN":
      return "is-success";
    case "LOGOUT":
      return "is-warning";
    case "LOGIN_FAILED":
    case "DATA_DELETE":
      return "is-danger";
    case "PASSWORD_CHANGE":
    case "PASSWORD_RESET":
      return "is-purple";
    default:
      return "is-info";
  }
}

function getBadgeClass(eylem: string) {
  switch (eylem) {
    case "LOGIN":
      return "is-active";
    case "LOGOUT":
      return "is-warn";
    case "LOGIN_FAILED":
    case "DATA_DELETE":
      return "is-passive";
    case "PASSWORD_CHANGE":
    case "PASSWORD_RESET":
      return "is-purple";
    default:
      return "is-info";
  }
}

function ActivityIcon({ eylem }: { eylem: string }) {
  switch (eylem) {
    case "LOGIN":
      return <LogIn size={15} />;
    case "LOGOUT":
      return <LogOut size={15} />;
    case "LOGIN_FAILED":
      return <XCircle size={15} />;
    case "PASSWORD_CHANGE":
    case "PASSWORD_RESET":
      return <KeyRound size={15} />;
    case "DATA_DELETE":
      return <Trash2 size={15} />;
    case "DATA_CREATE":
    case "DATA_UPDATE":
    case "PROFILE_UPDATE":
      return <Pencil size={15} />;
    default:
      return <Activity size={15} />;
  }
}

function DeviceIcon({ cihaz }: { cihaz?: string }) {
  if (cihaz === "Telefon") return <Smartphone size={12} />;
  if (cihaz === "Tablet") return <Tablet size={12} />;
  return <Monitor size={12} />;
}

export default function AktiviteTab({ aktiviteler, stats }: AktiviteTabProps) {
  const [filter, setFilter] = useState<FilterId>("all");

  const safeStats = {
    toplam_giris: stats?.toplam_giris ?? 0,
    bu_ay_giris: stats?.bu_ay_giris ?? 0,
    bu_hafta_giris: stats?.bu_hafta_giris ?? 0,
    son_giris: stats?.son_giris ?? null,
  };

  const filtered = useMemo(() => {
    return (aktiviteler || []).filter((item) => {
      if (filter === "all") return true;
      if (filter === "PASSWORD") return PASSWORD_EYLEMLER.has(item.eylem);
      if (filter === "ACCOUNT") return ACCOUNT_EYLEMLER.has(item.eylem);
      return item.eylem === filter;
    });
  }, [aktiviteler, filter]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div className="prs-kpi-row">
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-blue" aria-hidden="true">
            <LogIn size={18} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value">{safeStats.toplam_giris}</span>
            <span className="prs-kpi-label">Toplam Giriş</span>
          </div>
        </div>
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-green" aria-hidden="true">
            <Calendar size={18} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value">{safeStats.bu_ay_giris}</span>
            <span className="prs-kpi-label">Bu Ay</span>
          </div>
        </div>
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-purple" aria-hidden="true">
            <Clock size={18} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value">{safeStats.bu_hafta_giris}</span>
            <span className="prs-kpi-label">Bu Hafta</span>
          </div>
        </div>
        <div className="prs-kpi-card">
          <div className="prs-kpi-icon is-amber" aria-hidden="true">
            <Activity size={18} />
          </div>
          <div className="prs-kpi-body">
            <span className="prs-kpi-value is-sm">
              {safeStats.son_giris ? timeAgo(safeStats.son_giris) : "—"}
            </span>
            <span className="prs-kpi-label">Son Giriş</span>
          </div>
        </div>
      </div>

      <div>
        <div className="prsd-section-head">
          <h3>Aktivite Kayıtları</h3>
          <span className="prs-badge is-neutral">{filtered.length} kayıt</span>
        </div>

        <div className="prsd-activity-filters" role="tablist" aria-label="Aktivite filtreleri">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className={`prsd-chip ${filter === item.id ? "is-active" : ""}`}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="prs-state-box" style={{ boxShadow: "none", border: "none", background: "transparent" }}>
            <div className="prs-state-icon" aria-hidden="true">
              <Activity size={24} />
            </div>
            <p>
              {aktiviteler.length === 0
                ? "Henüz aktivite kaydı bulunmuyor."
                : "Seçili filtreye uygun kayıt bulunamadı."}
            </p>
          </div>
        ) : (
          <div className="prsd-activity-list">
            {filtered.map((item) => {
              const cihaz = [item.cihaz, item.isletim_sistemi].filter(Boolean).join(" · ");
              return (
                <div key={item.id} className="prsd-activity-item">
                  <div className={`prsd-activity-icon ${getActivityTone(item.eylem)}`} aria-hidden="true">
                    <ActivityIcon eylem={item.eylem} />
                  </div>
                  <div className="prsd-activity-body">
                    <div className="prsd-activity-top">
                      <span className={`prs-badge ${getBadgeClass(item.eylem)}`}>
                        {item.eylem_display || item.eylem}
                      </span>
                      <span className="prs-hint">{timeAgo(item.created_at)}</span>
                    </div>
                    {item.detay ? <p className="prsd-activity-detail">{item.detay}</p> : null}
                    <div className="prsd-activity-meta">
                      {cihaz ? (
                        <span title={item.user_agent || undefined}>
                          <DeviceIcon cihaz={item.cihaz} />
                          {cihaz}
                        </span>
                      ) : null}
                      {item.ip_adresi ? (
                        <span>
                          <Globe size={12} />
                          {item.ip_adresi}
                        </span>
                      ) : null}
                      <span>
                        <Calendar size={12} />
                        {formatDateTime(item.created_at)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
