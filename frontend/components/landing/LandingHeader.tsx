'use client';

import './landing-shell.css';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion } from 'framer-motion';
import { getHeaderLogo, mergeBranding, type KurumBranding } from '@/lib/kurum-branding';
import { SECTION_SCROLL_ORDER } from '@/lib/landing-theme';
import { NAV_ITEMS, activeSectionFromRects, handleLandingNav, navItemActiveId } from '@/lib/landing-nav';
import MobileMenu from './MobileMenu';

type LandingHeaderProps = {
  branding: KurumBranding;
  onLoginClick: () => void;
};

export default function LandingHeader({ branding, onLoginClick }: LandingHeaderProps) {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [scrollActiveId, setScrollActiveId] = useState('anasayfa');
  const [mobileOpen, setMobileOpen] = useState(false);
  const b = mergeBranding(branding);
  const logo = getHeaderLogo(b);

  const activeId = navItemActiveId(pathname, scrollActiveId);

  useEffect(() => {
    if (pathname !== '/') {
      setScrolled(true);
      return;
    }

    let ticking = false;
    let lastScrolled = window.scrollY > 16;
    let lastActiveId = 'anasayfa';

    const update = () => {
      ticking = false;
      const newScrolled = window.scrollY > 16;
      if (newScrolled !== lastScrolled) {
        lastScrolled = newScrolled;
        setScrolled(newScrolled);
      }

      const offset = 120;
      const measured = SECTION_SCROLL_ORDER.flatMap((id) => {
        const el = document.getElementById(id);
        return el ? [{ id, top: el.getBoundingClientRect().top }] : [];
      });
      const current = activeSectionFromRects(measured, offset);
      if (current !== lastActiveId) {
        lastActiveId = current;
        setScrollActiveId(current);
      }
    };

    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    update();
    return () => window.removeEventListener('scroll', onScroll);
  }, [pathname]);

  const navClick = (href: string) => handleLandingNav(href, pathname);

  return (
    <>
      <motion.header
        initial={false}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className={`landing-header ${scrolled ? 'is-scrolled' : ''}`}
      >
        <div className="landing-header__inner">
          <Link href="/" className="landing-header__brand" aria-label={b.gorunen_ad}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logo} alt={b.gorunen_ad} className="landing-header__logo" />
            <span className="landing-header__brand-text">{b.gorunen_ad}</span>
          </Link>

          <nav className="landing-header__nav" aria-label="Ana menü">
            {NAV_ITEMS.map((item) => {
              const isActive = activeId === item.id;
              return (
                <button
                  key={item.href}
                  type="button"
                  onClick={() => navClick(item.href)}
                  className={`landing-navlink ${isActive ? 'is-active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  {isActive && (
                    <motion.span
                      layoutId="landing-nav-pill"
                      className="landing-navlink__pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    />
                  )}
                  <span className="landing-navlink__label">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="landing-header__actions">
            <motion.button
              type="button"
              onClick={onLoginClick}
              className="landing-header__login"
              whileHover={{ y: -1, scale: 1.015 }}
              whileTap={{ scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 400, damping: 24 }}
            >
              Giriş Yap
            </motion.button>
            <button
              type="button"
              className="landing-header__burger"
              onClick={() => setMobileOpen(true)}
              aria-label="Menüyü aç"
              aria-expanded={mobileOpen}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 12h18M3 6h18M3 18h18" />
              </svg>
            </button>
          </div>
        </div>
      </motion.header>

      <MobileMenu
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        onLoginClick={() => { setMobileOpen(false); onLoginClick(); }}
        activeId={activeId}
        onNavClick={navClick}
      />
    </>
  );
}
