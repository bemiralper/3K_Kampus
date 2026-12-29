import type { CSSProperties } from 'react';

export type PageLoadingCardProps = {
  /** Ekran okuyucular için erişilebilir durum etiketi; `showLabel` true ise görünür metin olarak da gösterilir. */
  label?: string;
  /** Yükleme kartının altında kısa açıklama metnini görünür kılar */
  showLabel?: boolean;
  /** `card`: sayfa açılışı için Aura cam kart; `inline`: mevcut panel veya çekmece içi */
  variant?: 'card' | 'inline';
  /** Dönen 4-nokta göstergesinin boyutu */
  size?: 'small' | 'default' | 'large';
  className?: string;
  style?: CSSProperties;
};

/**
 * Uygulama genelindeki ortak sayfa açılışı ve panel yükleme göstergesi.
 */
export function PageLoadingCard({
  label = 'Sayfa yükleniyor…',
  showLabel = false,
  variant = 'card',
  size = 'large',
  className,
  style,
}: PageLoadingCardProps) {
  const rootClass = [
    variant === 'inline' ? 'aura-loading-inline' : 'aura-loading-card',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={rootClass} style={style}>
      <progress className="aura-spin-progress" aria-label={label} />
      <span className={`aura-spin-dots is-${size}`} aria-hidden="true">
        <i className="aura-spin-dot" />
        <i className="aura-spin-dot" />
        <i className="aura-spin-dot" />
        <i className="aura-spin-dot" />
      </span>
      {showLabel && label ? <span className="aura-loading-label">{label}</span> : null}
    </div>
  );
}

export default PageLoadingCard;
