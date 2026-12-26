'use client';

import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  BookMarked,
  ChevronDown,
  ChevronUp,
  Library,
  Target,
  User,
} from 'lucide-react';
import type {
  CoachAttendanceEvent,
  CoachStudentProfileData,
  Student360TabId,
} from '@/lib/coach-api';
import { COACH_RISK_LABELS, normalizeCoachRiskLevel } from '@/lib/coach-constants';
import { resolveCoachStudentGradeLevel } from '@/lib/coach-student-display';
import CoachStudentAvatar from '@/components/coach/students/CoachStudentAvatar';
import PhoneContactLinks from '@/components/coach/PhoneContactLinks';

type PanelId = Exclude<Student360TabId, 'genel'>;

interface WorkspaceContextRailProps {
  profile: CoachStudentProfileData;
  onNavigateTab: (tab: PanelId) => void;
  onOpenProfile?: () => void;
}

const KIND_LABEL: Record<string, string> = {
  late: 'Geç geldi',
  absent: 'Gelmedi',
  exit: 'Çıkış',
};

function fmtDate(d?: string | null) {
  if (!d) return '—';
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export default function WorkspaceContextRail({
  profile,
  onNavigateTab,
  onOpenProfile,
}: WorkspaceContextRailProps) {
  const { student, risk, attendance } = profile;
  const [mobileOpen, setMobileOpen] = useState(false);
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [attendanceKind, setAttendanceKind] = useState<'all' | 'late' | 'absent' | 'exit'>('all');

  const sinifLabel =
    typeof student.sinif === 'string' ? student.sinif : student.sinif?.ad ?? null;
  const seviyeLabel = resolveCoachStudentGradeLevel(student);
  const riskLevel = normalizeCoachRiskLevel(risk?.level ?? risk?.label);

  const ov = asRecord(profile.overview);
  const hedef = asRecord(ov?.hedef);
  const hedefText = (hedef?.text as string | undefined) || profile.coach_context?.hedef || null;

  const veliAd = student.veli_adi || student.veli?.ad || student.veli_ad_soyad || null;
  const veliTuru =
    student.veli?.veli_turu_display ??
    student.veliler?.find((v) => v.varsayilan)?.veli_turu_display ??
    student.veliler?.[0]?.veli_turu_display ??
    'Veli';
  const veliTelefon = student.veli_telefon || student.veli?.telefon || null;
  const veliId =
    student.veli?.id ??
    student.veliler?.find((v) => v.varsayilan)?.id ??
    student.veliler?.[0]?.id ??
    undefined;

  const attEvents = useMemo(() => {
    const rows = attendance?.events ?? [];
    if (attendanceKind === 'all') return rows;
    return rows.filter((row) => row.kind === attendanceKind);
  }, [attendance?.events, attendanceKind]);

  return (
    <aside className="s360r-rail" aria-label="Öğrenci bağlam paneli">
      <div className="s360r-card s360r-rail-card">
        <div className="s360r-rail-identity">
          <CoachStudentAvatar
            ad={student.ad}
            soyad={student.soyad}
            profilFoto={student.profil_foto}
            size="md"
            highRisk={riskLevel === 'high'}
            enableLightbox
            altName={student.full_name}
          />
          <div className="s360r-rail-identity-info">
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--coach-text)', marginTop: 0 }}>
              {[seviyeLabel, sinifLabel].filter(Boolean).join(' · ') || 'Sınıf bilgisi yok'}
            </span>
            <span>
              {[student.alan?.ad, student.okul_no ? `#${student.okul_no}` : null]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
        </div>

        <button
          type="button"
          className="s360r-rail-toggle"
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((o) => !o)}
        >
          <span>İletişim, yoklama ve detaylar</span>
          {mobileOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        <div className={`s360r-rail-collapsible${mobileOpen ? ' is-open' : ''}`}>
          <div className="s360r-meta-chips">
            {student.okul_no && <span className="s360r-meta-chip">#{student.okul_no}</span>}
            {profile.coach_context?.coach_name && (
              <span className="s360r-meta-chip">
                <User size={11} />
                {profile.coach_context.coach_name}
              </span>
            )}
          </div>

          {hedefText && (
            <div className="s360r-rail-section">
              <div className="s360r-rail-label">
                <span>Hedef</span>
                <Target size={13} />
              </div>
              <p className="s360r-rail-goal">{hedefText}</p>
            </div>
          )}

          <div className="s360r-rail-section">
            <div className="s360r-rail-label">
              <span>Hızlı İletişim</span>
              <button
                type="button"
                className="s360r-rail-link"
                onClick={() => onNavigateTab('mesajlar')}
              >
                Sohbetler
              </button>
            </div>

            <div className="s360r-contact-row">
              <div className="s360r-contact-head">
                <span className="s360r-contact-name">{student.full_name}</span>
                <span className="s360r-contact-role">Öğrenci</span>
              </div>
              {student.telefon ? (
                <PhoneContactLinks
                  phone={student.telefon}
                  ogrenciId={student.id}
                  contactLabel={student.full_name}
                />
              ) : (
                <p className="s360r-rail-muted">Telefon kayıtlı değil</p>
              )}
            </div>

            <div className="s360r-contact-row">
              <div className="s360r-contact-head">
                <span className="s360r-contact-name">{veliAd || 'Kayıt yok'}</span>
                <span className="s360r-contact-role">{veliTuru}</span>
              </div>
              {veliTelefon ? (
                <PhoneContactLinks
                  phone={veliTelefon}
                  ogrenciId={student.id}
                  veliId={veliId}
                  contactLabel={veliAd ? `${veliAd} (veli)` : 'Veli'}
                />
              ) : (
                <p className="s360r-rail-muted">Veli telefonu kayıtlı değil</p>
              )}
            </div>
          </div>

          <div className="s360r-rail-section">
            <div className="s360r-rail-label">
              <span>Yoklama</span>
              <button
                type="button"
                className="s360r-rail-link"
                onClick={() => setAttendanceOpen(true)}
              >
                Detay →
              </button>
            </div>
            <button
              type="button"
              className="s360r-att-grid"
              onClick={() => setAttendanceOpen(true)}
              aria-label="Devamsızlık detaylarını aç"
            >
              <span className="s360r-att-cell is-late">
                <b>{attendance?.late ?? 0}</b>
                <span>Geç</span>
              </span>
              <span className="s360r-att-cell is-absent">
                <b>{attendance?.absent ?? 0}</b>
                <span>Yok</span>
              </span>
              <span className="s360r-att-cell">
                <b>{attendance?.exit ?? 0}</b>
                <span>Çıkış</span>
              </span>
            </button>
          </div>

          {riskLevel && risk?.reasons && risk.reasons.length > 0 && (
            <div className="s360r-rail-section">
              <div className="s360r-rail-label">
                <span>Risk ({COACH_RISK_LABELS[riskLevel]})</span>
                <AlertTriangle size={13} />
              </div>
              <ul className="s360r-risk-list">
                {risk.reasons.slice(0, 3).map((reason, i) => (
                  <li key={i}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="s360r-rail-section">
            <div className="s360r-rail-label">
              <span>Kayıtlar</span>
            </div>
            <div className="s360r-meta-chips">
              <button
                type="button"
                className="s360r-rail-profile-btn"
                onClick={() => (onOpenProfile ? onOpenProfile() : onNavigateTab('bilgi'))}
              >
                <Library size={13} />
                <span>Kimlik & Kütüphane</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {attendanceOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="coach-drawer-overlay" onClick={() => setAttendanceOpen(false)}>
            <div
              className="coach-drawer coach-drawer-wide"
              role="dialog"
              aria-modal="true"
              aria-labelledby="s360r-att-title"
              onClick={(e) => e.stopPropagation()}
            >
              <header className="coach-drawer-header">
                <div>
                  <span className="s360-eyebrow">Kütüphane ve sınıf</span>
                  <h2 className="coach-drawer-title" id="s360r-att-title">
                    Devamsızlık Detayı
                  </h2>
                </div>
                <button
                  type="button"
                  className="coach-drawer-close"
                  onClick={() => setAttendanceOpen(false)}
                  aria-label="Kapat"
                >
                  ×
                </button>
              </header>
              <div className="s360w-att-stats is-filter">
                {(['all', 'late', 'absent', 'exit'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    data-tone={kind === 'all' ? undefined : kind}
                    className={attendanceKind === kind ? 'is-on' : undefined}
                    onClick={() => setAttendanceKind(kind)}
                  >
                    <b>
                      {kind === 'all'
                        ? (attendance?.events.length ?? 0)
                        : kind === 'late'
                          ? attendance?.late ?? 0
                          : kind === 'absent'
                            ? attendance?.absent ?? 0
                            : attendance?.exit ?? 0}
                    </b>
                    <span>{kind === 'all' ? 'Tümü' : KIND_LABEL[kind]}</span>
                  </button>
                ))}
              </div>
              {attEvents.length === 0 ? (
                <p className="s360r-feed-empty">Bu seçimde kayıt yok.</p>
              ) : (
                <ul className="s360r-timeline" style={{ marginTop: 10 }}>
                  {attEvents.map((row: CoachAttendanceEvent, idx) => (
                    <li className="s360r-timeline-item" key={`${row.date}-${row.kind}-${idx}`}>
                      <span className="s360r-timeline-icon is-attendance">
                        {row.source === 'kutuphane' ? <Library size={14} /> : <BookMarked size={14} />}
                      </span>
                      <div className="s360r-timeline-body">
                        <strong>
                          {row.kind_label} · {row.source_label}
                        </strong>
                        <span>
                          {row.period ? `${row.period}` : ''}
                          {row.time ? `${row.period ? ' · ' : ''}${row.time}` : ''}
                          {row.note?.trim() ? ` — ${row.note.trim()}` : ''}
                        </span>
                      </div>
                      <span className="s360r-timeline-date">{fmtDate(row.date)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>,
          document.body
        )}
    </aside>
  );
}
