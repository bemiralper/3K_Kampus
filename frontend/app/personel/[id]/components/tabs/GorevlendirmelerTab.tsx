"use client";

import { useRouter } from "next/navigation";
import { Briefcase, Calendar, GraduationCap, MapPin, Plus } from "lucide-react";
import { usePersonelPath } from "@/components/personel/PersonelPathProvider";
import { PersonelGorevlendirme } from "../../types";

interface GorevlendirmelerTabProps {
  gorevlendirmeler: PersonelGorevlendirme[];
  personelId: number;
  onRefresh: () => void;
}

export default function GorevlendirmelerTab({
  gorevlendirmeler,
  personelId,
}: GorevlendirmelerTabProps) {
  const router = useRouter();
  const { href } = usePersonelPath();

  const handleNew = () => {
    router.push(`${href("gorevlendirmeler")}?personel_id=${personelId}`);
  };

  if (gorevlendirmeler.length === 0) {
    return (
      <div className="prs-state-box" style={{ boxShadow: "none", border: "none", background: "transparent" }}>
        <div className="prs-state-icon" aria-hidden="true">
          <Briefcase size={24} />
        </div>
        <h3>Görevlendirme Bulunamadı</h3>
        <p>Bu personele henüz bir şube veya branş görevlendirmesi tanımlanmamış.</p>
        <button type="button" onClick={handleNew} className="prs-btn prs-btn-primary">
          <Plus size={16} />
          <span>Görevlendirme Ekle</span>
        </button>
      </div>
    );
  }

  const grouped = gorevlendirmeler.reduce((acc, g) => {
    const yil = g.egitim_yili_ad;
    if (!acc[yil]) acc[yil] = [];
    acc[yil].push(g);
    return acc;
  }, {} as Record<string, PersonelGorevlendirme[]>);

  return (
    <div>
      <div className="prsd-section-head">
        <h3>Görevlendirme Geçmişi</h3>
        <button type="button" onClick={handleNew} className="prs-btn prs-btn-primary prs-btn-sm">
          <Plus size={15} />
          <span>Yeni Görevlendirme</span>
        </button>
      </div>

      {Object.entries(grouped).map(([yil, items]) => (
        <div key={yil} className="prsd-timeline-group">
          <div className="prsd-year-head">
            <span className={`prs-badge ${items[0]?.egitim_yili_aktif ? "is-info" : "is-neutral"}`}>
              <Calendar size={12} />
              <span>{yil}</span>
            </span>
            {items[0]?.egitim_yili_aktif ? (
              <span className="prs-badge is-active">Aktif Yıl</span>
            ) : null}
          </div>

          <div className="prsd-timeline-list">
            {items.map((g) => (
              <div key={g.id} className={`prsd-duty-card ${!g.aktif_mi ? "is-passive" : ""}`}>
                <div className="prsd-duty-top">
                  <span className="prs-badge is-purple">
                    {g.rol_ad || "Rol Belirtilmemiş"}
                  </span>
                  <span className={`prs-badge ${g.aktif_mi ? "is-active" : "is-passive"}`}>
                    {g.aktif_mi ? "Aktif" : "Pasif"}
                  </span>
                </div>

                <div className="prsd-duty-meta">
                  <div className="prsd-duty-row">
                    <MapPin size={14} aria-hidden="true" />
                    <span>
                      Şube: <strong>{g.gorev_sube_ad || "—"}</strong>
                    </span>
                  </div>
                  {g.brans_ad ? (
                    <div className="prsd-duty-row">
                      <GraduationCap size={14} aria-hidden="true" />
                      <span>
                        Branş: <strong>{g.brans_ad}</strong>
                      </span>
                    </div>
                  ) : null}
                  <div className="prsd-duty-row">
                    <Calendar size={14} aria-hidden="true" />
                    <span>
                      {g.gorev_baslangic || "Başlangıç yok"}
                      {g.gorev_bitis ? ` – ${g.gorev_bitis}` : ""}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
