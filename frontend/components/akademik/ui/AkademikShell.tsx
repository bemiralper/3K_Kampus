'use client';

/**
 * Akademik Operasyon modülünün arayüz kabuğu.
 *
 * İki işi var:
 *  1. Ant Design bileşenlerini marka rengine oturtur. Root layout'ta global
 *     bir ConfigProvider olmadığı için modül içindeki Table/Select/Button
 *     aksi halde Ant'ın varsayılan mavisiyle çiziliyordu.
 *  2. Tabloların telefonda kart listesine dönmesini sağlayan altyapıyı
 *     bağlar (öğrenci ve finans modüllerinde kullanılan mekanizma).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { ConfigProvider, App as AntApp, theme } from 'antd';
import trTR from 'antd/locale/tr_TR';
import MobileTableCards from '@/components/mobile/MobileTableCards';

/** globals.css --primary ile aynı */
const BRAND = '#0262a7';
const DARK_BRAND = '#38bdf8';

function readIsDarkTheme(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.getAttribute('data-admin-theme') === 'dark';
}

export const AKADEMIK_ANT_THEME = {
  algorithm: theme.defaultAlgorithm,
  token: {
    colorPrimary: BRAND,
    colorLink: BRAND,
    colorLinkHover: '#01518c',
    colorText: '#1e3352',
    colorTextSecondary: '#7088a4',
    colorBorder: '#dfe6ef',
    colorBorderSecondary: '#dfe6ef',
    borderRadius: 8,
    fontFamily: 'inherit',
    controlHeight: 34,
  },
  components: {
    Table: {
      headerBg: '#f7f9fc',
      headerColor: '#7088a4',
      rowHoverBg: '#eef6fc',
      borderColor: '#dfe6ef',
      cellPaddingBlock: 10,
    },
    Button: { fontWeight: 600 },
    Card: { borderRadiusLG: 12 },
    Select: { optionSelectedBg: '#eef6fc' },
    Tag: { defaultBg: '#eef2f7' },
    Segmented: { itemSelectedBg: '#ffffff', itemSelectedColor: BRAND },
  },
} as const;

export const AKADEMIK_ANT_DARK_THEME = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: DARK_BRAND,
    colorPrimaryHover: '#7dd3fc',
    colorLink: DARK_BRAND,
    colorLinkHover: '#7dd3fc',
    colorBgBase: '#0b1120',
    colorBgLayout: '#0b1120',
    colorBgContainer: '#131a2a',
    colorBgElevated: '#182134',
    colorText: '#f1f5f9',
    colorTextSecondary: '#cbd5e1',
    colorTextTertiary: '#94a3b8',
    colorBorder: '#2a364c',
    colorBorderSecondary: '#1f2b3f',
    borderRadius: 8,
    fontFamily: 'inherit',
    controlHeight: 34,
  },
  components: {
    Table: {
      colorBgContainer: '#131a2a',
      headerBg: '#182134',
      headerColor: '#94a3b8',
      rowHoverBg: 'rgba(56, 189, 248, 0.08)',
      rowSelectedBg: 'rgba(56, 189, 248, 0.14)',
      rowSelectedHoverBg: 'rgba(56, 189, 248, 0.2)',
      borderColor: 'rgba(148, 163, 184, 0.16)',
      cellPaddingBlock: 10,
    },
    Button: { fontWeight: 600, primaryColor: '#0b1120' },
    Card: {
      borderRadiusLG: 12,
      colorBgContainer: '#131a2a',
      headerBg: '#182134',
    },
    Select: {
      colorBgContainer: '#0f172a',
      colorBgElevated: '#141b2b',
      optionSelectedBg: 'rgba(56, 189, 248, 0.16)',
      optionSelectedColor: '#7dd3fc',
      optionActiveBg: 'rgba(56, 189, 248, 0.1)',
    },
    Tag: {
      defaultBg: 'rgba(148, 163, 184, 0.16)',
      defaultColor: '#cbd5e1',
    },
    Segmented: {
      trackBg: '#0f172a',
      itemColor: '#94a3b8',
      itemHoverColor: '#f1f5f9',
      itemHoverBg: 'rgba(148, 163, 184, 0.1)',
      itemSelectedBg: '#182134',
      itemSelectedColor: DARK_BRAND,
    },
    Modal: {
      contentBg: '#131a2a',
      headerBg: '#131a2a',
      footerBg: 'transparent',
      titleColor: '#f1f5f9',
    },
    Drawer: {
      colorBgElevated: '#131a2a',
    },
  },
} as const;

export default function AkademikShell({
  children,
  /**
   * Muhasebe portalı kabuğu MobileTableCards'ı kendi layout'unda zaten
   * bağlıyor; orada tekrar bağlamıyoruz.
   */
  mountMobileCards = true,
}: {
  children: ReactNode;
  mountMobileCards?: boolean;
}) {
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    setIsDark(readIsDarkTheme());
    const observer = new MutationObserver(() => {
      setIsDark(readIsDarkTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-admin-theme'],
    });
    return () => observer.disconnect();
  }, []);

  return (
    <ConfigProvider locale={trTR} theme={isDark ? AKADEMIK_ANT_DARK_THEME : AKADEMIK_ANT_THEME}>
      <AntApp>
        <div className="mobile-cards">
          {mountMobileCards && <MobileTableCards />}
          {children}
        </div>
      </AntApp>
    </ConfigProvider>
  );
}
