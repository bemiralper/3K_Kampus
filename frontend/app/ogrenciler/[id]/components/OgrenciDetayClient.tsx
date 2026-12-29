"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import { useOgrenciPath } from "@/components/ogrenci/OgrenciPathProvider";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileText,
  Lock,
  MessageSquare,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { apiDelete, apiGet } from "@/lib/api";
import { ModulePermissions, PermissionChecks } from "@/app/roles/role.permissions";
import { OgrenciDetay, TabType, TabConfig } from "../types";
import OgrenciProfilKart from "./OgrenciProfilKart";
import OgrenciBilgiDrawer from "./OgrenciBilgiDrawer";
import ConfirmModal from "./ConfirmModal";
import { VeliTab, SinavTab, FinansTab, IletisimTab, NotlarTab, PortalHesabiTab } from "./tabs";
import "../ogrenci-detay-aura.css";

const GUEST_TAB_IDS = new Set(['veli', 'sinav', 'finans', 'notlar']);

const ALL_TABS: TabConfig[] = [
  { id: 'veli', label: 'Veli', icon: <Users size={15} strokeWidth={2.1} /> },
  { id: 'sinav', label: 'Sınav', icon: <ClipboardCheck size={15} strokeWidth={2.1} /> },
  { id: 'finans', label: 'Finans', icon: <Wallet size={15} strokeWidth={2.1} /> },
  { id: 'iletisim', label: 'İletişim', icon: <MessageSquare size={15} strokeWidth={2.1} /> },
  { id: 'notlar', label: 'Notlar', icon: <FileText size={15} strokeWidth={2.1} /> },
  { id: 'portal', label: 'Portal Hesabı', icon: <Lock size={15} strokeWidth={2.1} /> },
];

export default function OgrenciDetayClient({ data: initialData }: { data: OgrenciDetay }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { listHref, href: ogrenciHref } = useOgrenciPath();
  const backHref = initialData.kayit_turu === 'gunu_birlik' ? ogrenciHref('misafir') : listHref;
  const backLabel = initialData.kayit_turu === 'gunu_birlik' ? 'Tek Deneme Kayıt' : 'Öğrenci Listesi';

  const perms = user?.permissions || [];
  const isSuperUser = Boolean(user?.is_superuser);
  const canViewNotes =
    isSuperUser ||
    PermissionChecks.hasAnyPermission(perms, [
      ModulePermissions.OGRENCI.NOTES,
      ModulePermissions.SISTEM.ADMIN,
    ]);
  const canViewFinans =
    isSuperUser ||
    PermissionChecks.hasAnyPermission(perms, [
      ModulePermissions.FINANS.READ,
      ModulePermissions.FINANS.WRITE,
      ModulePermissions.FINANS.MANAGE,
      ModulePermissions.SISTEM.ADMIN,
    ]);
  const canEditOgrenci = isSuperUser || PermissionChecks.canWrite(perms, 'ogrenci');
  const canDeleteOgrenci =
    isSuperUser ||
    PermissionChecks.hasAnyPermission(perms, [
      ModulePermissions.OGRENCI.DELETE,
      ModulePermissions.OGRENCI.MANAGE,
      ModulePermissions.SISTEM.ADMIN,
    ]);

  const isGuest = initialData.kayit_turu === 'gunu_birlik';
  const tabs = useMemo(() => {
    const source = isGuest ? ALL_TABS.filter((t) => GUEST_TAB_IDS.has(t.id)) : ALL_TABS;
    return source.filter((t) => {
      if (t.id === 'notlar' && !canViewNotes) return false;
      if (t.id === 'finans' && !canViewFinans) return false;
      return true;
    });
  }, [canViewNotes, canViewFinans, isGuest]);

  const tabFromUrl = searchParams.get('tab') as TabType | null;
  const [activeTab, setActiveTab] = useState<TabType>(() => {
    if (tabFromUrl && tabs.some((t) => t.id === tabFromUrl)) return tabFromUrl;
    return tabs[0]?.id || 'veli';
  });
  const [data, setData] = useState<OgrenciDetay>(initialData);
  const [notesCount, setNotesCount] = useState<number | null>(null);
  const [showEditDrawer, setShowEditDrawer] = useState(searchParams.get('edit') === '1' && canEditOgrenci);
  const [editDrawerStep, setEditDrawerStep] = useState<'kisisel' | 'iletisim' | 'egitim'>('kisisel');
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [actionNotice, setActionNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const tabsRef = useRef<HTMLDivElement | null>(null);
  const [tabsScrollState, setTabsScrollState] = useState({ left: false, right: false });

  const updateTabsOverflow = useCallback(() => {
    const el = tabsRef.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 4;
    setTabsScrollState((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right }
    );
  }, []);

  const scrollTabsBy = useCallback((delta: number) => {
    const el = tabsRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const list = tabsRef.current;
    const btn = list?.querySelector<HTMLButtonElement>(`#ogd-tab-${activeTab}`);
    if (!list || !btn || list.scrollWidth <= list.clientWidth + 4) return;
    const pad = 42;
    const btnLeft = btn.offsetLeft;
    const btnRight = btnLeft + btn.offsetWidth;
    if (btnLeft < list.scrollLeft + pad) {
      list.scrollTo({ left: Math.max(0, btnLeft - pad), behavior: 'smooth' });
    } else if (btnRight > list.scrollLeft + list.clientWidth - pad) {
      list.scrollTo({
        left: Math.min(list.scrollWidth - list.clientWidth, btnRight - list.clientWidth + pad),
        behavior: 'smooth',
      });
    }
  }, [activeTab]);

  useEffect(() => {
    updateTabsOverflow();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateTabsOverflow) : null;
    if (ro && tabsRef.current) ro.observe(tabsRef.current);
    window.addEventListener('resize', updateTabsOverflow);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateTabsOverflow);
    };
  }, [updateTabsOverflow, tabs.length]);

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

  const openEditDrawer = useCallback((step: 'kisisel' | 'iletisim' | 'egitim' = 'kisisel') => {
    setEditDrawerStep(step);
    setShowEditDrawer(true);
  }, []);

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
      } else {
        setActiveTab(tabs[0]?.id || 'veli');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [tabs]);

  useEffect(() => {
    if (!tabs.some((x) => x.id === activeTab)) {
      setActiveTab(tabs[0]?.id || 'veli');
    }
  }, [activeTab, tabs]);

  useEffect(() => {
    if (!canViewNotes) {
      setNotesCount(null);
      return;
    }
    let cancelled = false;
    apiGet<{ notlar?: unknown[] }>(`/ogrenciler/api/${data.id}/notlar/`)
      .then((res) => {
        if (cancelled) return;
        const raw = res.data as unknown;
        const list = Array.isArray((res as { notlar?: unknown[] }).notlar)
          ? (res as { notlar?: unknown[] }).notlar
          : Array.isArray((raw as { notlar?: unknown[] } | undefined)?.notlar)
            ? (raw as { notlar?: unknown[] }).notlar
            : null;
        if (list) setNotesCount(list.length);
      })
      .catch(() => {
        /* sessiz geç */
      });
    return () => {
      cancelled = true;
    };
  }, [data.id, canViewNotes, activeTab]);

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

  const handleDeactivateConfirm = async () => {
    setDeactivating(true);
    setActionNotice(null);
    try {
      const res = await apiDelete(`/ogrenciler/api/${data.id}/delete/`);
      if (res.success) {
        setShowDeactivateModal(false);
        setActionNotice({ kind: 'ok', text: `${data.tam_ad} pasife alındı.` });
        await refreshStudent();
      } else {
        setShowDeactivateModal(false);
        setActionNotice({ kind: 'err', text: res.error || 'Öğrenci pasife alınamadı.' });
      }
    } catch {
      setShowDeactivateModal(false);
      setActionNotice({ kind: 'err', text: 'Bağlantı hatası. Lütfen tekrar deneyin.' });
    } finally {
      setDeactivating(false);
    }
  };

  function renderTabContent(tab: TabType) {
    switch (tab) {
      case 'veli':
        return <VeliTab data={data} canEdit={canEditOgrenci} onChanged={refreshStudent} />;
      case 'sinav':
        return <SinavTab ogrenciId={data.id} />;
      case 'finans':
        return canViewFinans ? <FinansTab ogrenciId={data.id} /> : null;
      case 'iletisim':
        return (
          <IletisimTab
            ogrenciId={data.id}
            ogrenciAd={data.tam_ad}
            ogrenciTelefon={data.telefon}
            ogrenciWhatsappUygun={data.whatsapp_uygun !== false}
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

  const handleUpdateSuccess = async (updatedData: OgrenciDetay) => {
    setData(updatedData);
    await refreshStudent();
  };

  const handlePhotoUpdate = (newPhotoUrl: string | null) => {
    setData(prev => ({ ...prev, profil_foto: newPhotoUrl }));
  };

  return (
    <div className="section ogd-page">
      <div className="ogd-topbar">
        <Link href={backHref} className="ogd-back-link">
          <ArrowLeft size={15} strokeWidth={2.2} />
          {backLabel}
        </Link>

        <div className="ogd-topbar-meta">
          {data.egitim_yili?.ad && (
            <span className="ogd-context-pill">
              <Calendar size={13} strokeWidth={2} />
              {data.egitim_yili.ad}
            </span>
          )}
        </div>
      </div>

      {actionNotice && (
        <div role={actionNotice.kind === 'err' ? 'alert' : 'status'} className={`ogd-notice ${actionNotice.kind === 'ok' ? 'is-ok' : 'is-err'}`}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={16} strokeWidth={2.2} />
            {actionNotice.text}
          </span>
          <button
            type="button"
            className="ogd-notice-close"
            onClick={() => setActionNotice(null)}
            aria-label="Bildirimi kapat"
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>
      )}

      <OgrenciProfilKart
        data={data}
        onEditClick={canEditOgrenci ? openEditDrawer : undefined}
        onDeactivateClick={canDeleteOgrenci && data.aktif_mi ? () => setShowDeactivateModal(true) : undefined}
        onPhotoUpdate={canEditOgrenci ? handlePhotoUpdate : undefined}
        onJumpToTab={(tab) => handleSelectTab(tab)}
      />

      <div
        className={`ogd-tabs-wrap${tabsScrollState.left ? ' has-left-overflow' : ''}${tabsScrollState.right ? ' has-right-overflow' : ''}`}
      >
        {tabsScrollState.left && (
          <button
            type="button"
            className="ogd-tabs-scroll-btn is-left"
            onClick={() => scrollTabsBy(-220)}
            aria-label="Önceki sekmeler"
          >
            <ChevronLeft size={16} strokeWidth={2.4} />
          </button>
        )}
        <div
          ref={tabsRef}
          className="ogd-tabs"
          role="tablist"
          aria-label="Öğrenci detay sekmeleri"
          onScroll={updateTabsOverflow}
        >
          {tabs.map((tab, idx) => {
            const isActive = activeTab === tab.id;
            const count =
              tab.id === 'veli'
                ? data.veliler?.length || 0
                : tab.id === 'notlar'
                  ? notesCount || 0
                  : 0;
            return (
              <button
                key={tab.id}
                id={`ogd-tab-${tab.id}`}
                type="button"
                role="tab"
                tabIndex={isActive ? 0 : -1}
                aria-selected={isActive}
                className={`ogd-tab${isActive ? ' is-active' : ''}`}
                onClick={() => handleSelectTab(tab.id)}
                onKeyDown={(e) => {
                  let targetIdx: number | null = null;
                  if (e.key === 'ArrowRight') targetIdx = (idx + 1) % tabs.length;
                  else if (e.key === 'ArrowLeft') targetIdx = (idx - 1 + tabs.length) % tabs.length;
                  else if (e.key === 'Home') targetIdx = 0;
                  else if (e.key === 'End') targetIdx = tabs.length - 1;
                  if (targetIdx === null) return;
                  e.preventDefault();
                  const next = tabs[targetIdx];
                  handleSelectTab(next.id);
                  const btn = tabsRef.current?.querySelector<HTMLButtonElement>(`#ogd-tab-${next.id}`);
                  btn?.focus();
                }}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {count > 0 && <span className="ogd-tab-count">{count}</span>}
              </button>
            );
          })}
        </div>
        {tabsScrollState.right && (
          <button
            type="button"
            className="ogd-tabs-scroll-btn is-right"
            onClick={() => scrollTabsBy(220)}
            aria-label="Sonraki sekmeler"
          >
            <ChevronRight size={16} strokeWidth={2.4} />
          </button>
        )}
      </div>

      <div
        className="ogd-tab-panel"
        role="tabpanel"
        aria-labelledby={`ogd-tab-${activeTab}`}
      >
        {renderTabContent(activeTab)}
      </div>

      <OgrenciBilgiDrawer
        isOpen={showEditDrawer}
        onClose={() => setShowEditDrawer(false)}
        data={data}
        onSuccess={handleUpdateSuccess}
        initialStep={editDrawerStep}
      />

      <ConfirmModal
        open={showDeactivateModal}
        title="Öğrenciyi pasife al"
        description={`${data.tam_ad} adlı öğrenci pasif duruma alınacak. Aktif sözleşmesi varsa işlem sistem tarafından engellenir.`}
        confirmLabel="Pasife Al"
        danger
        loading={deactivating}
        onConfirm={handleDeactivateConfirm}
        onCancel={() => setShowDeactivateModal(false)}
      />
    </div>
  );
}
