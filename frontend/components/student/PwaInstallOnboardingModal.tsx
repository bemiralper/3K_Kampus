'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  PlusSquare,
  Share,
  Smartphone,
  Sparkles,
  Tablet,
  X,
  Zap,
} from 'lucide-react';
import StudentDialog from '@/components/student/StudentDialog';
import { useStudentPortal } from '@/lib/student-portal-context';

const STORAGE_KEY = '3k_sp_pwa_onboarding_v1';
const SNOOZE_DAYS = 7;

interface StoredPwaPref {
  status: 'installed' | 'dismissed_forever' | 'snoozed';
  untilMs?: number;
}

interface DeviceProfile {
  isStandalone: boolean;
  isIPad: boolean;
  isIPhone: boolean;
  isIOS: boolean;
  isIosNonSafari: boolean;
  isAndroid: boolean;
}

function detectDevice(): DeviceProfile {
  if (typeof window === 'undefined') {
    return {
      isStandalone: true,
      isIPad: false,
      isIPhone: false,
      isIOS: false,
      isIosNonSafari: false,
      isAndroid: false,
    };
  }
  const ua = window.navigator.userAgent || '';
  const nav = window.navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true ||
    document.referrer.startsWith('android-app://');

  const isIPad =
    /iPad/i.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  const isIPhone = /iPhone|iPod/i.test(ua);
  const isIOS = isIPad || isIPhone;
  const isIosNonSafari = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  const isAndroid = /Android/i.test(ua);

  return { isStandalone, isIPad, isIPhone, isIOS, isIosNonSafari, isAndroid };
}

function readPref(): StoredPwaPref | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredPwaPref;
  } catch {
    return null;
  }
}

function writePref(pref: StoredPwaPref): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(pref));
  } catch {
    /* ignore storage restrictions */
  }
}

function isSuppressedByPref(pref: StoredPwaPref | null): boolean {
  if (!pref) return false;
  if (pref.status === 'installed' || pref.status === 'dismissed_forever') return true;
  if (pref.status === 'snoozed' && typeof pref.untilMs === 'number') {
    return pref.untilMs > Date.now();
  }
  return false;
}

export default function PwaInstallOnboardingModal() {
  const {
    identity,
    pwaInstallPrompt,
    triggerPwaInstall,
    focusSession,
    paletteOpen,
  } = useStudentPortal();

  const [device, setDevice] = useState<DeviceProfile | null>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<'ask' | 'ios_guide' | 'installed'>('ask');
  const [installing, setInstalling] = useState(false);
  const [shownInThisSession, setShownInThisSession] = useState(false);

  useEffect(() => {
    setDevice(detectDevice());
    const onInstalled = () => {
      writePref({ status: 'installed' });
      setStep('installed');
    };
    window.addEventListener('appinstalled', onInstalled);
    return () => window.removeEventListener('appinstalled', onInstalled);
  }, []);

  const hasNativePrompt = Boolean(pwaInstallPrompt);
  const isFocusBlocking = Boolean(focusSession && !focusSession.minimized);

  useEffect(() => {
    if (!identity || identity.must_change_password || !device) return;
    if (device.isStandalone || shownInThisSession) return;
    if (isFocusBlocking || paletteOpen) return;
    if (isSuppressedByPref(readPref())) return;

    // Android / Desktop Chrome-Edge: yalnızca tarayıcı kurulum desteği hazırsa göster
    // iPad / iPhone: Safari beforeinstallprompt tetiklemediği için ilk girişte doğrudan sor
    const canOffer = hasNativePrompt || device.isIOS;
    if (!canOffer) return;

    const timer = window.setTimeout(() => {
      if (isSuppressedByPref(readPref())) return;
      setOpen(true);
      setShownInThisSession(true);
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [
    identity,
    device,
    hasNativePrompt,
    shownInThisSession,
    isFocusBlocking,
    paletteOpen,
  ]);

  const snoozeAndClose = useCallback(() => {
    writePref({
      status: 'snoozed',
      untilMs: Date.now() + SNOOZE_DAYS * 24 * 60 * 60 * 1000,
    });
    setOpen(false);
  }, []);

  const dismissForever = useCallback(() => {
    writePref({ status: 'dismissed_forever' });
    setOpen(false);
  }, []);

  const handlePrimaryAction = async () => {
    if (hasNativePrompt) {
      setInstalling(true);
      try {
        const accepted = await triggerPwaInstall();
        if (accepted) {
          writePref({ status: 'installed' });
          setStep('installed');
        } else {
          snoozeAndClose();
        }
      } finally {
        setInstalling(false);
      }
      return;
    }

    if (device?.isIOS) {
      setStep('ios_guide');
    }
  };

  if (!open || !device || device.isStandalone) return null;

  const brandName =
    identity?.institution?.branding?.display_name ||
    identity?.institution?.kurum_name ||
    '3K Kampüs';

  const deviceLabel = device.isIPad
    ? 'iPad'
    : device.isIPhone
      ? 'iPhone'
      : device.isAndroid
        ? 'Android'
        : 'Cihazın';

  return (
    <StudentDialog
      title={`${brandName} Uygulama Kurulumu`}
      onClose={snoozeAndClose}
      className="sp-modal-sheet sp-pwa-modal"
    >
      <button
        type="button"
        className="sp-pwa-close"
        onClick={snoozeAndClose}
        aria-label="Kapat"
      >
        <X size={18} />
      </button>

      {step === 'installed' ? (
        <div className="sp-pwa-body sp-pwa-centered">
          <div className="sp-pwa-success-icon">
            <CheckCircle2 size={36} />
          </div>
          <h2>Uygulama Yüklendi!</h2>
          <p className="sp-pwa-lead">
            {brandName} artık ana ekranında. Bir sonraki sefer doğrudan uygulama
            simgesinden tam ekran olarak açabilirsin.
          </p>
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={() => setOpen(false)}
          >
            Harika, Devam Et
          </button>
        </div>
      ) : step === 'ios_guide' ? (
        <div className="sp-pwa-body">
          <div className="sp-pwa-header-row">
            <div className="sp-pwa-app-icon-wrap">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/icons/student-192.png?v=2"
                alt={brandName}
                className="sp-pwa-app-icon"
              />
            </div>
            <div>
              <span className="sp-eyebrow">
                {device.isIPad ? 'iPad İçin 2 Adımlık Kurulum' : 'iPhone İçin 2 Adımlık Kurulum'}
              </span>
              <h2 style={{ margin: '2px 0 0', fontSize: 18 }}>
                Ana Ekrana Ekle
              </h2>
            </div>
          </div>

          <p className="sp-pwa-hint-note">
            {device.isIosNonSafari
              ? 'Apple güvenlik kuralları gereği uygulama ekleme işlemi Paylaş menüsünden yapılır. Aşağıdaki seçenek görünmezse bu sayfayı Safari ile açabilirsin.'
              : device.isIPad
                ? 'Apple güvenlik kuralları gereği iPad’de uygulama ekleme işlemi Safari’nin üst sağ köşesindeki Paylaş menüsünden 2 dokunuşla yapılır:'
                : 'Apple güvenlik kuralları gereği iPhone’da uygulama ekleme işlemi Safari’nin alt çubuğundaki Paylaş menüsünden 2 dokunuşla yapılır:'}
          </p>

          <ol className="sp-pwa-steps">
            <li>
              <span className="sp-pwa-step-badge">1</span>
              <div className="sp-pwa-step-copy">
                <strong>
                  <Share size={15} className="sp-pwa-inline-ic" />
                  Paylaş simgesine dokun
                </strong>
                <span>
                  {device.isIPad
                    ? 'Safari adres çubuğunun sağ üst köşesinde yer alır.'
                    : 'Safari ekranının alt ortasında yer alır.'}
                </span>
              </div>
            </li>
            <li>
              <span className="sp-pwa-step-badge">2</span>
              <div className="sp-pwa-step-copy">
                <strong>
                  <PlusSquare size={15} className="sp-pwa-inline-ic" />
                  “Ana Ekrana Ekle” seçeneğine dokun
                </strong>
                <span>Açılan menüyü hafifçe aşağı kaydırarak bulabilirsin.</span>
              </div>
            </li>
            <li>
              <span className="sp-pwa-step-badge">3</span>
              <div className="sp-pwa-step-copy">
                <strong>
                  <CheckCircle2 size={15} className="sp-pwa-inline-ic" />
                  Sağ üstteki “Ekle” butonuna bas
                </strong>
                <span>{brandName} ikonu ana ekranına eklenecek ve tam ekran açılacak.</span>
              </div>
            </li>
          </ol>

          <div className="sp-pwa-actions">
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={snoozeAndClose}
            >
              Anladım, Kapat
            </button>
            <button
              type="button"
              className="sp-pwa-link-btn"
              onClick={dismissForever}
            >
              Bir daha gösterme
            </button>
          </div>
        </div>
      ) : (
        <div className="sp-pwa-body sp-pwa-centered">
          <div className="sp-pwa-hero-icon">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/icons/student-192.png?v=2"
              alt={brandName}
              className="sp-pwa-app-icon-lg"
            />
          </div>

          <span className="sp-chip sp-chip-accent" style={{ fontWeight: 700 }}>
            {device.isIPad ? <Tablet size={13} /> : <Smartphone size={13} />}
            {deviceLabel} Uygulama Modu
          </span>

          <h2 style={{ margin: '4px 0 0', fontSize: 20 }}>
            Uygulama Olarak Kullan
          </h2>

          <p className="sp-pwa-lead">
            {hasNativePrompt
              ? 'Tarayıcı çubuğu olmadan tam ekran ve tek dokunuşla açmak için cihazına hemen uygulama olarak yükleyebilirsin.'
              : `${deviceLabel} ana ekranına ekleyerek tarayıcı çubuğu olmadan tam ekran, hızlı ve gerçek bir uygulama gibi kullanabilirsin.`}
          </p>

          <div className="sp-pwa-perks">
            <span>
              <Sparkles size={13} /> Tam Ekran
            </span>
            <span>
              <Zap size={13} /> Anında Açılış
            </span>
            <span>
              <CheckCircle2 size={13} /> Ana Ekranda İkon
            </span>
          </div>

          <div className="sp-pwa-actions">
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              style={{ width: '100%', justifyContent: 'center' }}
              disabled={installing}
              onClick={handlePrimaryAction}
            >
              {hasNativePrompt ? <Download size={16} /> : <PlusSquare size={16} />}
              <span>
                {installing
                  ? 'Kurulum açılıyor…'
                  : hasNativePrompt
                    ? 'Evet, Otomatik Yükle'
                    : 'Evet, Nasıl Eklenir Göster'}
              </span>
            </button>

            <button
              type="button"
              className="sp-btn sp-btn-secondary"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={snoozeAndClose}
            >
              Şimdi Değil
            </button>

            <button
              type="button"
              className="sp-pwa-link-btn"
              onClick={dismissForever}
            >
              Bir daha gösterme
            </button>
          </div>
        </div>
      )}
    </StudentDialog>
  );
}
