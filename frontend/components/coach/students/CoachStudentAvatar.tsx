'use client';

import { useEffect, useState } from 'react';
import { resolveCoachPhotoUrl } from '@/lib/coach-media';
import CoachPhotoLightbox from '@/components/coach/CoachPhotoLightbox';

interface CoachStudentAvatarProps {
  ad: string;
  soyad: string;
  profilFoto?: string | null;
  size?: 'sm' | 'md' | 'lg';
  highRisk?: boolean;
  enableLightbox?: boolean;
  altName?: string;
}

function initials(ad: string, soyad: string): string {
  return `${ad.trim()[0] ?? ''}${soyad.trim()[0] ?? ''}`.toLocaleUpperCase('tr') || '?';
}

export default function CoachStudentAvatar({
  ad,
  soyad,
  profilFoto,
  size = 'md',
  highRisk = false,
  enableLightbox = false,
  altName,
}: CoachStudentAvatarProps) {
  const [showLightbox, setShowLightbox] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const photo = resolveCoachPhotoUrl(profilFoto);

  useEffect(() => {
    setImgFailed(false);
  }, [photo]);

  const canShowImg = Boolean(photo) && !imgFailed;
  const displayName = altName || `${ad} ${soyad}`.trim();
  const className = [
    'coach-student-avatar',
    size === 'sm' ? 'is-sm' : '',
    size === 'lg' ? 'is-lg' : '',
    highRisk ? 'is-high-risk' : '',
    enableLightbox && canShowImg ? 'is-clickable' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const openLightbox = () => {
    if (enableLightbox && canShowImg) setShowLightbox(true);
  };

  const avatarNode = canShowImg ? (
    enableLightbox ? (
      <button
        type="button"
        className={`${className} coach-student-avatar-btn`}
        onClick={openLightbox}
        title="Fotoğrafı büyüt"
        aria-label={`${displayName} — fotoğrafı büyüt`}
      >
        <img
          src={photo!}
          alt=""
          className="coach-student-avatar-img"
          onError={() => setImgFailed(true)}
        />
      </button>
    ) : (
      <img
        src={photo!}
        alt=""
        className={`${className} coach-student-avatar-img`}
        onError={() => setImgFailed(true)}
      />
    )
  ) : (
    <div className={className}>{initials(ad, soyad)}</div>
  );

  return (
    <>
      {avatarNode}
      {showLightbox && canShowImg && (
        <CoachPhotoLightbox
          photoUrl={photo!}
          alt={displayName}
          onClose={() => setShowLightbox(false)}
        />
      )}
    </>
  );
}
