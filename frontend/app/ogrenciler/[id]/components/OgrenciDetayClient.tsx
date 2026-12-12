"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { useOgrenciPath } from "@/components/ogrenci/OgrenciPathProvider";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/contexts/AuthContext";
import { apiGet } from "@/lib/api";
import { ModulePermissions, PermissionChecks } from "@/app/roles/role.permissions";
import { OgrenciDetay, TabType, TabConfig } from "../types";
import OgrenciProfilKart from "./OgrenciProfilKart";
import OgrenciBilgiDrawer from "./OgrenciBilgiDrawer";
import { VeliTab, AkademikTab, SinavTab, FinansTab, IletisimTab, NotlarTab, PortalHesabiTab } from "./tabs";
import "../ogrenci-profil-modern.css";

const GUEST_TAB_IDS = new Set(['veli', 'sinav', 'finans', 'notlar']);

const ALL_TABS: TabConfig[] = [
  {
    id: 'veli',
    label: 'Veli',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    id: 'akademik',
    label: 'Akademik',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
        <path d="M6 12v5c3 3 9 3 12 0v-5" />
      </svg>
    ),
  },
  {
    id: 'sinav',
    label: 'Sınav',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
    ),
  },
  {
    id: 'finans',
    label: 'Finans',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <line x1="12" y1="1" x2="12" y2="23" />
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </svg>
    ),
  },
  {
    id: 'iletisim',
    label: 'İletişim',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    ),
  },
  {
    id: 'notlar',
    label: 'Notlar',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="16" y1="13" x2="8" y2="13" />
        <line x1="16" y1="17" x2="8" y2="17" />
        <line x1="10" y1="9" x2="8" y2="9" />
      </svg>
    ),
  },
  {
    id: 'portal',
    label: 'Portal Hesabı',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    ),
  },
];

export default function OgrenciDetayClient({ data: initialData }: { data: OgrenciDetay }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { listHref, portalHomeHref, href: ogrenciHref } = useOgrenciPath();
  const backHref = initialData.kayit_turu === 'gunu_birlik' ? ogrenciHref('misafir') : listHref;
  const backLabel = initialData.kayit_turu === 'gunu_birlik' ? 'Deneme Öğrencileri' : 'Öğrenci Listesi';
  const perms = user?.permissions || [];
  const canViewNotes = PermissionChecks.hasAnyPermission(perms, [
    ModulePermissions.OGRENCI.NOTES,
    ModulePermissions.OGRENCI.MANAGE,
  ]);
  const canEditOgrenci = PermissionChecks.canWrite(perms, 'ogrenci');
  const isGuest = initialData.kayit_turu === 'gunu_birlik';
  const tabs = useMemo(() => {
    const source = isGuest ? ALL_TABS.filter((t) => GUEST_TAB_IDS.has(t.id)) : ALL_TABS;
    return canViewNotes ? source : source.filter((t) => t.id !== 'notlar');
  }, [canViewNotes, isGuest]);
  const tabFromUrl = searchParams.get('tab') as TabType | null;
  const hasAkademikQuery = Boolean(searchParams.get('akademik'));
  const [activeTab, setActiveTab] = useState<TabType>(() => {
    if (tabFromUrl && tabs.some((t) => t.id === tabFromUrl)) return tabFromUrl;
    if (hasAkademikQuery && tabs.some((t) => t.id === 'akademik')) return 'akademik';
    return tabs[0]?.id || 'veli';
  });
  const [data, setData] = useState<OgrenciDetay>(initialData);

  useEffect(() => {
    const root = document.documentElement;
    if (data.kayit_turu === 'gunu_birlik') {
      root.dataset.menuHint = ogrenciHref('misafir');
    } else {
      delete root.dataset.menuHint;
    }
    return () => {
      delete root.dataset.menuHint;
    };
  }, [data.kayit_turu, ogrenciHref]);
  const [showEditDrawer, setShowEditDrawer] = useState(searchParams.get('edit') === '1');
  const [editDrawerStep, setEditDrawerStep] = useState<'kisisel' | 'iletisim' | 'egitim'>('kisisel');
  const openEditDrawer = (step: 'kisisel' | 'iletisim' | 'egitim' = 'kisisel') => {
    setEditDrawerStep(step);
    setShowEditDrawer(true);
  };

  useEffect(() => {
    if (searchParams.get('edit') === '1' && canEditOgrenci) {
      setShowEditDrawer(true);
    }
  }, [searchParams, canEditOgrenci]);

  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const t = params.get('tab') as TabType | null;
      if (t && tabs.some((x) => x.id === t)) {
        setActiveTab(t);
      } else if (t === 'notlar' && !canViewNotes) {
        setActiveTab('veli');
      } else if (params.get('akademik') && tabs.some((x) => x.id === 'akademik')) {
        setActiveTab('akademik');
      } else {
        setActiveTab(tabs[0]?.id || 'veli');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [tabs, canViewNotes]);

  useEffect(() => {
    if (activeTab === 'notlar' && !canViewNotes) {
      setActiveTab('veli');
    } else if (!tabs.some((x) => x.id === activeTab)) {
      setActiveTab(tabs[0]?.id || 'veli');
    }
  }, [activeTab, tabs, canViewNotes]);

  const handleSelectTab = useCallback((nextTab: TabType) => {
    setActiveTab(nextTab);
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('tab', nextTab);
    if (nextTab !== 'akademik') {
      url.searchParams.delete('akademik');
      url.searchParams.delete('od');
    }
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
  }, []);

  const refreshStudent = useCallback(async () => {
    try {
      const res = await apiGet<OgrenciDetay>(`/ogrenciler/api/${data.id}/`);
      if (res.success && res.data) {
        setData(res.data);
      }
    } catch {
      router.refresh();
    }
  }, [data.id, router]);

  function renderTabContent(tab: TabType) {
    switch (tab) {
      case 'veli':
        return <VeliTab data={data} canEdit={canEditOgrenci} onChanged={refreshStudent} />;
      case 'akademik':
        return (
          <AkademikTab
            ogrenciId={data.id}
            onSwitchTopTab={(id) => handleSelectTab(id as TabType)}
          />
        );
      case 'sinav':
        return <SinavTab ogrenciId={data.id} />;
      case 'finans':
        return <FinansTab ogrenciId={data.id} />;
      case 'iletisim':
        return (
          <IletisimTab
            ogrenciId={data.id}
            ogrenciAd={data.tam_ad}
            ogrenciTelefon={data.telefon}
            veliler={data.veliler}
          />
        );
      case 'notlar':
        return canViewNotes ? <NotlarTab ogrenciId={data.id} /> : null;
      case 'portal':
        return <PortalHesabiTab data={data} />;
      default:
        return null;
    }
  }

  const handleUpdateSuccess = (updatedData: OgrenciDetay) => {
    setData(updatedData);
    router.refresh();
  };

  const handlePhotoUpdate = (newPhotoUrl: string | null) => {
    setData(prev => ({ ...prev, profil_foto: newPhotoUrl }));
  };

  return (
    <div className="section mobile-cards ogrenci-detay-page">
      <div className="ogrenci-detay-header-card">
        <div className="ogrenci-detay-header-left">
          <h2>Öğrenci Detayı</h2>
          <div className="breadcrumb">
            <Link href={portalHomeHref}>Ana Sayfa</Link>
            <span>/</span>
            <Link href={backHref}>{backLabel}</Link>
            <span>/</span>
            <span>{data.tam_ad}</span>
          </div>
        </div>
        <div className="ogrenci-detay-header-right">
          <Link href={backHref} className="btn-modern btn-secondary">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            Geri Dön
          </Link>
          {canEditOgrenci ? (
            <button
              type="button"
              onClick={() => openEditDrawer('kisisel')}
              className="btn-modern btn-primary"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
              Düzenle
            </button>
          ) : null}
        </div>
      </div>

      <OgrenciProfilKart
        data={data}
        onSchoolEditClick={canEditOgrenci ? () => openEditDrawer('egitim') : undefined}
        onPhotoUpdate={canEditOgrenci ? handlePhotoUpdate : undefined}
      />

      <div className="tabs-modern" role="tablist" aria-label="Öğrenci detay sekmeleri" style={{ overflowX: 'auto', scrollbarWidth: 'none' }}>
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          const count = tab.id === 'veli' ? (data.veliler?.length || 0) : 0;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`tab-modern${isActive ? ' active' : ''}`}
              style={{ border: 0, background: isActive ? undefined : 'transparent', whiteSpace: 'nowrap' }}
              onClick={() => handleSelectTab(tab.id)}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {count > 0 && <span className="tab-count">{count}</span>}
            </button>
          );
        })}
      </div>

      <div className="student-tab-content">
        {renderTabContent(activeTab)}
      </div>

      <OgrenciBilgiDrawer
        isOpen={showEditDrawer}
        onClose={() => setShowEditDrawer(false)}
        data={data}
        onSuccess={handleUpdateSuccess}
        initialStep={editDrawerStep}
      />
    </div>
  );
}
