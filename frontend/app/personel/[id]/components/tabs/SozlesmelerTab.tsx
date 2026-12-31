"use client";

import Link from "next/link";
import { ArrowUpRight, Calendar, FileText, MapPin, Plus } from "lucide-react";
import { PersonelSozlesmeOzet } from "../../types";

const SOZLESMELER_BASE = "/admin/personel/sozlesmeler";

function durumClass(durum: string): string {
  if (durum === "AKTIF") return "is-active";
  if (durum === "FESHEDILDI" || durum === "IPTAL") return "is-danger";
  if (durum === "PASIF" || durum === "ASKIDA" || durum === "TASLAK") return "is-warn";
  return "is-neutral";
}

interface SozlesmelerTabProps {
  sozlesmeler: PersonelSozlesmeOzet[];
  personelId: number;
}

export default function SozlesmelerTab({
  sozlesmeler,
  personelId,
}: SozlesmelerTabProps) {
  const newHref = `${SOZLESMELER_BASE}/yeni?personel_id=${personelId}`;

  if (sozlesmeler.length === 0) {
    return (
      <div className="prs-state-box" style={{ boxShadow: "none", border: "none", background: "transparent" }}>
        <div className="prs-state-icon" aria-hidden="true">
          <FileText size={24} />
        </div>
        <h3>Sözleşme Bulunamadı</h3>
        <p>Bu personele ait aktif şubede kayıtlı sözleşme bulunmuyor.</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
          <Link href={newHref} className="prs-btn prs-btn-primary">
            <Plus size={16} />
            <span>Sözleşme Oluştur</span>
          </Link>
          <Link href={SOZLESMELER_BASE} className="prs-btn prs-btn-ghost">
            <span>Tüm Sözleşmeler</span>
            <ArrowUpRight size={15} />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="prsd-section-head">
        <h3>Sözleşmeler ({sozlesmeler.length})</h3>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link href={SOZLESMELER_BASE} className="prs-btn prs-btn-ghost prs-btn-sm">
            <span>Tüm Liste</span>
            <ArrowUpRight size={14} />
          </Link>
          <Link href={newHref} className="prs-btn prs-btn-primary prs-btn-sm">
            <Plus size={15} />
            <span>Yeni Sözleşme</span>
          </Link>
        </div>
      </div>

      <div className="prsd-timeline-list">
        {sozlesmeler.map((s) => (
          <div
            key={s.id}
            className={`prsd-duty-card ${s.durum !== "AKTIF" ? "is-passive" : ""}`}
          >
            <div className="prsd-duty-top">
              <span className="prs-badge is-info">{s.sozlesme_turu_display}</span>
              <span className={`prs-badge ${durumClass(s.durum)}`}>{s.durum_display}</span>
            </div>

            <div className="prsd-duty-meta">
              <div className="prsd-duty-row">
                <FileText size={14} aria-hidden="true" />
                <span>
                  No: <strong>{s.sozlesme_no || `#${s.id}`}</strong>
                </span>
              </div>
              {s.sube_ad ? (
                <div className="prsd-duty-row">
                  <MapPin size={14} aria-hidden="true" />
                  <span>
                    Şube: <strong>{s.sube_ad}</strong>
                    {s.egitim_yili_ad ? ` · ${s.egitim_yili_ad}` : ""}
                  </span>
                </div>
              ) : null}
              <div className="prsd-duty-row">
                <Calendar size={14} aria-hidden="true" />
                <span>
                  {s.baslangic_tarihi || "Başlangıç yok"}
                  {s.bitis_tarihi ? ` – ${s.bitis_tarihi}` : ""}
                </span>
              </div>
            </div>

            <div style={{ marginTop: 10 }}>
              <Link
                href={`${SOZLESMELER_BASE}/${s.id}`}
                className="prs-btn prs-btn-ghost prs-btn-sm"
              >
                <span>Detayı Gör</span>
                <ArrowUpRight size={14} />
              </Link>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
