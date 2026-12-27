'use client';

import { useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Lock, User } from 'lucide-react';
import { useAuth } from '@/lib/contexts/AuthContext';
import { resolvePostLoginRedirect, STORAGE_POST_LOGIN_ROUTING } from '@/lib/post-login-routing';
import { mergeBranding, type KurumBranding } from '@/lib/kurum-branding';
import './login-modal.css';

type LoginFormProps = {
  branding: KurumBranding;
  kurumKod?: string;
  onSuccess?: () => void;
  compact?: boolean;
};

export default function LoginForm({ branding, kurumKod = '3K', onSuccess, compact }: LoginFormProps) {
  const router = useRouter();
  const { user, login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRedirecting, setIsRedirecting] = useState(false);

  const b = mergeBranding(branding);
  const theme = b.tema_rengi || '#0061a6';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    const result = await login(username, password);
    if (result.success) {
      setIsRedirecting(true);
      onSuccess?.();
      const loggedInUser = result.user ?? user;
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(STORAGE_POST_LOGIN_ROUTING, '1');
      }
      try {
        const nextPath = await resolvePostLoginRedirect(loggedInUser);
        if (typeof window !== 'undefined') {
          window.location.replace(nextPath);
        } else {
          router.replace(nextPath);
        }
      } finally {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.removeItem(STORAGE_POST_LOGIN_ROUTING);
        }
      }
    } else {
      setError(result.error || 'Giriş başarısız');
      setIsSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="lgn-form"
      style={{ '--lgn-theme': theme } as CSSProperties}
    >
      {isRedirecting ? (
        <div className="lgn-banner is-info" style={{ marginTop: 0 }} role="status">
          <Loader2 size={16} className="lgn-spin" style={{ flexShrink: 0, marginTop: 1 }} />
          <span>Paneliniz hazırlanıyor, yönlendiriliyorsunuz…</span>
        </div>
      ) : null}

      {error ? (
        <div className="lgn-banner is-error" style={{ marginTop: 0 }} role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="lgn-field">
        <label htmlFor="login-username" className="lgn-label">
          Kullanıcı Adı / E-posta / TC
        </label>
        <div className="lgn-input-wrap">
          <span className="lgn-input-icon" aria-hidden="true">
            <User size={17} strokeWidth={2} />
          </span>
          <input
            id="login-username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Kullanıcı adı, e-posta veya TC Kimlik No"
            required
            autoComplete="username"
            disabled={isSubmitting || isRedirecting}
            className="lgn-input"
          />
        </div>
      </div>

      <div className="lgn-field">
        <label htmlFor="login-password" className="lgn-label">
          Şifre
        </label>
        <div className="lgn-input-wrap">
          <span className="lgn-input-icon" aria-hidden="true">
            <Lock size={17} strokeWidth={2} />
          </span>
          <input
            id="login-password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Şifreniz"
            required
            autoComplete="current-password"
            disabled={isSubmitting || isRedirecting}
            className="lgn-input has-toggle"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
            aria-pressed={showPassword}
            className="lgn-eye-btn"
          >
            {showPassword ? <EyeOff size={17} strokeWidth={2} /> : <Eye size={17} strokeWidth={2} />}
          </button>
        </div>
      </div>

      <button
        type="submit"
        disabled={isSubmitting || isRedirecting}
        className="lgn-submit"
      >
        {isSubmitting || isRedirecting ? (
          <Loader2 size={17} className="lgn-spin" />
        ) : null}
        <span>
          {isRedirecting
            ? 'Yönlendiriliyorsunuz…'
            : isSubmitting
              ? 'Giriş yapılıyor…'
              : 'Giriş Yap'}
        </span>
        {!isSubmitting && !isRedirecting ? <ArrowRight size={17} strokeWidth={2.2} /> : null}
      </button>

      <p className="lgn-help">
        {!compact ? <span className="lgn-help-code">Kurum: {kurumKod}</span> : null}
        Şifrenizi unuttuysanız kurum yöneticinizle iletişime geçin.
      </p>
    </form>
  );
}
