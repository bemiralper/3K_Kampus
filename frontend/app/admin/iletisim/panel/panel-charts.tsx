"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { CommunicationDashboardCount } from "@/lib/communication-api";

const PANEL_COLORS = ["#0262a7", "#0ea5e9", "#10b981", "#f59e0b", "#0f766e", "#ef4444", "#14b8a6", "#64748b"];

function Tip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number; color?: string; fill?: string }[];
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div
      style={{
        background: "#0f172a",
        color: "#f8fafc",
        border: "1px solid rgba(148, 163, 184, 0.3)",
        boxShadow: "0 10px 24px rgba(2, 6, 23, 0.35)",
        borderRadius: 10,
        padding: "8px 10px",
        fontSize: 12,
        minWidth: 140,
      }}
    >
      {label !== undefined && label !== "" && (
        <div style={{ color: "#cbd5e1", marginBottom: 4 }}>{label}</div>
      )}
      {payload.map((row) => (
        <div key={row.name} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
          <span>{row.name}</span>
          <strong>{Number(row.value || 0).toLocaleString("tr-TR")}</strong>
        </div>
      ))}
    </div>
  );
}

export function TrendChart({
  data,
}: {
  data: Array<{ label: string; inbound: number; outbound: number; failed: number }>;
}) {
  if (!data.length) return <div className="ipanel-empty">Son 14 günde mesaj yok</div>;
  const totalIn = data.reduce((s, r) => s + (r.inbound || 0), 0);
  const totalOut = data.reduce((s, r) => s + (r.outbound || 0), 0);
  const totalFail = data.reduce((s, r) => s + (r.failed || 0), 0);
  return (
    <div
      role="img"
      aria-label={`14 günlük mesaj trafiği: ${totalIn.toLocaleString("tr-TR")} gelen, ${totalOut.toLocaleString("tr-TR")} giden, ${totalFail.toLocaleString("tr-TR")} başarısız`}
    >
      <ResponsiveContainer width="100%" height={230}>
        <AreaChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="ipIn" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#0262a7" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#0262a7" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="ipOut" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#10b981" stopOpacity={0.22} />
              <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--ip-grid, #eef2f7)" vertical={false} />
          <XAxis
            dataKey="label"
            interval="preserveStartEnd"
            minTickGap={18}
            tick={{ fontSize: 11, fill: "var(--ip-muted, #64748b)" }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis tick={{ fontSize: 11, fill: "var(--ip-muted, #64748b)" }} axisLine={false} tickLine={false} width={32} allowDecimals={false} />
          <Tooltip content={<Tip />} />
          <Area type="monotone" dataKey="inbound" name="Gelen" stroke="#0262a7" fill="url(#ipIn)" strokeWidth={2} isAnimationActive={false} />
          <Area type="monotone" dataKey="outbound" name="Giden" stroke="#10b981" fill="url(#ipOut)" strokeWidth={2} isAnimationActive={false} />
          <Area type="monotone" dataKey="failed" name="Başarısız" stroke="#ef4444" fill="transparent" strokeWidth={1.5} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
      <ul className="ipanel-legend" style={{ marginTop: 8 }}>
        <li><i aria-hidden="true" style={{ background: "#0262a7" }} />Gelen · {totalIn.toLocaleString("tr-TR")}</li>
        <li><i aria-hidden="true" style={{ background: "#10b981" }} />Giden · {totalOut.toLocaleString("tr-TR")}</li>
        <li><i aria-hidden="true" style={{ background: "#ef4444" }} />Başarısız · {totalFail.toLocaleString("tr-TR")}</li>
      </ul>
    </div>
  );
}

export function HoursChart({ data }: { data: Array<{ hour: number; count: number }> }) {
  const rows = data.map((row) => ({
    ...row,
    label: `${String(row.hour).padStart(2, "0")}:00`,
  }));
  const total = rows.reduce((s, r) => s + (r.count || 0), 0);
  if (total === 0) {
    return <div className="ipanel-empty">Son 7 günde gelen mesaj yok</div>;
  }
  return (
    <div role="img" aria-label={`Son 7 günde yoğun saatlere göre ${total.toLocaleString("tr-TR")} gelen mesaj`}>
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--ip-grid, #eef2f7)" vertical={false} />
          <XAxis dataKey="label" interval={3} tick={{ fontSize: 10, fill: "var(--ip-muted, #64748b)" }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: "var(--ip-muted, #64748b)" }} axisLine={false} tickLine={false} width={28} allowDecimals={false} />
          <Tooltip content={<Tip />} />
          <Bar dataKey="count" name="Gelen" radius={[5, 5, 0, 0]} fill="#0ea5e9" isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DonutChart({
  data,
  emptyText,
  centerLabel,
}: {
  data: CommunicationDashboardCount[];
  emptyText: string;
  centerLabel: string;
}) {
  const rows = data.filter((row) => row.count > 0);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  if (!rows.length) return <div className="ipanel-empty">{emptyText}</div>;
  const summary = rows.map((r) => `${r.label}: ${r.count.toLocaleString("tr-TR")}`).join(", ");
  return (
    <div role="img" aria-label={`${total.toLocaleString("tr-TR")} ${centerLabel} — ${summary}`}>
      <div style={{ height: 180, position: "relative" }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={rows}
              dataKey="count"
              nameKey="label"
              cx="50%"
              cy="50%"
              innerRadius="62%"
              outerRadius="90%"
              paddingAngle={rows.length > 1 ? 2 : 0}
              stroke="none"
              isAnimationActive={false}
            >
              {rows.map((row, i) => (
                <Cell key={row.key} fill={PANEL_COLORS[i % PANEL_COLORS.length]} />
              ))}
            </Pie>
            <Tooltip content={<Tip />} />
          </PieChart>
        </ResponsiveContainer>
        <div
          style={{
            position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none",
          }}
        >
          <div style={{ textAlign: "center" }}>
            <strong style={{ display: "block", fontSize: 20, color: "var(--ip-ink, #0f172a)" }}>
              {total.toLocaleString("tr-TR")}
            </strong>
            <span style={{ fontSize: 11, color: "var(--ip-muted, #64748b)" }}>{centerLabel}</span>
          </div>
        </div>
      </div>
      <ul className="ipanel-legend">
        {rows.map((row, i) => (
          <li key={row.key}>
            <i aria-hidden="true" style={{ background: PANEL_COLORS[i % PANEL_COLORS.length] }} />
            {row.label} · {row.count.toLocaleString("tr-TR")}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AgingChart({ data }: { data: CommunicationDashboardCount[] }) {
  const total = data.reduce((s, r) => s + (r.count || 0), 0);
  if (total === 0) {
    return <div className="ipanel-empty">Cevapsız sohbet yok</div>;
  }
  const summary = data.map((r) => `${r.label}: ${r.count.toLocaleString("tr-TR")}`).join(", ");
  return (
    <div role="img" aria-label={`Cevapsız bekleme dağılımı — ${summary}`}>
      <ResponsiveContainer width="100%" height={180}>
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 36, left: 4, bottom: 0 }}>
          <XAxis type="number" hide />
          <YAxis
            type="category"
            dataKey="label"
            width={78}
            tick={{ fontSize: 12, fill: "var(--ip-muted, #475569)" }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip content={<Tip />} />
          <Bar dataKey="count" name="Sohbet" radius={[0, 6, 6, 0]} fill="#f59e0b" barSize={14} isAnimationActive={false}>
            <LabelList
              dataKey="count"
              position="right"
              style={{ fontSize: 11, fontWeight: 700, fill: "var(--ip-ink, #0f172a)" }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
