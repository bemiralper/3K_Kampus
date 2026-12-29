'use client';

/**
 * Öğrenci 360 v3 — Sıfırdan temiz tasarım (eski .s360r-* / student360-redesign.css'ten %100 bağımsız).
 * Tek seviye 4 sekme (Özet · Ödev & Plan · Sınavlar · İletişim) + sade sağ bağlam sütunu.
 * Sözleşme / paket / ödeme özeti koç portalında gösterilmez.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CalendarPlus,
  Library,
  MessageSquare,
  MoreHorizontal,
  Pin,
  PinOff,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  fetchCoachStudentProfile,
  normalizeStudent360Tab,
  type CoachAttendanceEvent,
  type CoachStudentProfileData,
  type Student360ActionId,
} from '@/lib/coach-api';
import { COACH_RISK_LABELS, normalizeCoachRiskLevel } from '@/lib/coach-constants';
import { resolveCoachStudentGradeLevel } from '@/lib/coach-student-display';
import { isoToLocalDate } from '@/lib/date-utils';
import { APP_TIMEZONE } from '@/lib/format-date';
import { useAuth } from '@/lib/contexts/AuthContext';
import {
  isPinnedStudent,
  recordRecentVisit,
  togglePinnedStudent,
} from '@/lib/coach-students-prefs';
import { useCommunicationChat } from '@/components/communication/CommunicationChatProvider';
import CoachStudentAvatar from '@/components/coach/students/CoachStudentAvatar';
import PhoneContactLinks from '@/components/coach/PhoneContactLinks';
import GorusmeEkleDrawer from '@/components/coach/GorusmeEkleDrawer';
import RiskBildirDrawer from '@/components/coach/RiskBildirDrawer';
import StudentOverviewV3, { type V3Tab } from './StudentOverviewV3';
import StudentAcademicV3 from './StudentAcademicV3';
import StudentExamsV3 from './StudentExamsV3';
import StudentCommV3, { type V3CommFilter } from './StudentCommV3';
import StudentIdentityDrawerV3 from './StudentIdentityDrawerV3';
import s from './StudentProfileV3.module.css';

const TABS: Array<{ id: V3Tab; label: string }> = [
  { id: 'ozet', label: 'Özet' },
  { id: 'odevler', label: 'Ödev & Plan' },
  { id: 'sinavlar', label: 'Sınavlar' },
  { id: 'iletisim', label: 'İletişim' },
];

const ATT_LABEL: Record<string, string> = {
  late: 'Geç geldi',
  absent: 'Gelmedi',
  exit: 'Çıkış',
};

function fmtDate(d?: string | null) {
  if (!d) return '—';
  const local = isoToLocalDate(d);
  if (local) {
    return local.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
  }
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
    timeZone: APP_TIMEZONE,
  });
}

function asRecord(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

export default function StudentProfileV3({ studentId }: { studentId: number }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const chat = useCommunicationChat();

  const [profile, setProfile] = useState<CoachStudentProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [attKind, setAttKind] = useState<'all' | 'late' | 'absent' | 'exit'>('all');
  const menuRef = useRef<HTMLDivElement>(null);

  const rawTabParam = searchParams.get('tab');
  const rawTab = useMemo(
    () => normalizeStudent360Tab(rawTabParam),
    [rawTabParam],
  );

  const activeTab: V3Tab = useMemo(() => {
    if (rawTabParam === 'iletisim') return 'iletisim';
    if (rawTab === 'odevler' || rawTab === 'program') return 'odevler';
    if (rawTab === 'sinavlar') return 'sinavlar';
    if (rawTab === 'gorusmeler' || rawTab === 'mesajlar' || rawTab === 'veli') return 'iletisim';
    return 'ozet';
  }, [rawTab, rawTabParam]);

  const commInitialFilter: V3CommFilter = useMemo(() => {
    if (rawTab === 'mesajlar') return 'whatsapp';
    if (rawTab === 'veli') return 'veli';
    return 'all';
  }, [rawTab]);

  const activeAction = searchParams.get('action');
  const showGorusmeDrawer = activeAction === 'gorusme-ekle';
  const showRiskDrawer = activeAction === 'risk';

  const setQuery = useCallback(
    (updates: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams.toString());
      Object.entries(updates).forEach(([k, v]) => {
        if (v === null) params.delete(k);
        else params.set(k, v);
      });
      const qs = params.toString();
      router.replace(qs ? `?${qs}` : '?', { scroll: false });
    },
    [router, searchParams],
  );

  const loadProfile = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (opts?.silent) setRefreshing(true);
      else {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await fetchCoachStudentProfile(studentId);
        if (res.success && res.data) {
          setProfile(res.data);
          setError(null);
        } else {
          setError(res.error || 'Profil yüklenemedi.');
          if (!opts?.silent) setProfile(null);
        }
      } catch {
        setError('Profil yüklenirken hata oluştu.');
        if (!opts?.silent) setProfile(null);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [studentId],
  );

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (!user?.id) return;
    setPinned(isPinnedStudent(user.id, studentId));
  }, [user?.id, studentId]);

  useEffect(() => {
    if (!profile || !user?.id) return;
    recordRecentVisit(user.id, {
      id: profile.student.id,
      tam_ad:
        profile.student.full_name || `${profile.student.ad} ${profile.student.soyad}`.trim(),
      sinif:
        typeof profile.student.sinif === 'string'
          ? profile.student.sinif
          : profile.student.sinif?.ad ?? null,
      profil_foto: profile.student.profil_foto,
    });
  }, [profile, user?.id]);

  // Eski ?tab=bilgi|kutuphane|belgeler bağlantıları bozulmaz
  useEffect(() => {
    if (rawTab === 'bilgi' || rawTab === 'kutuphane' || rawTab === 'belgeler') {
      setIdentityOpen(true);
    }
  }, [rawTab]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!identityOpen && !attendanceOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIdentityOpen(false);
        setAttendanceOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [identityOpen, attendanceOpen]);

  const selectTab = useCallback(
    (tab: V3Tab, extra?: { openProgram?: boolean }) => {
      if (tab === 'ozet') setQuery({ tab: null, action: null });
      else if (tab === 'odevler' && extra?.openProgram) setQuery({ tab: 'program', action: null });
      else setQuery({ tab, action: null });
    },
    [setQuery],
  );

  const handleAction = useCallback(
    (action: Student360ActionId) => {
      if (action === 'odev-ver') {
        const ret = `/coach/ogrenciler/${studentId}?tab=odevler`;
        router.push(`/coach/odev/ver?student=${studentId}&locked=1&return=${encodeURIComponent(ret)}`);
        return;
      }
      if (action === 'program') {
        setQuery({ tab: 'program', action: null });
        return;
      }
      setQuery({ action });
    },
    [router, setQuery, studentId],
  );

  const programIdParam = searchParams.get('program_id');
  const weekStartParam = searchParams.get('week_start') || undefined;
  const weekEndParam = searchParams.get('week_end') || undefined;
  const homeworkIdParam = useMemo(() => {
    const raw = searchParams.get('homework_id');
    if (!raw) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
  }, [searchParams]);

  const filteredAtt = useMemo(() => {
    const list = profile?.attendance?.events ?? [];
    return attKind === 'all' ? list : list.filter((x) => x.kind === attKind);
  }, [profile?.attendance?.events, attKind]);

  if (loading) {
    return (
      <div className={s.page}>
        <div className={s.top} style={{ paddingBottom: 18 }}>
          <div className={s.identityRow}>
            <div className={s.identityLeft}>
              <div className={s.skeleton} style={{ width: 46, height: 46, borderRadius: 999 }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className={s.skeleton} style={{ width: 200, height: 22 }} />
                <div className={s.skeleton} style={{ width: 150, height: 14 }} />
              </div>
            </div>
            <div className={s.skeleton} style={{ width: 260, height: 35 }} />
          </div>
        </div>
        <div className={s.body}>
          <div className={s.main}>
            <div className={s.skeleton} style={{ height: 92, marginBottom: 16 }} />
            <div className={s.skeleton} style={{ height: 260 }} />
          </div>
          <div className={s.rail}>
            <div className={s.skeleton} style={{ height: 240 }} />
          </div>
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className={s.page}>
        <div className={s.main}>
          <div className={s.empty}>
            <AlertTriangle size={22} />
            <h4>{error || 'Öğrenci bulunamadı'}</h4>
            <button type="button" className={s.btn} style={{ marginTop: 12 }} onClick={() => void loadProfile()}>
              Tekrar dene
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { student, risk, attendance } = profile;
  const riskLevel = normalizeCoachRiskLevel(risk?.level ?? risk?.label);
  const sinifLabel = typeof student.sinif === 'string' ? student.sinif : student.sinif?.ad ?? null;
  const seviyeLabel = resolveCoachStudentGradeLevel(student);
  const metaParts = [
    seviyeLabel,
    sinifLabel,
    student.alan?.ad,
    student.okul_no ? `#${student.okul_no}` : null,
    profile.coach_context?.coach_name ? `Koç: ${profile.coach_context.coach_name}` : null,
  ].filter(Boolean) as string[];

  const overdueCount =
    Number(profile.quick_stats?.overdue_homework_count ?? profile.quick_stats?.overdue_homework ?? 0) || 0;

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

  const ov = asRecord(profile.overview);
  const hedef = asRecord(ov?.hedef);
  const hedefText = (hedef?.text as string | undefined) || profile.coach_context?.hedef || null;
  const primaryPhone = student.telefon || veliTelefon;

  return (
    <div className={s.page}>
      <header className={s.top}>
        <div className={s.identityRow}>
          <div className={s.identityLeft}>
            <Link href="/coach/ogrenciler" className={s.backBtn} aria-label="Öğrenci listesine dön">
              <ArrowLeft size={16} />
            </Link>
            <CoachStudentAvatar
              ad={student.ad}
              soyad={student.soyad}
              profilFoto={student.profil_foto}
              size="md"
              highRisk={riskLevel === 'high'}
              enableLightbox
              altName={student.full_name}
            />
            <div className={s.titleBlock}>
              <div className={s.nameLine}>
                <h1 className={s.studentName}>{student.full_name}</h1>
                {riskLevel && (
                  <span
                    className={`${s.riskPill} ${
                      riskLevel === 'high'
                        ? s.riskHigh
                        : riskLevel === 'medium'
                          ? s.riskMedium
                          : s.riskLow
                    }`}
                  >
                    <span className={s.riskDot} />
                    {COACH_RISK_LABELS[riskLevel]} Risk
                  </span>
                )}
              </div>
              <div className={s.metaLine}>
                {metaParts.map((part, i) => (
                  <span key={`${part}-${i}`} className={s.metaItem}>
                    {part}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className={s.actions}>
            {primaryPhone && chat?.openChat && (
              <button
                type="button"
                className={`${s.btn} ${s.btnWa}`}
                onClick={() =>
                  chat.openChat({
                    phone: primaryPhone,
                    ogrenciId: student.id,
                    veliId: !student.telefon ? veliId : undefined,
                    contactLabel: student.telefon ? student.full_name : `${veliAd || 'Veli'}`,
                  })
                }
              >
                <MessageSquare size={14} />
                <span>WhatsApp</span>
              </button>
            )}
            <button type="button" className={s.btn} onClick={() => handleAction('gorusme-ekle')}>
              <CalendarPlus size={14} />
              <span>Görüşme</span>
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnPrimary}`}
              onClick={() => handleAction('odev-ver')}
            >
              <BookOpen size={14} />
              <span>Ödev Ver</span>
            </button>

            <div className={s.moreWrap} ref={menuRef}>
              <button
                type="button"
                className={`${s.btn} ${s.btnIcon}`}
                aria-label="Diğer işlemler"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}
              >
                <MoreHorizontal size={17} />
              </button>
              {menuOpen && (
                <div className={s.moreMenu} role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className={s.moreItem}
                    onClick={() => {
                      setMenuOpen(false);
                      setIdentityOpen(true);
                    }}
                  >
                    <Library size={15} />
                    <span>Kimlik & Kütüphane</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={s.moreItem}
                    onClick={() => {
                      if (!user?.id) return;
                      const next = togglePinnedStudent(user.id, studentId);
                      setPinned(next.includes(studentId));
                      setMenuOpen(false);
                    }}
                  >
                    {pinned ? <PinOff size={15} /> : <Pin size={15} />}
                    <span>{pinned ? 'Sabitlemeyi kaldır' : 'Öğrenciyi sabitle'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={s.moreItem}
                    disabled={refreshing}
                    onClick={() => {
                      setMenuOpen(false);
                      void loadProfile({ silent: true });
                      setReloadKey((k) => k + 1);
                    }}
                  >
                    <RefreshCw size={15} />
                    <span>Yenile</span>
                  </button>
                  <div className={s.moreSep} />
                  <button
                    type="button"
                    role="menuitem"
                    className={`${s.moreItem} ${s.moreItemDanger}`}
                    onClick={() => {
                      setMenuOpen(false);
                      handleAction('risk');
                    }}
                  >
                    <AlertTriangle size={15} />
                    <span>Risk bildir</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <nav className={s.tabs} role="tablist" aria-label="Öğrenci bölümleri">
          {TABS.map(({ id, label }, idx) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                id={`s360-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`s360-panel-${id}`}
                tabIndex={active ? 0 : -1}
                className={`${s.tab}${active ? ` ${s.tabActive}` : ''}`}
                onClick={() => selectTab(id)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                    e.preventDefault();
                    const dir = e.key === 'ArrowRight' ? 1 : -1;
                    const nextTab = TABS[(idx + dir + TABS.length) % TABS.length];
                    selectTab(nextTab.id);
                    document.getElementById(`s360-tab-${nextTab.id}`)?.focus();
                  } else if (e.key === 'Home') {
                    e.preventDefault();
                    selectTab(TABS[0].id);
                    document.getElementById(`s360-tab-${TABS[0].id}`)?.focus();
                  } else if (e.key === 'End') {
                    e.preventDefault();
                    const last = TABS[TABS.length - 1];
                    selectTab(last.id);
                    document.getElementById(`s360-tab-${last.id}`)?.focus();
                  }
                }}
              >
                <span>{label}</span>
                {id === 'odevler' && overdueCount > 0 && (
                  <span className={s.tabBadge}>{overdueCount}</span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <div className={s.body}>
        <main
          id={`s360-panel-${activeTab}`}
          className={s.main}
          role="tabpanel"
          aria-labelledby={`s360-tab-${activeTab}`}
          key={activeTab}
        >
          {activeTab === 'ozet' && (
            <StudentOverviewV3 profile={profile} onSelectTab={selectTab} onAction={handleAction} />
          )}
          {activeTab === 'odevler' && (
            <StudentAcademicV3
              studentId={studentId}
              coachId={user?.coach_profile_id ?? undefined}
              defaultProgramOpen={
                rawTab === 'program' || Boolean(programIdParam) || Boolean(weekStartParam)
              }
              initialProgramId={programIdParam ? Number(programIdParam) : undefined}
              initialWeekStart={weekStartParam}
              initialWeekEnd={weekEndParam}
              initialHomeworkId={homeworkIdParam}
              refreshKey={reloadKey}
              onOpenProgram={(pid) =>
                setQuery({ tab: 'program', action: null, program_id: pid ? String(pid) : null })
              }
            />
          )}
          {activeTab === 'sinavlar' && (
            <StudentExamsV3 studentId={studentId} refreshKey={reloadKey} />
          )}
          {activeTab === 'iletisim' && (
            <StudentCommV3
              student={student}
              initialFilter={commInitialFilter}
              onAddMeeting={() => handleAction('gorusme-ekle')}
              refreshKey={reloadKey}
            />
          )}
        </main>

        <aside className={s.rail} aria-label="Özet ve iletişim">
          <div className={s.railSection}>
            <div className={s.railHead}>
              <span>İletişim</span>
              <button type="button" className={s.railLink} onClick={() => selectTab('iletisim')}>
                Geçmiş
              </button>
            </div>

            <div className={s.contactCard}>
              <div className={s.contactTop}>
                <span className={s.contactName}>{student.full_name}</span>
                <span className={s.contactRole}>Öğrenci</span>
              </div>
              {student.telefon ? (
                <PhoneContactLinks
                  phone={student.telefon}
                  ogrenciId={student.id}
                  contactLabel={student.full_name}
                />
              ) : (
                <p className={s.mutedText}>Telefon yok</p>
              )}
            </div>

            <div className={s.contactCard}>
              <div className={s.contactTop}>
                <span className={s.contactName}>{veliAd || 'Veli kaydı yok'}</span>
                <span className={s.contactRole}>{veliTuru}</span>
              </div>
              {veliTelefon ? (
                <PhoneContactLinks
                  phone={veliTelefon}
                  ogrenciId={student.id}
                  veliId={veliId}
                  contactLabel={veliAd ? `${veliAd} (veli)` : 'Veli'}
                />
              ) : (
                <p className={s.mutedText}>Veli telefonu yok</p>
              )}
            </div>
          </div>

          <div className={s.railSection}>
            <div className={s.railHead}>
              <span>Yoklama</span>
              <button type="button" className={s.railLink} onClick={() => setAttendanceOpen(true)}>
                Detay →
              </button>
            </div>
            <button type="button" className={s.attStrip} onClick={() => setAttendanceOpen(true)}>
              <span className={`${s.attCell} ${s.attLate}`}>
                <strong>{attendance?.late ?? 0}</strong>
                <span>Geç</span>
              </span>
              <span className={`${s.attCell} ${s.attAbsent}`}>
                <strong>{attendance?.absent ?? 0}</strong>
                <span>Yok</span>
              </span>
              <span className={s.attCell}>
                <strong>{attendance?.exit ?? 0}</strong>
                <span>Çıkış</span>
              </span>
            </button>
          </div>

          {hedefText && (
            <div className={s.railSection}>
              <div className={s.railHead}>
                <span>Hedef</span>
              </div>
              <p className={s.goalText}>{hedefText}</p>
            </div>
          )}

          {riskLevel && risk?.reasons && risk.reasons.length > 0 && (
            <div className={s.railSection}>
              <div className={s.railHead}>
                <span>Risk Nedenleri</span>
              </div>
              <ul className={s.riskList}>
                {risk.reasons.slice(0, 3).map((reason, i) => (
                  <li key={i}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          <div className={s.railSection}>
            <button
              type="button"
              className={s.railProfileBtn}
              onClick={() => setIdentityOpen(true)}
            >
              <Library size={14} />
              <span>Kimlik & Kütüphane</span>
            </button>
          </div>
        </aside>
      </div>

      {identityOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <StudentIdentityDrawerV3
            student={student}
            onPhotoUpdate={(url) => {
              setProfile((prev) =>
                prev ? { ...prev, student: { ...prev.student, profil_foto: url } } : prev,
              );
              void loadProfile({ silent: true });
            }}
            onClose={() => {
              setIdentityOpen(false);
              if (rawTab === 'bilgi' || rawTab === 'kutuphane' || rawTab === 'belgeler') {
                setQuery({ tab: null });
              }
            }}
          />,
          document.body,
        )}

      {attendanceOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className={s.overlay} onClick={() => setAttendanceOpen(false)}>
            <aside
              className={s.drawer}
              role="dialog"
              aria-modal="true"
              aria-label="Devamsızlık Detayı"
              onClick={(e) => e.stopPropagation()}
            >
              <header className={s.drawerHead}>
                <div className={s.drawerTitle}>
                  <strong>Devamsızlık Detayı</strong>
                  <span>{student.full_name} · Kütüphane ve sınıf</span>
                </div>
                <button
                  type="button"
                  className={s.drawerClose}
                  aria-label="Kapat"
                  onClick={() => setAttendanceOpen(false)}
                >
                  <X size={18} />
                </button>
              </header>
              <div className={s.drawerBody}>
                <div className={s.filterGroup} style={{ marginBottom: 14 }}>
                  {(['all', 'late', 'absent', 'exit'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={`${s.filterBtn}${attKind === k ? ` ${s.filterBtnActive}` : ''}`}
                      onClick={() => setAttKind(k)}
                    >
                      {k === 'all' ? 'Tümü' : ATT_LABEL[k]}{' '}
                      <span className={s.filterCount}>
                        {k === 'all'
                          ? attendance?.events.length ?? 0
                          : k === 'late'
                            ? attendance?.late ?? 0
                            : k === 'absent'
                              ? attendance?.absent ?? 0
                              : attendance?.exit ?? 0}
                      </span>
                    </button>
                  ))}
                </div>

                {filteredAtt.length === 0 ? (
                  <div className={s.empty}>Bu seçimde yoklama kaydı bulunmuyor.</div>
                ) : (
                  <ul className={s.feed}>
                    {filteredAtt.map((ev: CoachAttendanceEvent, idx) => (
                      <li key={`${ev.date}-${ev.kind}-${idx}`} className={s.feedRow}>
                        <div className={s.feedBody}>
                          <span className={s.feedTitle}>
                            {ev.kind_label} · {ev.source_label}
                          </span>
                          <span className={s.feedSub}>
                            {[ev.period, ev.time, ev.note?.trim()].filter(Boolean).join(' · ') || '—'}
                          </span>
                        </div>
                        <span className={s.feedDate}>{fmtDate(ev.date)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </aside>
          </div>,
          document.body,
        )}

      {showGorusmeDrawer && (
        <GorusmeEkleDrawer
          studentId={studentId}
          studentName={student.full_name}
          coachId={user?.coach_profile_id ?? undefined}
          onClose={() => setQuery({ action: null })}
          onSuccess={() => {
            void loadProfile({ silent: true });
            setReloadKey((k) => k + 1);
            if (activeTab !== 'iletisim') selectTab('iletisim');
          }}
        />
      )}

      {showRiskDrawer && (
        <RiskBildirDrawer
          studentId={studentId}
          studentName={student.full_name}
          onClose={() => setQuery({ action: null })}
          onSuccess={() => {
            void loadProfile({ silent: true });
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}
