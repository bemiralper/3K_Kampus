"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  Keyboard,
  Lock,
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
import { useCoachTheme } from "@/hooks/useCoachTheme";
import CoachProfilNav from "@/components/coach/CoachProfilNav";
import CoachAvatar from "@/components/coach/CoachAvatar";
import {
  changePassword,
  deleteCoachPhoto,
  fetchCoachMe,
  fetchCoachMeStats,
  updateCoachMe,
  uploadCoachPhoto,
  type CoachMeProfile,
  type CoachSelfStats,
} from "@/lib/coach-profile-api";
import "./profil.css";

type SettingsTab = "contact" | "security" | "preferences";

export default function CoachProfilPage() {
  const router = useRouter();
  const { user, checkAuth, logout } = useAuth();
  const { activeKurum, activeSube, activeEgitimYili } = useKurum();
  const { theme, setTheme } = useCoachTheme();

  const [tab, setTab] = useState<SettingsTab>("contact");
  const [profile, setProfile] = useState<CoachMeProfile | null>(null);
  const [stats, setStats] = useState<CoachSelfStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [cepTelefon, setCepTelefon] = useState("");
  const [telefon, setTelefon] = useState("");
  const [email, setEmail] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordConfirm, setNewPasswordConfirm] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Promise.all([fetchCoachMe(), fetchCoachMeStats()])
      .then(([meRes, statsRes]) => {
        if (meRes.success && meRes.data) {
          setProfile(meRes.data);
          setCepTelefon(meRes.data.cep_telefon || "");
          setTelefon(meRes.data.telefon || "");
          setEmail(meRes.data.email || "");
        } else {
          setError(meRes.error || "Profil yüklenemedi.");
        }
        if (statsRes.success && statsRes.data) {
          setStats(statsRes.data);
        }
      })
      .catch(() => setError("Profil yüklenemedi."))
      .finally(() => setLoading(false));
  }, []);

  const photoSrc = profile?.teacher_fotograf || user?.personel_fotograf;

  const isContactDirty = useMemo(() => {
    if (!profile) return false;
    return (
      cepTelefon !== (profile.cep_telefon || "") ||
      telefon !== (profile.telefon || "") ||
      email !== (profile.email || "")
    );
  }, [profile, cepTelefon, telefon, email]);

  const pwRules = useMemo(() => {
    return {
      len: newPassword.length >= 8,
      caseMix: /[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword),
      numOrSym: /\d/.test(newPassword) || /[^A-Za-z0-9]/.test(newPassword),
      match: newPassword.length > 0 && newPassword === newPasswordConfirm,
    };
  }, [newPassword, newPasswordConfirm]);

  const checklist = useMemo(() => {
    const items = [
      {
        id: "photo",
        label: "Profil fotoğrafı yüklü",
        done: Boolean(photoSrc),
        action: () => fileRef.current?.click(),
      },
      {
        id: "mobile",
        label: "Cep telefonu girili",
        done: Boolean((profile?.cep_telefon || "").trim()),
        action: () => setTab("contact"),
      },
      {
        id: "email",
        label: "E-posta adresi tanımlı",
        done: Boolean((profile?.email || "").trim()),
        action: () => setTab("contact"),
      },
      {
        id: "password",
        label: "Özel şifre belirlendi",
        done: !user?.must_change_password,
        action: () => setTab("security"),
      },
    ];
    const doneCount = items.filter((i) => i.done).length;
    const pct = Math.round((doneCount / items.length) * 100);
    return { items, doneCount, pct };
  }, [photoSrc, profile, user?.must_change_password]);

  const hwSuccessPct = useMemo(() => {
    if (!stats || stats.odevler.verilen.toplam === 0) return 0;
    return Math.round((stats.odevler.tamamlanan / stats.odevler.verilen.toplam) * 100);
  }, [stats]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!isContactDirty) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    const res = await updateCoachMe({ cep_telefon: cepTelefon, telefon, email });
    setSaving(false);
    if (res.success && res.data) {
      setProfile(res.data);
      setCepTelefon(res.data.cep_telefon || "");
      setTelefon(res.data.telefon || "");
      setEmail(res.data.email || "");
      setMessage("İletişim bilgileriniz kaydedildi.");
      await checkAuth();
    } else {
      setError(res.error || "Bilgiler kaydedilemedi.");
    }
  };

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user?.personel_id) return;
    setPhotoBusy(true);
    setError(null);
    setMessage(null);
    const res = await uploadCoachPhoto(user.personel_id, file);
    setPhotoBusy(false);
    if (res.success) {
      setMessage("Profil fotoğrafınız güncellendi.");
      const refreshed = await fetchCoachMe();
      if (refreshed.success && refreshed.data) setProfile(refreshed.data);
      await checkAuth();
    } else {
      setError(res.error || "Fotoğraf yüklenemedi.");
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  const handlePhotoDelete = async () => {
    if (!user?.personel_id || !confirm("Profil fotoğrafını kaldırmak istiyor musunuz?")) return;
    setPhotoBusy(true);
    setError(null);
    setMessage(null);
    const res = await deleteCoachPhoto(user.personel_id);
    setPhotoBusy(false);
    if (res.success) {
      setMessage("Profil fotoğrafı kaldırıldı.");
      const refreshed = await fetchCoachMe();
      if (refreshed.success && refreshed.data) setProfile(refreshed.data);
      await checkAuth();
    } else {
      setError(res.error || "Fotoğraf kaldırılamadı.");
    }
  };

  const handlePasswordSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (newPassword !== newPasswordConfirm) {
      setError("Yeni şifre ile şifre tekrarı birbiriyle eşleşmiyor.");
      return;
    }
    if (newPassword.length < 6) {
      setError("Yeni şifre en az 6 karakter olmalıdır.");
      return;
    }
    setPasswordSaving(true);
    const res = await changePassword({
      current_password: currentPassword,
      new_password: newPassword,
      new_password_confirm: newPasswordConfirm,
    });
    setPasswordSaving(false);
    if (res.success) {
      setMessage("Şifreniz başarıyla güncellendi.");
      setCurrentPassword("");
      setNewPassword("");
      setNewPasswordConfirm("");
      await checkAuth();
    } else {
      setError(res.error || "Şifre güncellenemedi.");
    }
  };

  const handleLogout = () => {
    logout().then(() => router.push("/login"));
  };

  if (loading) {
    return (
      <div className="cp-hub">
        <CoachProfilNav />
        <div className="cp-skeleton" style={{ height: 190 }} />
        <div className="cp-layout">
          <div className="cp-skeleton" style={{ height: 340 }} />
          <div className="cp-skeleton" style={{ height: 340 }} />
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="cp-hub">
        <CoachProfilNav />
        <div className="cp-alert is-error" role="alert">
          <span className="cp-alert-lead">
            <AlertTriangle size={16} aria-hidden />
            <span>{error || "Koç profili bulunamadı."}</span>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="cp-hub">
      <CoachProfilNav />

      {user?.must_change_password && (
        <div className="cp-alert is-warn" role="status">
          <span className="cp-alert-lead">
            <ShieldAlert size={17} aria-hidden />
            <span>Güvenliğiniz için varsayılan şifrenizi değiştirmeniz önerilir.</span>
          </span>
          <button
            type="button"
            className="cp-cta-btn"
            style={{ minHeight: 30, fontSize: 12 }}
            onClick={() => setTab("security")}
          >
            Şimdi Değiştir
          </button>
        </div>
      )}

      {message && (
        <div className="cp-alert is-success" role="status">
          <span className="cp-alert-lead">
            <CheckCircle2 size={17} aria-hidden />
            <span>{message}</span>
          </span>
          <button type="button" className="cp-alert-close" aria-label="Kapat" onClick={() => setMessage(null)}>
            <X size={16} />
          </button>
        </div>
      )}

      {error && (
        <div className="cp-alert is-error" role="alert">
          <span className="cp-alert-lead">
            <AlertTriangle size={17} aria-hidden />
            <span>{error}</span>
          </span>
          <button type="button" className="cp-alert-close" aria-label="Kapat" onClick={() => setError(null)}>
            <X size={16} />
          </button>
        </div>
      )}

      {/* ─── Cover Banner & Kimlik Kartı ─── */}
      <section className="cp-cover-card" aria-label="Koç kimlik kartı">
        <div className="cp-banner" aria-hidden />
        <div className="cp-identity">
          <div className="cp-identity-left">
            <div className="cp-avatar-wrap">
              <CoachAvatar src={photoSrc} name={profile.teacher_full_name} size="xl" />
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="cp-file-input"
                onChange={handlePhotoChange}
              />
              <button
                type="button"
                className="cp-cam-btn"
                disabled={photoBusy}
                onClick={() => fileRef.current?.click()}
                title="Fotoğraf yükle / değiştir"
                aria-label="Fotoğraf yükle veya değiştir"
              >
                <Camera size={14} strokeWidth={2.2} />
              </button>
            </div>

            <div className="cp-identity-meta">
              <div className="cp-identity-badges">
                <span className="cp-role-pill">Koç</span>
                <span className={`cp-pct-pill ${checklist.pct < 100 ? "is-warn" : ""}`}>
                  Profil %{checklist.pct}
                </span>
              </div>
              <h2 className="cp-identity-name">{profile.teacher_full_name}</h2>
              <p className="cp-identity-sub">
                @{user?.username}
                {activeKurum?.ad ? ` · ${activeKurum.ad}` : ""}
                {activeSube?.ad ? ` / ${activeSube.ad}` : ""}
              </p>
            </div>
          </div>

          <div className="cp-identity-actions">
            {photoSrc && (
              <button
                type="button"
                className="cp-ghost-btn"
                disabled={photoBusy}
                onClick={handlePhotoDelete}
              >
                <Trash2 size={14} aria-hidden />
                <span>Fotoğrafı Kaldır</span>
              </button>
            )}
            <Link href="/coach/profil/istatistikler" className="cp-cta-btn">
              <span>İstatistiklerim</span>
              <ArrowUpRight size={14} aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      {/* ─── Ana 2 Sütunlu Hub ─── */}
      <div className="cp-layout">
        {/* Sol: Sekmeli Ayar Kartı */}
        <section className="cp-settings-card" aria-label="Hesap ayarları">
          <div className="cp-tabs" role="tablist" aria-label="Ayar sekmeleri">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "contact"}
              className={`cp-tab ${tab === "contact" ? "is-active" : ""}`}
              onClick={() => setTab("contact")}
            >
              <UserIcon size={15} strokeWidth={2} aria-hidden />
              <span>Kişisel & İletişim</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "security"}
              className={`cp-tab ${tab === "security" ? "is-active" : ""}`}
              onClick={() => setTab("security")}
            >
              <ShieldCheck size={15} strokeWidth={2} aria-hidden />
              <span>Güvenlik & Şifre</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "preferences"}
              className={`cp-tab ${tab === "preferences" ? "is-active" : ""}`}
              onClick={() => setTab("preferences")}
            >
              <Palette size={15} strokeWidth={2} aria-hidden />
              <span>Görünüm & Tercihler</span>
            </button>
          </div>

          {/* SEKME 1: Kişisel & İletişim */}
          {tab === "contact" && (
            <form onSubmit={handleSave} className="cp-tab-body">
              <div className="cp-section-head">
                <h3>Kişisel & İletişim Bilgileri</h3>
                <p>Veli ve öğrenci iletişiminde kullanılan bilgilerinizi güncel tutun.</p>
              </div>

              <div className="cp-form-grid">
                <div className="cp-field">
                  <label htmlFor="cp-mobile">Cep telefonu</label>
                  <div className="cp-input-wrap">
                    <span className="cp-input-lead"><Smartphone size={16} /></span>
                    <input
                      id="cp-mobile"
                      type="tel"
                      className="cp-input"
                      value={cepTelefon}
                      onChange={(e) => setCepTelefon(e.target.value)}
                      placeholder="05xx xxx xx xx"
                    />
                  </div>
                </div>

                <div className="cp-field">
                  <label htmlFor="cp-phone">Sabit telefon</label>
                  <div className="cp-input-wrap">
                    <span className="cp-input-lead"><Phone size={16} /></span>
                    <input
                      id="cp-phone"
                      type="tel"
                      className="cp-input"
                      value={telefon}
                      onChange={(e) => setTelefon(e.target.value)}
                      placeholder="İsteğe bağlı"
                    />
                  </div>
                </div>

                <div className="cp-field is-full">
                  <label htmlFor="cp-email">E-posta adresi</label>
                  <div className="cp-input-wrap">
                    <span className="cp-input-lead"><Mail size={16} /></span>
                    <input
                      id="cp-email"
                      type="email"
                      className="cp-input"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="ornek@kurum.com"
                    />
                  </div>
                </div>

                <div className="cp-field is-full">
                  <label htmlFor="cp-user">Kullanıcı adı (salt okunur)</label>
                  <div className="cp-input-wrap">
                    <span className="cp-input-lead"><UserIcon size={16} /></span>
                    <input
                      id="cp-user"
                      type="text"
                      className="cp-input"
                      value={user?.username || ""}
                      disabled
                    />
                  </div>
                </div>
              </div>

              <div className="cp-form-foot">
                <span className={`cp-dirty-note ${isContactDirty ? "is-dirty" : ""}`}>
                  {isContactDirty ? "Kaydedilmemiş değişiklikler var" : "Tüm bilgiler güncel"}
                </span>
                <button type="submit" className="cp-submit" disabled={!isContactDirty || saving}>
                  <Save size={15} strokeWidth={2} aria-hidden />
                  <span>{saving ? "Kaydediliyor…" : "Değişiklikleri Kaydet"}</span>
                </button>
              </div>
            </form>
          )}

          {/* SEKME 2: Güvenlik & Şifre */}
          {tab === "security" && (
            <form onSubmit={handlePasswordSave} className="cp-tab-body">
              <div className="cp-section-head">
                <h3>Şifre & Hesap Güvenliği</h3>
                <p>Hesabınızı korumak için güçlü ve benzersiz bir şifre belirleyin.</p>
              </div>

              <div className="cp-form-grid">
                <div className="cp-field is-full">
                  <label htmlFor="cp-pw-cur">Mevcut şifre</label>
                  <div className="cp-input-wrap">
                    <span className="cp-input-lead"><Lock size={16} /></span>
                    <input
                      id="cp-pw-cur"
                      type={showCurrent ? "text" : "password"}
                      className="cp-input has-trail"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                    />
                    <button
                      type="button"
                      className="cp-eye"
                      onClick={() => setShowCurrent((v) => !v)}
                      aria-label={showCurrent ? "Şifreyi gizle" : "Şifreyi göster"}
                    >
                      {showCurrent ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <div className="cp-field">
                  <label htmlFor="cp-pw-new">Yeni şifre</label>
                  <div className="cp-input-wrap">
                    <span className="cp-input-lead"><Lock size={16} /></span>
                    <input
                      id="cp-pw-new"
                      type={showNew ? "text" : "password"}
                      className="cp-input has-trail"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      autoComplete="new-password"
                      required
                    />
                    <button
                      type="button"
                      className="cp-eye"
                      onClick={() => setShowNew((v) => !v)}
                      aria-label={showNew ? "Şifreyi gizle" : "Şifreyi göster"}
                    >
                      {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <div className="cp-field">
                  <label htmlFor="cp-pw-rep">Yeni şifre (tekrar)</label>
                  <div className="cp-input-wrap">
                    <span className="cp-input-lead"><Lock size={16} /></span>
                    <input
                      id="cp-pw-rep"
                      type={showConfirm ? "text" : "password"}
                      className="cp-input has-trail"
                      value={newPasswordConfirm}
                      onChange={(e) => setNewPasswordConfirm(e.target.value)}
                      autoComplete="new-password"
                      required
                    />
                    <button
                      type="button"
                      className="cp-eye"
                      onClick={() => setShowConfirm((v) => !v)}
                      aria-label={showConfirm ? "Şifreyi gizle" : "Şifreyi göster"}
                    >
                      {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="cp-pw-rules" aria-label="Şifre gereksinimleri">
                <span className={`cp-pw-rule ${pwRules.len ? "is-ok" : ""}`}>
                  {pwRules.len ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                  En az 8 karakter
                </span>
                <span className={`cp-pw-rule ${pwRules.caseMix ? "is-ok" : ""}`}>
                  {pwRules.caseMix ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                  Büyük ve küçük harf
                </span>
                <span className={`cp-pw-rule ${pwRules.numOrSym ? "is-ok" : ""}`}>
                  {pwRules.numOrSym ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                  Rakam veya sembol
                </span>
                <span className={`cp-pw-rule ${pwRules.match ? "is-ok" : ""}`}>
                  {pwRules.match ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                  Şifreler eşleşiyor
                </span>
              </div>

              <div className="cp-form-foot">
                <span className="cp-dirty-note">Güncelleme anında aktif olur</span>
                <button type="submit" className="cp-submit" disabled={passwordSaving}>
                  <ShieldCheck size={15} strokeWidth={2} aria-hidden />
                  <span>{passwordSaving ? "Güncelleniyor…" : "Şifreyi Güncelle"}</span>
                </button>
              </div>
            </form>
          )}

          {/* SEKME 3: Görünüm & Tercihler */}
          {tab === "preferences" && (
            <div className="cp-tab-body">
              <div className="cp-section-head">
                <h3>Portal Görünümü</h3>
                <p>Seçiminiz tarayıcınızda saklanır ve tüm koçluk ekranlarına uygulanır.</p>
              </div>

              <div className="cp-theme-grid">
                <button
                  type="button"
                  className={`cp-theme-card ${theme === "light" ? "is-selected" : ""}`}
                  onClick={() => setTheme("light")}
                >
                  <div className="cp-theme-preview is-light" aria-hidden>
                    <i />
                    <b />
                  </div>
                  <div className="cp-theme-label">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Sun size={15} /> Açık Mod
                    </span>
                    {theme === "light" && <Check size={16} />}
                  </div>
                </button>

                <button
                  type="button"
                  className={`cp-theme-card ${theme === "dark" ? "is-selected" : ""}`}
                  onClick={() => setTheme("dark")}
                >
                  <div className="cp-theme-preview is-dark" aria-hidden>
                    <i />
                    <b />
                  </div>
                  <div className="cp-theme-label">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Moon size={15} /> Karanlık Mod
                    </span>
                    {theme === "dark" && <Check size={16} />}
                  </div>
                </button>
              </div>

              <div className="cp-section-head" style={{ marginTop: 4 }}>
                <h3 style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                  <Keyboard size={16} aria-hidden /> Klavye Kısayolları
                </h3>
              </div>

              <div className="cp-shortcuts">
                <div className="cp-shortcut-row">
                  <span>Hızlı arama ve komut paleti</span>
                  <kbd>⌘K / Ctrl+K</kbd>
                </div>
                <div className="cp-shortcut-row">
                  <span>Sol yan menüyü daralt / genişlet</span>
                  <kbd>[</kbd>
                </div>
              </div>

              <div className="cp-danger-row">
                <div>
                  <strong>Oturumu Kapat</strong>
                  <span>Bu cihazdaki aktif koçluk oturumunuzu güvenle sonlandırın.</span>
                </div>
                <button type="button" className="cp-logout-btn" onClick={handleLogout}>
                  <LogOut size={14} aria-hidden />
                  <span>Çıkış Yap</span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Sağ: Canlı Koç Yan Paneli */}
        <aside className="cp-side" aria-label="Profil özeti ve bağlam">
          {/* Profil Tamamlama */}
          <section className="cp-side-card">
            <div className="cp-side-head">
              <h4>Profil Tamamlama</h4>
              <span>
                {checklist.doneCount}/{checklist.items.length}
              </span>
            </div>
            <div className="cp-prog-bar" aria-hidden>
              <span style={{ width: `${checklist.pct}%` }} />
            </div>
            <ul className="cp-check-list">
              {checklist.items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`cp-check-btn ${item.done ? "is-done" : ""}`}
                    onClick={item.action}
                  >
                    {item.done ? (
                      <CheckCircle2 size={15} color="var(--coach-good)" aria-hidden />
                    ) : (
                      <Circle size={15} color="var(--coach-warn)" aria-hidden />
                    )}
                    <span>{item.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {/* Hızlı Koçluk Özeti */}
          <section className="cp-side-card">
            <div className="cp-side-head">
              <h4>Koçluk Özeti</h4>
              <Link href="/coach/profil/istatistikler" className="cp-cta-btn" style={{ minHeight: 26, padding: "0 9px", fontSize: 11 }}>
                Tümü
              </Link>
            </div>
            <div className="cp-mini-stats">
              <div className="cp-mini-stat">
                <strong>{profile.current_student_count}</strong>
                <span>Aktif öğrenci</span>
              </div>
              <div className="cp-mini-stat">
                <strong>{profile.available_capacity}</strong>
                <span>Boş kapasite</span>
              </div>
              <div className="cp-mini-stat">
                <strong>{stats?.odevler.verilen.bu_ay ?? 0}</strong>
                <span>Bu ay ödev</span>
              </div>
              <div className="cp-mini-stat">
                <strong>%{hwSuccessPct}</strong>
                <span>Ödev başarısı</span>
              </div>
            </div>
          </section>

          {/* Çalışma Bağlamı */}
          <section className="cp-side-card">
            <div className="cp-side-head">
              <h4 style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Building2 size={15} aria-hidden /> Çalışma Bağlamı
              </h4>
            </div>
            <div className="cp-context-list">
              <div className="cp-context-row">
                <span>Kurum</span>
                <strong>{activeKurum?.ad || "—"}</strong>
              </div>
              <div className="cp-context-row">
                <span>Şube</span>
                <strong>{activeSube?.ad || "—"}</strong>
              </div>
              <div className="cp-context-row">
                <span>Eğitim Yılı</span>
                <strong>
                  {activeEgitimYili
                    ? `${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}`
                    : "—"}
                </strong>
              </div>
              <div className="cp-context-row">
                <span>Rol</span>
                <strong>{user?.role_code === "koc" ? "Koç" : user?.role_code || "Personel"}</strong>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
