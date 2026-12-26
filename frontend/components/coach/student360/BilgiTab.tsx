'use client';

import { useEffect, useState } from 'react';
import {
  Building2,
  Calendar,
  GraduationCap,
  IdCard,
  Library,
  Mail,
  MapPin,
  Sparkles,
  User,
} from 'lucide-react';
import KutuphaneTab from './KutuphaneTab';
import type { CoachStudentProfileStudent } from '@/lib/coach-api';
import { calculateAge } from '@/app/ogrenciler/[id]/utils';
import ProfilFotoUpload from '@/app/ogrenciler/[id]/components/ProfilFotoUpload';
import CoachStudentAvatar from '@/components/coach/students/CoachStudentAvatar';
import { resolveCoachStudentGradeLevel } from '@/lib/coach-student-display';

interface BilgiTabProps {
  student: CoachStudentProfileStudent;
  onPhotoUpdate?: (url: string | null) => void;
}

function InfoField({
  label,
  value,
  Icon,
  full = false,
}: {
  label: string;
  value?: string | null;
  Icon: typeof User;
  full?: boolean;
}) {
  return (
    <div className={`s360i-bio-field${full ? ' is-full' : ''}`}>
      <span className="s360i-bio-icon">
        <Icon size={15} />
      </span>
      <div className="s360i-bio-copy">
        <span className="s360i-bio-label">{label}</span>
        <strong className="s360i-bio-value">{value?.trim() || '—'}</strong>
      </div>
    </div>
  );
}

export default function BilgiTab({
  student,
  onPhotoUpdate,
}: BilgiTabProps) {
  const [photoUrl, setPhotoUrl] = useState<string | null>(student.profil_foto ?? null);

  useEffect(() => {
    setPhotoUrl(student.profil_foto ?? null);
  }, [student.profil_foto]);

  const age = student.dogum_tarihi ? calculateAge(student.dogum_tarihi) : null;
  const sinifLabel =
    typeof student.sinif === 'string' ? student.sinif : student.sinif?.ad ?? null;
  const seviyeLabel = resolveCoachStudentGradeLevel(student);
  const kurumSube = [student.kurum?.ad, student.sube?.ad].filter(Boolean).join(' · ') || null;
  const defaultAddress =
    student.adresler?.find((a) => a.varsayilan)?.adres ||
    student.adresler?.[0]?.adres ||
    student.adres ||
    null;
  const addrMeta = student.adresler?.find((a) => a.varsayilan) || student.adresler?.[0];
  const fullAddress = [
    defaultAddress,
    [addrMeta?.ilce, addrMeta?.il].filter(Boolean).join(', '),
  ]
    .filter(Boolean)
    .join(', ');

  const birthDisplay = student.dogum_tarihi
    ? `${student.dogum_tarihi}${age != null ? ` (${age} yaş)` : ''}`
    : null;

  return (
    <div className="s360i-panel">
      <section className="s360i-bio-card">
        <div className="s360i-bio-top">
          <div className="s360i-bio-photo-row">
            <div className="s360i-bio-avatar">
              <CoachStudentAvatar
                ad={student.ad}
                soyad={student.soyad}
                profilFoto={photoUrl}
                size="lg"
                enableLightbox
                altName={student.full_name}
              />
              {onPhotoUpdate && (
                <ProfilFotoUpload
                  ogrenciId={student.id}
                  currentPhoto={photoUrl}
                  onSuccess={(url) => {
                    setPhotoUrl(url);
                    onPhotoUpdate(url);
                  }}
                />
              )}
            </div>
            <div>
              <h3 className="s360i-prog-title">Kimlik & Kayıt Bilgileri</h3>
              <p className="s360r-rail-muted">
                Salt okunur öğrenci kartı. Fotoğrafı sağ alttaki kamera simgesinden güncelleyebilirsiniz.
              </p>
            </div>
          </div>
        </div>

        <div className="s360i-bio-grid">
          <InfoField label="TC Kimlik No" value={student.tc_kimlik_no} Icon={IdCard} />
          <InfoField label="Doğum Tarihi" value={birthDisplay} Icon={Calendar} />
          <InfoField label="Cinsiyet" value={student.cinsiyet_display || student.cinsiyet} Icon={User} />
          <InfoField label="Sınıf Seviyesi" value={seviyeLabel} Icon={GraduationCap} />
          <InfoField label="Sınıf" value={sinifLabel} Icon={GraduationCap} />
          <InfoField label="Alan" value={student.alan?.ad} Icon={Sparkles} />
          <InfoField
            label="Kayıt Türü"
            value={student.kayit_turu_display || student.kayit_turu}
            Icon={IdCard}
          />
          <InfoField label="Kayıt Tarihi" value={student.kayit_tarihi} Icon={Calendar} />
          <InfoField label="Kurum / Şube" value={kurumSube} Icon={Building2} />
          <InfoField label="E-posta" value={student.email} Icon={Mail} />
          <InfoField label="Adres" value={fullAddress} Icon={MapPin} full />
        </div>

        <div className="s360i-bio-section">
          <div className="s360r-rail-label">
            <span>Kütüphane Ataması</span>
            <Library size={13} />
          </div>
          <KutuphaneTab studentId={student.id} studentName={student.full_name} />
        </div>
      </section>
    </div>
  );
}
