'use client';

import './landing-shell.css';

import { useRef, useState } from 'react';

export type HoverGalleryImage = {
  src: string;
  alt: string;
  caption?: string;
};

type HoverGalleryProps = {
  images: HoverGalleryImage[];
  className?: string;
};

/**
 * daisyUI "hover-gallery" mantığı: fareyi görselin üzerinde yatay hareket
 * ettirdikçe farklı görseller gösterilir. Dokunmatik cihazlarda touchmove ile,
 * fare yoksa otomatik döngü ile çalışır.
 */
export default function HoverGallery({ images, className }: HoverGalleryProps) {
  const [active, setActive] = useState(0);
  const [interacting, setInteracting] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const pickByX = (clientX: number) => {
    const el = ref.current;
    if (!el || images.length === 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(0.9999, Math.max(0, (clientX - rect.left) / rect.width));
    setActive(Math.floor(ratio * images.length));
  };

  return (
    <div
      ref={ref}
      className={`hover-gallery ${className ?? ''}`}
      onMouseEnter={() => setInteracting(true)}
      onMouseMove={(e) => pickByX(e.clientX)}
      onMouseLeave={() => { setInteracting(false); setActive(0); }}
      onTouchStart={() => setInteracting(true)}
      onTouchMove={(e) => pickByX(e.touches[0]?.clientX ?? 0)}
      onTouchEnd={() => setInteracting(false)}
      role="group"
      aria-label="Görsel galerisi — fareyle yatay gezinin"
    >
      {images.map((img, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={`${img.src}-${i}`}
          src={img.src}
          alt={img.alt}
          className="hover-gallery-img"
          style={{ opacity: i === active ? 1 : 0 }}
          loading={i === 0 ? 'eager' : 'lazy'}
          draggable={false}
        />
      ))}

      {images[active]?.caption && (
        <span className="hover-gallery-caption">{images[active].caption}</span>
      )}

      <span className="hover-gallery-hint" data-hidden={interacting}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M8 12h8M8 12l3-3M8 12l3 3M16 12l-3-3M16 12l-3 3" />
        </svg>
        Fareyi yatay hareket ettirin
      </span>

      <span className="hover-gallery-bars" aria-hidden>
        {images.map((img, i) => (
          <span key={img.src} className="hover-gallery-bar" data-on={i === active} />
        ))}
      </span>

    </div>
  );
}
