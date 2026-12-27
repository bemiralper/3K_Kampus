"use client";

import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Inbox } from "lucide-react";

export type SortableColumn<T> = {
  key: keyof T & string;
  label: string;
  /** Sütun başlığında tooltip olarak gösterilir */
  hint?: string;
  type?: "text" | "number";
  sortable?: boolean;
  render?: (row: T, index: number) => React.ReactNode;
};

type Props<T> = {
  columns: SortableColumn<T>[];
  rows: T[];
  rowKey?: (row: T, index: number) => string | number;
  emptyLabel?: string;
};

export default function SortableTable<T extends Record<string, any>>({
  columns,
  rows,
  rowKey,
  emptyLabel = "Veri yok",
}: Props<T>) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const sorted = useMemo(() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    const type = col?.type || "text";
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      let cmp = 0;
      if (type === "number") {
        cmp = (Number(av) || 0) - (Number(bv) || 0);
      } else {
        cmp = String(av ?? "").localeCompare(String(bv ?? ""), "tr", {
          sensitivity: "base",
          numeric: true,
        });
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [rows, sortKey, sortDir, columns]);

  const onHeaderClick = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  return (
    <div className="ka-table-wrap">
      <table className="ka-table">
        <thead>
          <tr>
            <th className="ka-th-index">#</th>
            {columns.map((col) => {
              const canSort = col.sortable ?? Boolean(col.label.trim());
              const active = canSort && sortKey === col.key;
              const isNum = col.type === "number" && Boolean(col.label.trim());
              const classes = [
                canSort ? "is-sortable" : "",
                active ? "is-sorted" : "",
                isNum ? "is-num" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <th
                  key={col.key}
                  className={classes || undefined}
                  aria-sort={canSort ? (active ? (sortDir === "asc" ? "ascending" : "descending") : "none") : undefined}
                  tabIndex={canSort ? 0 : undefined}
                  onClick={canSort ? () => onHeaderClick(col.key) : undefined}
                  onKeyDown={
                    canSort
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onHeaderClick(col.key);
                          }
                        }
                      : undefined
                  }
                  title={
                    canSort
                      ? col.hint
                        ? `${col.hint} (sıralamak için tıklayın)`
                        : "Sıralamak için tıklayın"
                      : col.hint
                  }
                >
                  <span className="ka-th-inner">
                    <span>{col.label}</span>
                    {canSort &&
                      (active ? (
                        sortDir === "asc" ? (
                          <ArrowUp size={12} className="ka-th-sort-icon" aria-hidden />
                        ) : (
                          <ArrowDown size={12} className="ka-th-sort-icon" aria-hidden />
                        )
                      ) : (
                        <ArrowUpDown size={12} className="ka-th-sort-icon" aria-hidden />
                      ))}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row, i) => (
            <tr key={rowKey ? rowKey(row, i) : i}>
              <td className="ka-td-index">{i + 1}</td>
              {columns.map((col) => {
                const isNum = col.type === "number" && Boolean(col.label.trim());
                const rawVal = row[col.key];
                const defaultCell =
                  col.type === "number" && typeof rawVal === "number" && Number.isFinite(rawVal)
                    ? rawVal.toLocaleString("tr-TR")
                    : (rawVal as React.ReactNode);
                return (
                  <td key={col.key} className={isNum ? "is-num" : undefined}>
                    {col.render ? col.render(row, i) : defaultCell}
                  </td>
                );
              })}
            </tr>
          ))}
          {!sorted.length && (
            <tr>
              <td colSpan={columns.length + 1} className="ka-empty-cell">
                <div className="ka-empty-inner">
                  <Inbox size={20} strokeWidth={1.7} aria-hidden />
                  <span>{emptyLabel}</span>
                </div>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
