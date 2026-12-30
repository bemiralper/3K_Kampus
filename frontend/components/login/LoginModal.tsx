'use client';

import { acquireScrollLock, releaseScrollLock } from '@/hooks/useModalScrollLock';
import { useCallback, useEffect, type CSSProperties } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  BookOpen,
  Info,
  Lock,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import LoginForm from './LoginForm';
import {
  getLoginLogo,
  mergeBranding,
  type KurumBranding,
} from '@/lib/kurum-branding';
import './login-modal.css';

type LoginModalProps = {
  open: boolean;
  onClose: () => void;
  branding: KurumBranding;
  kurumKod?: string;
};

const TRUST_POINTS = [
  {
    title: 'Kurs, kütüphane & koçluk',
    desc: 'Grup ve özel dersler, etüt ile birebir koçluk tek çatı altında',
    icon: BookOpen,
  },
  {
    title: 'Tek platform',
    desc: 'Öğrenci, veli, koç ve yönetim aynı ekranda',
    icon: Users,
  },
  {
    title: 'Anlık takip',
    desc: 'Akademik gelişim, yoklama ve deneme analizleri',
    icon: TrendingUp,
  },
];

export default function LoginModal({ open, onClose, branding, kurumKod = '3K' }: LoginModalProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const b = mergeBranding(branding);
  const panelLogo = getLoginLogo(b);
  const bg1 = b.login_arkaplan_rengi || '#032b4c';
  const bg2 = b.login_arkaplan_rengi_2 || '#0061a6';
  const isTimeout = searchParams.get('timeout') === '1';
  const isRestored = searchParams.get('restored') === '1';
  const activeKurumKod = searchParams.get('kurum') || kurumKod;

  const handleClose = useCallback(() => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete('giris');
    params.delete('timeout');
    params.delete('restored');
    const q = params.toString();
    router.replace(q ? `/?${q}` : '/', { scroll: false });
    onClose();
  }, [router, searchParams, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    document.addEventListener('keydown', onKey);
    acquireScrollLock();
    return () => {
      document.removeEventListener('keydown', onKey);
      releaseScrollLock();
    };
  }, [open, handleClose]);

  useEffect(() => {
    if (!open) return;
    if (searchParams.get('giris') !== '1') {
      const params = new URLSearchParams(searchParams.toString());
      params.set('giris', '1');
      router.replace(`/?${params.toString()}`, { scroll: false });
    }
  }, [open, router, searchParams]);

  if (!open) return null;

  const brandVars = {
    '--lgn-bg1': bg1,
    '--lgn-bg2': bg2,
  } as CSSProperties;

  return (
    <div className="lgn-backdrop" style={brandVars}>
      <motion.div
        className="lgn-scrim"
        onClick={handleClose}
        aria-hidden
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
      />

      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-modal-title"
        className="lgn-dialog"
        initial={{ opacity: 0, y: 20, scale: 0.975 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
      >
        {/* Sol marka paneli */}
        <aside className="lgn-brand">
          <div className="lgn-brand-grid" aria-hidden="true" />
          <div className="lgn-brand-orb" aria-hidden="true" />

          <div className="lgn-brand-top">
            <div className="lgn-brand-logo-wrap">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={panelLogo} alt={b.gorunen_ad} className="lgn-brand-logo" />
            </div>
            <div>
              <h2 className="lgn-brand-title">{b.gorunen_ad}</h2>
              {b.slogan ? <p className="lgn-brand-slogan">{b.slogan}</p> : null}
            </div>
          </div>

          <ul className="lgn-features">
            {TRUST_POINTS.map((p) => {
              const Icon = p.icon;
              return (
                <li key={p.title} className="lgn-feature-item">
                  <span className="lgn-feature-icon" aria-hidden="true">
                    <Icon size={17} strokeWidth={2} />
                  </span>
                  <span>
                    <span className="lgn-feature-title">{p.title}</span>
                    <span className="lgn-feature-desc">{p.desc}</span>
                  </span>
                </li>
              );
            })}
          </ul>

          <p className="lgn-brand-foot">
            {b.gorunen_ad} · Eğitim Yönetim Platformu
          </p>
        </aside>

        {/* Sağ form paneli */}
        <div className="lgn-panel">
          <button
            type="button"
            onClick={handleClose}
            className="lgn-close"
            aria-label="Kapat"
          >
            <X size={18} strokeWidth={2.2} />
          </button>

          {/* Mobil marka başlığı */}
          <div className="lgn-mobile-banner">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={panelLogo} alt={b.gorunen_ad} />
            <span>{b.gorunen_ad}</span>
          </div>

          <span className="lgn-eyebrow">Portal Girişi</span>
          <h1 id="login-modal-title" className="lgn-heading">
            Hoş geldiniz
          </h1>
          <p className="lgn-subtitle">
            Hesabınıza giriş yaparak kaldığınız yerden devam edin.
          </p>

          {isTimeout ? (
            <div role="status" className="lgn-banner is-warn">
              <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>Oturumunuz hareketsizlik nedeniyle sonlandırıldı. Lütfen yeniden giriş yapın.</span>
            </div>
          ) : null}

          {isRestored ? (
            <div role="status" className="lgn-banner is-info">
              <Info size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>Sistem yedekten geri yüklendi. Güvenlik nedeniyle yeniden giriş yapmanız gerekiyor.</span>
            </div>
          ) : null}

          <div className="lgn-form-wrap">
            <LoginForm branding={branding} kurumKod={activeKurumKod} compact={activeKurumKod === '3K'} />
          </div>

          <div className="lgn-foot">
            <Lock size={13} aria-hidden="true" />
            <span>256-bit şifreli bağlantı · KVKK uyumlu</span>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
