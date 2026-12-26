"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Plus, Check } from "lucide-react";
import {
  createPublisher,
  fetchPublishers,
  type ResourcePublisher,
} from "@/lib/resources-api";

type Props = {
  value: number | null;
  label?: string;
  onChange: (publisherId: number | null, publisherAd: string) => void;
};

export default function PublisherPicker({ value, label, onChange }: Props) {
  const [publishers, setPublishers] = useState<ResourcePublisher[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [showQuick, setShowQuick] = useState(false);
  const [quickAd, setQuickAd] = useState("");
  const [quickKisa, setQuickKisa] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    const res = await fetchPublishers({ aktif: "true" });
    if (res.success && Array.isArray(res.data)) {
      setPublishers(res.data);
    } else if (res.success && res.data && Array.isArray((res.data as any).results)) {
      setPublishers((res.data as any).results);
    }
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const selected = publishers.find((p) => p.id === value) || null;
  const display = label || selected?.ad || "";

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("tr");
    if (!q) return publishers;
    return publishers.filter(
      (p) =>
        p.ad.toLocaleLowerCase("tr").includes(q) ||
        (p.kisa_ad || "").toLocaleLowerCase("tr").includes(q),
    );
  }, [publishers, query]);

  const handleQuickCreate = async () => {
    if (!quickAd.trim()) return;
    setSaving(true);
    setError(null);
    const res = await createPublisher({
      ad: quickAd.trim(),
      kisa_ad: quickKisa.trim() || quickAd.trim(),
      aktif_mi: true,
    });
    setSaving(false);
    if (!res.success || !res.data) {
      setError(res.error || "Yayınevi eklenemedi");
      return;
    }
    await load();
    onChange(res.data.id, res.data.ad);
    setShowQuick(false);
    setQuickAd("");
    setQuickKisa("");
    setOpen(false);
    setQuery("");
  };

  return (
    <div ref={wrapRef} className="kk-field kk-pub-wrap">
      <label className="kk-label">Yayınevi</label>
      <button
        type="button"
        className={`kk-input kk-pub-trigger${open ? " is-open" : ""}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={display ? "kk-pub-val" : "kk-pub-placeholder"}>
          {display || "Yayınevi ara…"}
        </span>
        <ChevronDown size={15} className="kk-pub-chevron" />
      </button>
      {value != null && (
        <button
          type="button"
          className="kk-hint kk-pub-clear"
          onClick={() => onChange(null, "")}
        >
          Seçimi temizle
        </button>
      )}
      {open && (
        <div className="kk-pub-dropdown">
          <input
            className="kk-input"
            autoFocus
            placeholder="Yayınevi ara…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="kk-pub-list">
            {filtered.map((p) => {
              const active = value === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`kk-pub-item${active ? " is-active" : ""}`}
                  onClick={() => {
                    onChange(p.id, p.ad);
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  <div className="kk-pub-item-main">
                    <div className="kk-pub-name">{p.ad}</div>
                    {p.kisa_ad && p.kisa_ad !== p.ad && (
                      <div className="kk-pub-sub">{p.kisa_ad}</div>
                    )}
                  </div>
                  {active && <Check size={14} className="kk-pub-check" />}
                </button>
              );
            })}
            {!filtered.length && (
              <div className="kk-pub-empty">Sonuç bulunamadı</div>
            )}
          </div>
          <button
            type="button"
            className="kk-pub-add-btn"
            onClick={() => setShowQuick((v) => !v)}
          >
            <Plus size={14} /> Yeni Yayınevi Ekle
          </button>
          {showQuick && (
            <div className="kk-pub-quick">
              <input
                className="kk-input"
                placeholder="Yayınevi adı"
                value={quickAd}
                onChange={(e) => setQuickAd(e.target.value)}
              />
              <input
                className="kk-input"
                placeholder="Kısa ad (opsiyonel)"
                value={quickKisa}
                onChange={(e) => setQuickKisa(e.target.value)}
              />
              {error && <div className="kk-pub-error">{error}</div>}
              <button
                type="button"
                className="kk-btn kk-btn-primary"
                disabled={saving || !quickAd.trim()}
                onClick={handleQuickCreate}
              >
                {saving ? "Kaydediliyor…" : "Ekle ve Seç"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
