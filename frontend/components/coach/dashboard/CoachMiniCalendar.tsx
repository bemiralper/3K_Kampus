"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";

const MONTHS = [
  "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
  "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık",
];
const DAYS = ["Pt", "Sa", "Ça", "Pe", "Cu", "Ct", "Pz"];

function toIso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

interface CoachMiniCalendarProps {
  /** Dolu günlerin ISO tarihleri (ör. ["2026-12-19"]) */
  busyDates?: Set<string>;
}

export default function CoachMiniCalendar({ busyDates }: CoachMiniCalendarProps) {
  const today = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => toIso(today), [today]);
  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));

  const cells = useMemo(() => {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = (first.getDay() + 6) % 7; // Pazartesi = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const items: Array<{ iso: string; day: number; inMonth: boolean }> = [];

    const prevDays = new Date(year, month, 0).getDate();
    for (let i = startOffset - 1; i >= 0; i--) {
      const d = new Date(year, month - 1, prevDays - i);
      items.push({ iso: toIso(d), day: d.getDate(), inMonth: false });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(year, month, day);
      items.push({ iso: toIso(d), day, inMonth: true });
    }
    const trailing = (7 - (items.length % 7)) % 7;
    for (let i = 1; i <= trailing; i++) {
      const d = new Date(year, month + 1, i);
      items.push({ iso: toIso(d), day: d.getDate(), inMonth: false });
    }
    return items;
  }, [cursor]);

  return (
    <section className="ckp-bento-card" aria-label="Mini takvim">
      <div className="ckp-bento-head">
        <h3>
          {MONTHS[cursor.getMonth()]} {cursor.getFullYear()}
        </h3>
        <div className="ckp-bento-nav">
          <button
            type="button"
            aria-label="Önceki ay"
            onClick={() => setCursor((c) => new Date(c.getFullYear(), c.getMonth() - 1, 1))}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            aria-label="Sonraki ay"
            onClick={() => setCursor((c) => new Date(c.getFullYear(), c.getMonth() + 1, 1))}
          >
            <ChevronRight size={14} />
          </button>
          <Link href="/coach/takvim" className="ckp-bento-ext" aria-label="Takvimi aç">
            <ArrowUpRight size={14} />
          </Link>
        </div>
      </div>

      <div className="ckp-cal-week">
        {DAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>

      <div className="ckp-cal-grid">
        {cells.map((cell) => {
          const isToday = cell.iso === todayIso;
          const isBusy = busyDates?.has(cell.iso);
          return (
            <Link
              key={cell.iso}
              href="/coach/takvim"
              className={`ckp-cal-day${cell.inMonth ? "" : " is-out"}${isToday ? " is-today" : ""}${isBusy ? " is-busy" : ""}`}
            >
              <span>{cell.day}</span>
              {isBusy && <i aria-hidden />}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
