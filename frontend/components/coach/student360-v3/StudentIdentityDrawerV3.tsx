'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Armchair, ArrowUpRight, Lock, X } from 'lucide-react';
import type { CoachStudentProfileStudent } from '@/lib/coach-api';
import { calculateAge } from '@/app/ogrenciler/[id]/utils';
import ProfilFotoUpload from '@/app/ogrenciler/[id]/components/ProfilFotoUpload';
import CoachStudentAvatar from '@/components/coach/students/CoachStudentAvatar';
import { resolveCoachStudentGradeLevel } from '@/lib/coach-student-display';
import { isoToLocalDate } from '@/lib/date-utils';
import { APP_TIMEZONE } from '@/lib/format-date';
import { fetchStudentResources, type StudentResource } from '@/lib/kutuphane-api';
import { COACH_KUTUPHANE_BASE, kutuphaneHref } from '@/lib/kutuphane-routes';
import s from './StudentProfileV3.module.css';

interface StudentIdentityDrawerV3Props {
  student: CoachStudentProfileStudent;
  onPhotoUpdate?: (url: string | null) => void;
  onClose: () => void;
}

function fmtDate(d?: string | null) {
  if (!d) return '—';
  const local = isoToLocalDate(d);
  if (local) {
    return local.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: APP_TIMEZONE,
  });
}

/**
 * Salt okunur Kimlik & Kütüphane çekmecesi (v3 yerel stil).
 * Sözleşme, ödeme ve paket özeti koç portalında gösterilmez.
 */
export default function StudentIdentityDrawerV3({
  student,
  onPhotoUpdate,
  onClose,
}: StudentIdentityDrawerV3Props) {
  const [photoUrl, setPhotoUrl] = useState<string | null>(student.profil_foto ?? null);
  const [resource, setResource] = useState<StudentResource | null>(null);
  const [libLoading, setLibLoading] = useState(true);

  useEffect(() => {
    setPhotoUrl(student.profil_foto ?? null);
  }, [student.profil_foto]);

  const loadLibrary = useCallback(async () => {
    setLibLoading(true);
    try {
      const res = await fetchStudentResources({ ogrenci_id: student.id });
      if (res.success && res.data?.students) {
        const match =
          res.data.students.find((x) => Number(x.ogrenci_id) === Number(student.id)) ?? null;
        setResource(match);
      } else {
        setResource(null);
      }
    } catch {
      setResource(null);
    } finally {
      setLibLoading(false);
    }
  }, [student.id]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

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

  const fields: Array<{ label: string; value?: string | null; full?: boolean }> = [
    { label: 'TC Kimlik No', value: student.tc_kimlik_no },
    { label: 'Doğum Tarihi', value: birthDisplay },
    { label: 'Cinsiyet', value: student.cinsiyet_display || student.cinsiyet },
    { label: 'Sınıf Seviyesi', value: seviyeLabel },
    { label: 'Sınıf', value: sinifLabel },
    { label: 'Alan', value: student.alan?.ad },
    { label: 'Kayıt Türü', value: student.kayit_turu_display || student.kayit_turu },
    { label: 'Kayıt Tarihi', value: student.kayit_tarihi },
    { label: 'Kurum / Şube', value: kurumSube },
    { label: 'E-posta', value: student.email },
    { label: 'Adres', value: fullAddress, full: true },
  ];

  const atamalarHref = `${kutuphaneHref(COACH_KUTUPHANE_BASE, 'atamalar')}?ogrenci=${student.id}`;
  const izinlerHref = `${kutuphaneHref(COACH_KUTUPHANE_BASE, 'izinler')}?ogrenci_id=${student.id}&ad=${encodeURIComponent(
    student.full_name,
  )}`;

  return (
    <div className={s.overlay} onClick={onClose}>
      <aside
        className={s.drawer}
        role="dialog"
        aria-modal="true"
        aria-label="Kimlik ve Kütüphane"
        onClick={(e) => e.stopPropagation()}
      >
        <header className={s.drawerHead}>
          <div className={s.drawerTitle}>
            <strong>{student.full_name}</strong>
            <span>Kimlik & Kütüphane</span>
          </div>
          <button type="button" className={s.drawerClose} onClick={onClose} aria-label="Kapat">
            <X size={18} />
          </button>
        </header>

        <div className={s.drawerBody}>
          <div className={s.drawerAvatarRow}>
            <div className={s.drawerAvatarWrap}>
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
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{student.full_name}</h3>
              <p className={s.mutedText} style={{ marginTop: 3 }}>
                Salt okunur öğrenci kartı. Fotoğrafı kamera simgesinden güncelleyebilirsiniz.
              </p>
            </div>
          </div>

          <div className={s.kvGrid}>
            {fields.map((f) => (
              <div key={f.label} className={`${s.kvItem}${f.full ? ` ${s.kvFull}` : ''}`}>
                <span className={s.kvLabel}>{f.label}</span>
                <span className={s.kvValue}>{f.value?.trim() || '—'}</span>
              </div>
            ))}
          </div>

          <div style={{ marginTop: 22 }}>
            <div className={s.railHead} style={{ marginBottom: 10 }}>
              <span>Kütüphane Ataması</span>
            </div>

            {libLoading ? (
              <div className={s.libGrid}>
                <div className={s.skeleton} style={{ height: 82 }} />
                <div className={s.skeleton} style={{ height: 82 }} />
              </div>
            ) : !resource ? (
              <div className={s.empty} style={{ padding: '20px 14px' }}>
                <p>Bu öğrenci için henüz masa veya dolap ataması yapılmamış.</p>
              </div>
            ) : (
              <div className={s.libGrid}>
                <div className={s.libCard}>
                  <span className={s.libIcon}>
                    <Armchair size={16} />
                  </span>
                  <div className={s.libCopy}>
                    <span className={s.libLabel}>Masa</span>
                    <span className={s.libValue}>
                      {resource.masa
                        ? `${resource.masa.salon_adi} · ${resource.masa.masa_no}`
                        : 'Atanmamış'}
                    </span>
                    {resource.masa?.baslangic_tarihi && (
                      <span className={s.libMeta}>
                        Başlangıç: {fmtDate(resource.masa.baslangic_tarihi)}
                        {resource.masa.atama_tipi ? ` · ${resource.masa.atama_tipi}` : ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className={s.libCard}>
                  <span className={s.libIcon}>
                    <Lock size={16} />
                  </span>
                  <div className={s.libCopy}>
                    <span className={s.libLabel}>Dolap</span>
                    <span className={s.libValue}>
                      {resource.dolap ? `Dolap ${resource.dolap.dolap_no}` : 'Atanmamış'}
                    </span>
                    {resource.dolap?.baslangic_tarihi && (
                      <span className={s.libMeta}>
                        Başlangıç: {fmtDate(resource.dolap.baslangic_tarihi)}
                        {resource.dolap.anahtar_verildi ? ' · Anahtar verildi' : ''}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className={s.libLinks}>
              <Link href={atamalarHref} className={s.btn}>
                <span>Atamaları yönet</span>
                <ArrowUpRight size={13} />
              </Link>
              <Link href={izinlerHref} className={s.btn}>
                <span>Kütüphane izinleri</span>
              </Link>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
