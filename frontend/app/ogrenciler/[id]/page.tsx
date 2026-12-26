"use client";

import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useOgrenciPath } from "@/components/ogrenci/OgrenciPathProvider";
import { useKurum } from "@/lib/contexts/KurumContext";
import { apiGet } from "@/lib/api";
import { OgrenciDetayClient } from "./components";
import { OgrenciDetay } from "./types";
import "./ogrenci-detay-aura.css";

export default function OgrenciDetayPage() {
  const { listHref } = useOgrenciPath();
  const params = useParams();
  const { initialized, loading: contextLoading, activeSube } = useKurum();
  const [data, setData] = useState<OgrenciDetay | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params.id || !initialized || contextLoading) return;

    let cancelled = false;

    async function fetchOgrenci() {
      setLoading(true);
      setError(null);
      try {
        if (!activeSube?.id) {
          if (!cancelled) {
            setError("Öğrenci detayını görmek için şube seçmeniz gerekiyor.");
            setData(null);
          }
          return;
        }

        const response = await apiGet<OgrenciDetay>(`/ogrenciler/api/${params.id}/`);

        if (cancelled) return;

        if (response.success && response.data) {
          setData(response.data);
          setError(null);
        } else {
          const msg = response.error || "Öğrenci kaydına ulaşılamadı.";
          if (typeof msg === "string" && (msg.includes("400") || msg.toLowerCase().includes("zorunlu"))) {
            setError("Şube bağlamı eksik. Üst menüden şube seçip tekrar deneyin.");
          } else {
            setError(msg);
          }
          setData(null);
        }
      } catch {
        if (!cancelled) {
          setError("Bağlantı hatası. Lütfen tekrar deneyin.");
          setData(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchOgrenci();
    return () => {
      cancelled = true;
    };
  }, [params.id, initialized, contextLoading, activeSube?.id]);

  if (!initialized || contextLoading || loading) {
    return (
      <div className="section ogd-page">
        <div className="ogd-state-card">
          <div className="ogd-spinner" />
          <p style={{ color: "var(--ogd-text-3)", margin: 0, fontSize: 14 }}>Öğrenci profili yükleniyor…</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="section ogd-page">
        <div className="ogd-state-card">
          <svg
            width="52"
            height="52"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--ogd-text-4)"
            strokeWidth="1.6"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <h3 style={{ color: "var(--ogd-text)", margin: 0, fontSize: 18 }}>Öğrenci yüklenemedi</h3>
          <p style={{ color: "var(--ogd-text-3)", margin: 0, maxWidth: 420, fontSize: 14 }}>
            {error || "İstediğiniz öğrenci kaydına ulaşılamadı."}
          </p>
          <Link href={listHref} className="ogd-btn">
            Öğrenci Listesine Dön
          </Link>
        </div>
      </div>
    );
  }

  return <OgrenciDetayClient data={data} />;
}
