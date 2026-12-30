'use client';

import { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, Loader2, LogOut } from 'lucide-react';
import { useAuth } from '@/lib/contexts/AuthContext';
import { stopImpersonation } from '@/lib/profile-api';
import './context-picker.css';

export default function ForcePasswordChangeModal() {
  const { user, checkAuth, logout } = useAuth();
  const [exitingGhost, setExitingGhost] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!currentPassword || !newPassword || !confirmPassword) {
      setError('Lütfen tüm alanları doldurun.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Yeni şifreler eşleşmiyor.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/api/change-password/', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
          new_password_confirm: confirmPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        await checkAuth();
      } else {
        setError(data.error || 'Şifre güncellenemedi.');
      }
    } catch {
      setError('Bağlantı hatası. Lütfen tekrar deneyin.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-picker-page" role="dialog" aria-modal="true" aria-labelledby="force-pw-title">
      <div className="auth-picker-card">
        <div className="auth-picker-head">
          <div className="auth-picker-icon" aria-hidden="true">
            <KeyRound size={24} />
          </div>
          <h1 id="force-pw-title" className="auth-picker-title">Şifrenizi Değiştirin</h1>
          <p className="auth-picker-sub">
            {user?.first_name ? `Merhaba ${user.first_name}, güvenlik` : 'Güvenlik'} gereği devam etmeden önce geçici şifrenizi yenilemeniz gerekiyor.
          </p>
        </div>

        <form className="auth-picker-body" onSubmit={handleSubmit}>
          {error ? (
            <div className="auth-picker-error" role="alert">{error}</div>
          ) : null}

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
            <span>Mevcut (Geçici) Şifre</span>
            <div style={{ position: 'relative' }}>
              <input
                type={showPass ? 'text' : 'password'}
                className="auth-picker-input"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                required
                disabled={submitting}
              />
              <button
                type="button"
                aria-label={showPass ? 'Şifreleri gizle' : 'Şifreleri göster'}
                onClick={() => setShowPass((v) => !v)}
                style={{ appearance: 'none', WebkitAppearance: 'none', position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', color: 'var(--ap-text-3)', cursor: 'pointer', padding: 4 }}
              >
                {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
            <span>Yeni Şifre</span>
            <input
              type={showPass ? 'text' : 'password'}
              className="auth-picker-input"
              style={{ paddingRight: 13 }}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              required
              disabled={submitting}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
            <span>Yeni Şifre (Tekrar)</span>
            <input
              type={showPass ? 'text' : 'password'}
              className="auth-picker-input"
              style={{ paddingRight: 13 }}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              required
              disabled={submitting}
            />
          </label>

          <button type="submit" className="auth-picker-primary" disabled={submitting} style={{ marginTop: 6 }}>
            {submitting ? <Loader2 size={16} className="animate-spin" /> : null}
            <span>{submitting ? 'Kaydediliyor…' : 'Şifreyi Güncelle ve Devam Et'}</span>
          </button>
        </form>

        <div className="auth-picker-foot">
          <span>{user?.username}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {user?.impersonation?.active ? (
              <button
                type="button"
                className="auth-picker-logout"
                disabled={exitingGhost}
                onClick={() => {
                  setExitingGhost(true);
                  void stopImpersonation().then(async (res) => {
                    if (res.success) {
                      await checkAuth();
                      window.location.assign(res.redirect_path || '/dashboard');
                    } else {
                      setError(res.error || 'Yönetici oturumuna dönülemedi.');
                      setExitingGhost(false);
                    }
                  });
                }}
              >
                {exitingGhost ? <Loader2 size={14} className="animate-spin" /> : <ArrowLeft size={14} />}
                <span>Yöneticiye Dön</span>
              </button>
            ) : null}
            <button
              type="button"
              className="auth-picker-logout"
              onClick={() => {
                void logout().then(() => {
                  window.location.href = '/?giris=1';
                });
              }}
            >
              <LogOut size={14} />
              <span>Çıkış Yap</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
