"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Circle,
  Ghost,
  GraduationCap,
  Keyboard,
  Layers,
  LogOut,
  Mail,
  Moon,
  Palette,
  Phone,
  Save,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { useKurum } from "@/lib/contexts/KurumContext";
import { useAdminTheme } from "@/hooks/useAdminTheme";
import { useUnsavedChangesGuard } from "@/lib/hooks/useUnsavedChangesGuard";
import UnsavedChangesModal from "@/components/UnsavedChangesModal";
import { resolveMediaUrl } from "@/lib/resolve-media-url";
import { formatPhone } from "@/lib/phone-format";
import { formatNameInputTr } from "@/lib/text-format";
import {
  activatePortal,
  deleteMyAvatar,
  fetchMyProfile,
  fetchProfileSummary,
  portalHomePath,
  updateMyProfile,
  uploadMyAvatar,
  type PortalView,
  type ProfileSummary,
} from "@/lib/profile-api";
import SecurityAuditTab from "./components/SecurityAuditTab";
import PortalAndAccessTab from "./components/PortalAndAccessTab";
import GhostModeTab from "./components/GhostModeTab";
import "./admin-profil.css";

type AdminTab = "contact" | "security" | "portals" | "preferences" | "ghost";

function getInitials(firstName: string, lastName: string, username: string): string {
  const f = firstName.trim();
  const l = lastName.trim();
  if (f && l) return `${f[0]}${l[0]}`.toLocaleUpperCase("tr-TR");
  if (f) return f.slice(0, 2).toLocaleUpperCase("tr-TR");
  return (username || "A").slice(0, 2).toLocaleUpperCase("tr-TR");
}

function formatDateTr(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("tr-TR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function AdminProfilClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, checkAuth, logout } = useAuth();
  const { activeKurum, activeSube, activeEgitimYili } = useKurum();
  const { theme, setTheme } = useAdminTheme();

  const initialTabParam = searchParams.get("tab");
  const initialTargetParam = searchParams.get("target");
  const [ghostTarget, setGhostTarget] = useState<"personel" | "student">(
    initialTargetParam === "student" ? "student" : "personel",
  );
  const [tab, setTab] = useState<AdminTab>(() => {
    if (
      initialTabParam === "security" ||
      initialTabParam === "portals" ||
      initialTabParam === "preferences" ||
      initialTabParam === "ghost"
    ) {
      return initialTabParam;
    }
    return "contact";
  });

  useEffect(() => {
    const p = searchParams.get("tab");
    if (
      p === "contact" ||
      p === "security" ||
      p === "portals" ||
      p === "preferences" ||
      p === "ghost"
    ) {
      setTab(p);
    }
    const t = searchParams.get("target");
    if (t === "student" || t === "personel") {
      setGhostTarget(t);
    }
  }, [searchParams]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [portalBusy, setPortalBusy] = useState<PortalView | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ProfileSummary | null>(null);

  const [username, setUsername] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [telefon, setTelefon] = useState("");
  const [cepTelefon, setCepTelefon] = useState("");
  const [initialContact, setInitialContact] = useState({
    username: "",
    firstName: "",
    lastName: "",
    email: "",
    telefon: "",
    cepTelefon: "",
  });

  const fileRef = useRef<HTMLInputElement>(null);

  const loadSummary = useCallback(() => {
    void fetchProfileSummary().then((res) => {
      if (res.success && res.summary) {
        setSummary(res.summary);
      }
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchMyProfile(), fetchProfileSummary()])
      .then(([meRes, sumRes]) => {
        if (cancelled) return;
        if (meRes.success && meRes.user) {
          const u = meRes.user;
          const next = {
            username: u.username || "",
            firstName: u.first_name || "",
            lastName: u.last_name || "",
            email: u.email || "",
            telefon: formatPhone(u.personel_sabit_telefon || ""),
            cepTelefon: formatPhone(u.personel_telefon || ""),
          };
          setUsername(next.username);
          setFirstName(next.firstName);
          setLastName(next.lastName);
          setEmail(next.email);
          setTelefon(next.telefon);
          setCepTelefon(next.cepTelefon);
          setInitialContact(next);
        } else {
          setError(meRes.error || "Profil bilgileri yüklenemedi.");
        }
        if (sumRes.success && sumRes.summary) {
          setSummary(sumRes.summary);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const isContactDirty = useMemo(() => {
    return (
      username.trim() !== initialContact.username ||
      firstName.trim() !== initialContact.firstName ||
      lastName.trim() !== initialContact.lastName ||
      email.trim() !== initialContact.email ||
      telefon.trim() !== initialContact.telefon ||
      cepTelefon.trim() !== initialContact.cepTelefon
    );
  }, [username, firstName, lastName, email, telefon, cepTelefon, initialContact]);

  const { leaveDialogProps, markClean } = useUnsavedChangesGuard({
    isDirty: isContactDirty && tab === "contact",
  });

  const displayName =
    `${firstName || user?.first_name || ""} ${lastName || user?.last_name || ""}`.trim() ||
    user?.username ||
    "Yönetici";

  const roleLabel = user?.is_superuser
    ? "Süper Admin"
    : user?.role_name || summary?.account.role_name || "Yönetici";

  const photoUrl = resolveMediaUrl(user?.personel_fotograf);

  const checklist = useMemo(() => {
    const items = [
      {
        id: "photo",
        label: "Profil fotoğrafı tanımlı",
        done: Boolean(photoUrl),
        action: () => fileRef.current?.click(),
      },
      {
        id: "fullname",
        label: "Ad ve soyad eksiksiz",
        done: Boolean(firstName.trim() && lastName.trim()),
        action: () => setTab("contact"),
      },
      {
        id: "email",
        label: "E-posta adresi tanımlı",
        done: Boolean(email.trim()),
        action: () => setTab("contact"),
      },
      {
        id: "mobile",
        label: "Cep telefonu tanımlı",
        done: Boolean(cepTelefon.trim()),
        action: () => setTab("contact"),
      },
      {
        id: "password",
        label: "Özel şifre belirlenmiş",
        done: !user?.must_change_password,
        action: () => setTab("security"),
      },
    ];
    const doneCount = items.filter((i) => i.done).length;
    const pct = Math.round((doneCount / items.length) * 100);
    return { items, doneCount, pct };
  }, [photoUrl, firstName, lastName, email, cepTelefon, user?.must_change_password]);

  const handleSaveContact = async (e: FormEvent) => {
    e.preventDefault();
    if (!isContactDirty) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    const payload = {
      username: username.trim(),
      first_name: firstName.trim(),
      last_name: lastName.trim(),
      email: email.trim(),
      telefon: telefon.trim(),
      cep_telefon: cepTelefon.trim(),
      personel_email: email.trim(),
    };
    const res = await updateMyProfile(payload);
    setSaving(false);
    if (res.success) {
      markClean();
      setInitialContact({
        username: payload.username,
        firstName: payload.first_name,
        lastName: payload.last_name,
        email: payload.email,
        telefon: payload.telefon,
        cepTelefon: payload.cep_telefon,
      });
      setMessage("Hesap ve iletişim bilgileriniz kaydedildi.");
      await checkAuth();
      loadSummary();
    } else {
      setError(res.error || "Bilgiler kaydedilemedi.");
    }
  };

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoBusy(true);
    setError(null);
    setMessage(null);
    const res = await uploadMyAvatar(file);
    setPhotoBusy(false);
    if (res.success) {
      setMessage("Profil fotoğrafınız güncellendi.");
      await checkAuth();
      loadSummary();
    } else {
      setError(res.error || "Fotoğraf yüklenemedi.");
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  const handlePhotoDelete = async () => {
    if (!confirm("Profil fotoğrafınızı kaldırmak istiyor musunuz?")) return;
    setPhotoBusy(true);
    setError(null);
    setMessage(null);
    const res = await deleteMyAvatar();
    setPhotoBusy(false);
    if (res.success) {
      setMessage("Profil fotoğrafı kaldırıldı.");
      await checkAuth();
      loadSummary();
    } else {
      setError(res.error || "Fotoğraf kaldırılamadı.");
    }
  };

  const handleQuickPortal = async (view: PortalView) => {
    setPortalBusy(view);
    const res = await activatePortal(view);
    if (!res.success) {
      setError(res.error || "Portal açılamadı.");
      setPortalBusy(null);
      return;
    }
    await checkAuth();
    window.location.assign(portalHomePath(view));
  };

  const handleLogout = () => {
    void logout().then(() => router.push("/login"));
  };

  if (!user) return null;

  if (loading) {
    return (
      <div className="apf-hub">
        <div className="apf-cover-card" style={{ height: 210, opacity: 0.7 }} />
      </div>
    );
  }

  return (
    <div className="apf-hub">
      <UnsavedChangesModal {...leaveDialogProps} />

      {user.must_change_password && (
        <div className="apf-alert is-warn" role="status">
          <span className="apf-alert-lead">
            <ShieldAlert size={17} aria-hidden />
            <span>Güvenliğiniz için varsayılan şifrenizi güncellemeniz önerilir.</span>
          </span>
          <button
            type="button"
            className="apf-btn apf-btn-primary"
            style={{ minHeight: 30, padding: "0 12px", fontSize: 12 }}
            onClick={() => setTab("security")}
          >
            Şimdi Değiştir
          </button>
        </div>
      )}

      {message && (
        <div className="apf-alert is-success" role="status">
          <span className="apf-alert-lead">
            <CheckCircle2 size={17} aria-hidden />
            <span>{message}</span>
          </span>
          <button
            type="button"
            className="apf-alert-close"
            aria-label="Kapat"
            onClick={() => setMessage(null)}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {error && (
        <div className="apf-alert is-error" role="alert">
          <span className="apf-alert-lead">
            <AlertTriangle size={17} aria-hidden />
            <span>{error}</span>
          </span>
          <button
            type="button"
            className="apf-alert-close"
            aria-label="Kapat"
            onClick={() => setError(null)}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* ─── Kimlik Kapak Kartı ─── */}
      <section className="apf-cover-card" aria-label="Yönetici kimlik kartı">
        <div className="apf-banner" aria-hidden />
        <div className="apf-identity">
          <div className="apf-identity-left">
            <div className="apf-avatar-frame">
              {photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photoUrl} alt={displayName} className="apf-avatar-img" />
              ) : (
                <div className="apf-avatar-initials">
                  {getInitials(firstName || user.first_name, lastName || user.last_name, user.username)}
                </div>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="apf-file-input"
                onChange={handlePhotoChange}
              />
              <button
                type="button"
                className="apf-cam-btn"
                disabled={photoBusy}
                onClick={() => fileRef.current?.click()}
                title="Fotoğraf yükle veya değiştir"
                aria-label="Profil fotoğrafını değiştir"
              >
                <Camera size={15} strokeWidth={2.2} />
              </button>
            </div>

            <div className="apf-identity-meta">
              <div className="apf-identity-badges">
                <span className="apf-role-pill">
                  <ShieldCheck size={12} aria-hidden />
                  <span>{roleLabel}</span>
                </span>
                <span className={`apf-pct-pill ${checklist.pct < 100 ? "is-warn" : ""}`}>
                  Profil %{checklist.pct}
                </span>
              </div>
              <h1 className="apf-identity-name">{displayName}</h1>
              <p className="apf-identity-sub">
                <span>@{username || user.username}</span>
                {email ? <span>· {email}</span> : null}
                {activeKurum?.ad ? <span>· {activeKurum.ad}</span> : null}
                {activeSube?.ad ? <span>/ {activeSube.ad}</span> : null}
              </p>
            </div>
          </div>

          <div className="apf-identity-actions">
            {photoUrl ? (
              <button
                type="button"
                className="apf-btn apf-btn-danger-ghost"
                disabled={photoBusy}
                onClick={() => void handlePhotoDelete()}
              >
                <Trash2 size={14} aria-hidden />
                <span>Fotoğrafı Kaldır</span>
              </button>
            ) : null}
            <Link href="/dashboard" className="apf-btn apf-btn-ghost">
              <ArrowLeft size={14} aria-hidden />
              <span>Panele Dön</span>
            </Link>
          </div>
        </div>
      </section>

      {/* ─── Ana 2 Sütunlu Hub ─── */}
      <div className="apf-layout">
        <section className="apf-main-card" aria-label="Yönetici profil ayarları">
          <div className="apf-tabs" role="tablist" aria-label="Profil sekmeleri">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "contact"}
              className={`apf-tab ${tab === "contact" ? "is-active" : ""}`}
              onClick={() => setTab("contact")}
            >
              <UserIcon size={15} aria-hidden />
              <span>Kişisel & İletişim</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "security"}
              className={`apf-tab ${tab === "security" ? "is-active" : ""}`}
              onClick={() => setTab("security")}
            >
              <ShieldCheck size={15} aria-hidden />
              <span>Güvenlik & Dijital Veriler</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "portals"}
              className={`apf-tab ${tab === "portals" ? "is-active" : ""}`}
              onClick={() => setTab("portals")}
            >
              <Layers size={15} aria-hidden />
              <span>Portal & Yetkiler</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "preferences"}
              className={`apf-tab ${tab === "preferences" ? "is-active" : ""}`}
              onClick={() => setTab("preferences")}
            >
              <Palette size={15} aria-hidden />
              <span>Görünüm & Tercihler</span>
            </button>
            {user.can_impersonate && (
              <button
                type="button"
                role="tab"
                aria-selected={tab === "ghost"}
                className={`apf-tab is-ghost-tab ${tab === "ghost" ? "is-active" : ""}`}
                onClick={() => setTab("ghost")}
              >
                <Ghost size={15} aria-hidden />
                <span>Hayalet Kullanıcı</span>
              </button>
            )}
          </div>

          {/* SEKME 1: Kişisel & İletişim */}
          {tab === "contact" && (
            <form onSubmit={handleSaveContact} className="apf-tab-body">
              <div className="apf-section-head">
                <h2>Kişisel & İletişim Bilgileri</h2>
                <p>
                  Yönetici hesabınıza ait ad, kullanıcı adı, e-posta ve iletişim numaralarını
                  güncelleyin.
                </p>
              </div>

              <div className="apf-form-grid">
                <div className="apf-field">
                  <label htmlFor="apf-first">Ad</label>
                  <div className="apf-input-wrap">
                    <span className="apf-input-lead">
                      <UserIcon size={16} aria-hidden />
                    </span>
                    <input
                      id="apf-first"
                      type="text"
                      className="apf-input"
                      value={firstName}
                      onChange={(e) => setFirstName(formatNameInputTr(e.target.value))}
                      placeholder="Adınız"
                    />
                  </div>
                </div>

                <div className="apf-field">
                  <label htmlFor="apf-last">Soyad</label>
                  <div className="apf-input-wrap">
                    <span className="apf-input-lead">
                      <UserIcon size={16} aria-hidden />
                    </span>
                    <input
                      id="apf-last"
                      type="text"
                      className="apf-input"
                      value={lastName}
                      onChange={(e) => setLastName(formatNameInputTr(e.target.value))}
                      placeholder="Soyadınız"
                    />
                  </div>
                </div>

                <div className="apf-field">
                  <label htmlFor="apf-username">Kullanıcı adı</label>
                  <div className="apf-input-wrap">
                    <span className="apf-input-lead">
                      <UserIcon size={16} aria-hidden />
                    </span>
                    <input
                      id="apf-username"
                      type="text"
                      className="apf-input"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div className="apf-field">
                  <label htmlFor="apf-email">E-posta adresi</label>
                  <div className="apf-input-wrap">
                    <span className="apf-input-lead">
                      <Mail size={16} aria-hidden />
                    </span>
                    <input
                      id="apf-email"
                      type="email"
                      className="apf-input"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="yonetici@kurum.com"
                    />
                  </div>
                </div>

                <div className="apf-field">
                  <label htmlFor="apf-mobile">Cep telefonu</label>
                  <div className="apf-input-wrap">
                    <span className="apf-input-lead">
                      <Smartphone size={16} aria-hidden />
                    </span>
                    <input
                      id="apf-mobile"
                      type="tel"
                      className="apf-input"
                      value={cepTelefon}
                      onChange={(e) => setCepTelefon(formatPhone(e.target.value))}
                      placeholder="05XX XXX XX XX"
                    />
                  </div>
                </div>

                <div className="apf-field">
                  <label htmlFor="apf-phone">Sabit telefon</label>
                  <div className="apf-input-wrap">
                    <span className="apf-input-lead">
                      <Phone size={16} aria-hidden />
                    </span>
                    <input
                      id="apf-phone"
                      type="tel"
                      className="apf-input"
                      value={telefon}
                      onChange={(e) => setTelefon(formatPhone(e.target.value))}
                      placeholder="0212 XXX XX XX"
                    />
                  </div>
                </div>
              </div>

              <div className="apf-form-foot">
                <span className={`apf-dirty-note ${isContactDirty ? "is-dirty" : ""}`}>
                  {isContactDirty ? "Kaydedilmemiş değişiklikler var" : "Tüm bilgiler güncel"}
                </span>
                <button
                  type="submit"
                  className="apf-btn apf-btn-primary"
                  disabled={!isContactDirty || saving}
                >
                  <Save size={15} aria-hidden />
                  <span>{saving ? "Kaydediliyor…" : "Değişiklikleri Kaydet"}</span>
                </button>
              </div>
            </form>
          )}

          {/* SEKME 2: Güvenlik & Dijital Veriler */}
          {tab === "security" && (
            <SecurityAuditTab
              summary={summary}
              onSuccess={(msg) => {
                setError(null);
                setMessage(msg);
              }}
              onError={(msg) => {
                setMessage(null);
                setError(msg);
              }}
              onRefreshSummary={loadSummary}
            />
          )}

          {/* SEKME 3: Portal & Yetkiler */}
          {tab === "portals" && (
            <PortalAndAccessTab
              summary={summary}
              onError={(msg) => {
                setMessage(null);
                setError(msg);
              }}
              onOpenStudentGhost={() => {
                setGhostTarget("student");
                setTab("ghost");
              }}
            />
          )}

          {/* SEKME 4: Görünüm & Tercihler */}
          {tab === "preferences" && (
            <div className="apf-tab-body">
              <div className="apf-section-head">
                <h3>Portal Görünümü</h3>
                <p>
                  Seçiminiz tarayıcınızda saklanır ve tüm yönetici portalı ekranlarına anında
                  uygulanır.
                </p>
              </div>

              <div className="apf-theme-grid">
                <button
                  type="button"
                  className={`apf-theme-card ${theme === "light" ? "is-selected" : ""}`}
                  onClick={() => setTheme("light")}
                >
                  <div className="apf-theme-preview is-light" aria-hidden>
                    <i />
                    <b />
                  </div>
                  <div className="apf-theme-label">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Sun size={15} aria-hidden /> Açık Tema
                    </span>
                    {theme === "light" ? <Check size={16} aria-hidden /> : null}
                  </div>
                </button>

                <button
                  type="button"
                  className={`apf-theme-card ${theme === "dark" ? "is-selected" : ""}`}
                  onClick={() => setTheme("dark")}
                >
                  <div className="apf-theme-preview is-dark" aria-hidden>
                    <i />
                    <b />
                  </div>
                  <div className="apf-theme-label">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Moon size={15} aria-hidden /> Koyu Tema
                    </span>
                    {theme === "dark" ? <Check size={16} aria-hidden /> : null}
                  </div>
                </button>
              </div>

              <div className="apf-section-head" style={{ marginTop: 4 }}>
                <h3 style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                  <Keyboard size={16} aria-hidden /> Klavye Kısayolları
                </h3>
              </div>

              <div className="apf-shortcuts">
                <div className="apf-shortcut-row">
                  <span>Hızlı öğrenci/personel arama ve komut paleti</span>
                  <kbd>⌘K / Ctrl+K</kbd>
                </div>
                <div className="apf-shortcut-row">
                  <span>Sol yan menüyü daralt / genişlet</span>
                  <kbd>[ (TR: ⌥8 / AltGr+8)</kbd>
                </div>
                <div className="apf-shortcut-row">
                  <span>Açık menü veya pencereyi kapat</span>
                  <kbd>Esc</kbd>
                </div>
              </div>

              <div className="apf-danger-row">
                <div>
                  <strong>Oturumu Kapat</strong>
                  <span>Bu cihazdaki yönetici oturumunuzu güvenle sonlandırın.</span>
                </div>
                <button
                  type="button"
                  className="apf-btn apf-btn-danger-ghost"
                  onClick={handleLogout}
                >
                  <LogOut size={14} aria-hidden />
                  <span>Çıkış Yap</span>
                </button>
              </div>
            </div>
          )}

          {/* SEKME 5: Hayalet Kullanıcı */}
          {tab === "ghost" && user.can_impersonate && <GhostModeTab initialTarget={ghostTarget} />}
        </section>

        {/* Sağ Bento Yan Panel */}
        <aside className="apf-side" aria-label="Profil özeti ve hızlı geçiş">
          {/* Profil Tamamlama */}
          <section className="apf-side-card">
            <div className="apf-side-head">
              <h4>Profil Tamamlama</h4>
              <span>
                {checklist.doneCount}/{checklist.items.length}
              </span>
            </div>
            <div className="apf-prog-bar" aria-hidden>
              <span style={{ width: `${checklist.pct}%` }} />
            </div>
            <ul className="apf-check-list">
              {checklist.items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`apf-check-btn ${item.done ? "is-done" : ""}`}
                    onClick={item.action}
                  >
                    {item.done ? (
                      <CheckCircle2 size={15} color="#10b981" aria-hidden />
                    ) : (
                      <Circle size={15} color="#f59e0b" aria-hidden />
                    )}
                    <span>{item.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {/* Hızlı Portal Geçişi */}
          <section className="apf-side-card">
            <div className="apf-side-head">
              <h4>
                <Layers size={14} aria-hidden /> Hızlı Portal Geçişi
              </h4>
            </div>
            <div className="apf-quick-portals">
              <button
                type="button"
                className="apf-quick-portal-btn"
                disabled={portalBusy !== null}
                onClick={() => void handleQuickPortal("coach")}
              >
                <span>Koç Portalına Geç</span>
                <ArrowUpRight size={14} aria-hidden />
              </button>
              <button
                type="button"
                className="apf-quick-portal-btn"
                disabled={portalBusy !== null}
                onClick={() => void handleQuickPortal("muhasebe")}
              >
                <span>Muhasebe Portalına Geç</span>
                <ArrowUpRight size={14} aria-hidden />
              </button>
              {user.teacher_portal ? (
                <Link href="/ogretmen" className="apf-quick-portal-btn" style={{ textDecoration: "none" }}>
                  <span>Öğretmen Portalına Geç</span>
                  <ArrowUpRight size={14} aria-hidden />
                </Link>
              ) : null}
              {user.can_impersonate ? (
                <>
                  <button
                    type="button"
                    className="apf-quick-portal-btn"
                    onClick={() => {
                      setGhostTarget("student");
                      setTab("ghost");
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#059669" }}>
                      <GraduationCap size={14} aria-hidden /> Öğrenci Portalına Gir (Hayalet)
                    </span>
                    <ArrowUpRight size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="apf-quick-portal-btn"
                    onClick={() => {
                      setGhostTarget("personel");
                      setTab("ghost");
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#c2410c" }}>
                      <Ghost size={14} aria-hidden /> Personel Hayalet Girişi
                    </span>
                    <ArrowUpRight size={14} aria-hidden />
                  </button>
                </>
              ) : null}
            </div>
          </section>

          {/* Çalışma Bağlamı */}
          <section className="apf-side-card">
            <div className="apf-side-head">
              <h4>
                <Building2 size={14} aria-hidden /> Çalışma Bağlamı
              </h4>
            </div>
            <div className="apf-context-list">
              <div className="apf-context-row">
                <span>Kurum</span>
                <strong>{activeKurum?.ad || "—"}</strong>
              </div>
              <div className="apf-context-row">
                <span>Şube</span>
                <strong>{activeSube?.ad || "—"}</strong>
              </div>
              <div className="apf-context-row">
                <span>Eğitim Yılı</span>
                <strong>
                  {activeEgitimYili
                    ? `${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}`
                    : "—"}
                </strong>
              </div>
              <div className="apf-context-row">
                <span>Rol</span>
                <strong>{roleLabel}</strong>
              </div>
              <div className="apf-context-row">
                <span>Kayıt Tarihi</span>
                <strong>{formatDateTr(summary?.account.date_joined)}</strong>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
