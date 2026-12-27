"use client";

import Link from "next/link";
import {
  ArrowRight,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  FileText,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import { usePersonelPath } from "@/components/personel/PersonelPathProvider";
import "../personel-aura.css";

export default function AyarlarClient() {
  const { href } = usePersonelPath();

  const links = [
    {
      title: "Personel Listesi",
      desc: "Tüm personel kartlarını görüntüleyin, yeni personel ekleyin ve iletişim/IBAN bilgilerini güncelleyin.",
      to: href(),
      icon: Users,
      tone: "is-blue",
    },
    {
      title: "Görevlendirmeler",
      desc: "Eğitim yılı bazında şube, rol ve branş görevlendirmelerini yönetin ve tekrarlanan kayıtları denetleyin.",
      to: href("gorevlendirmeler"),
      icon: Briefcase,
      tone: "is-green",
    },
    {
      title: "Sözleşmeler",
      desc: "Personel sözleşmelerini, ücret tanımlarını ve belge çıktılarını tek merkezden yönetin.",
      to: "/admin/personel/sozlesmeler",
      icon: FileText,
      tone: "is-amber",
    },
    {
      title: "Puantaj & Bordro",
      desc: "Aylık hakediş, ek ders puantajı ve avans mahsup işlemlerini takip edin.",
      to: "/admin/personel/sozlesmeler/puantaj",
      icon: CalendarClock,
      tone: "is-purple",
    },
    {
      title: "Ödeme Onayı",
      desc: "Hesaplanan bordroları kontrol edip onaylayın ve finans modülüne aktarın.",
      to: "/admin/personel/sozlesmeler/odeme-onay",
      icon: CheckCircle2,
      tone: "is-green",
    },
    {
      title: "Roller & Yetkiler",
      desc: "Personel giriş hesaplarının modül izinlerini ve şube kapsamlarını yapılandırın.",
      to: "/roles",
      icon: ShieldCheck,
      tone: "is-blue",
    },
  ];

  return (
    <div className="prs-page">
      <header className="prs-hero">
        <div className="prs-hero-left">
          <div className="prs-hero-icon" aria-hidden="true">
            <Settings size={24} />
          </div>
          <div>
            <h1 className="prs-hero-title">Personel Ayarları & Kısayollar</h1>
            <p className="prs-hero-sub">
              Görevlendirme, sözleşme, bordro ve yetki yönetimi ekranlarına hızlı erişim
            </p>
          </div>
        </div>
      </header>

      <section className="prsa-grid" aria-label="Modül bağlantıları">
        {links.map((item) => {
          const Icon = item.icon;
          return (
            <Link key={item.title} href={item.to} className="prsa-card">
              <div className={`prsa-card-icon ${item.tone}`} aria-hidden="true">
                <Icon size={20} />
              </div>
              <h3>{item.title}</h3>
              <p>{item.desc}</p>
              <span className="prsa-card-link">
                <span>Aç</span>
                <ArrowRight size={14} />
              </span>
            </Link>
          );
        })}
      </section>
    </div>
  );
}
