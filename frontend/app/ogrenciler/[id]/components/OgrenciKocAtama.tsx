"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search, UserMinus, X } from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import FloatingMenu from "@/components/finans/FloatingMenu";
import { canManageCoachAssignment } from "@/lib/auth-routes";
import { getInitials } from "../utils";
import { trFold } from "@/lib/text-format";
import {
  assignmentCoachName,
  changeCoach,
  createAssignment,
  fetchActiveCoachForStudent,
  fetchCoaches,
  removeAssignment,
  type Assignment,
  type Coach,
} from "@/lib/coaching-api";
import type { ApiResponse } from "@/lib/api";

function coachingActionError(res: ApiResponse<unknown>, fallback: string): string {
  if (typeof res.error === "string" && res.error.trim() && res.error !== "Doğrulama hatası") {
    return res.error;
  }
  if (res.errors && typeof res.errors === "object") {
    for (const value of Object.values(res.errors as Record<string, unknown>)) {
      if (Array.isArray(value) && typeof value[0] === "string") return value[0];
      if (typeof value === "string") return value;
    }
  }
  return fallback;
}

function capacityTone(available: number, total: number): "ok" | "low" | "full" {
  if (available <= 0) return "full";
  if (available <= 3 || (total > 0 && available / total <= 0.2)) return "low";
  return "ok";
}

interface OgrenciKocAtamaProps {
  studentId: number;
  studentName: string;
}

export default function OgrenciKocAtama({ studentId, studentName }: OgrenciKocAtamaProps) {
  const { user, isLoading: authLoading } = useAuth();
  const canManage = canManageCoachAssignment(user);

  const [activeAssignment, setActiveAssignment] = useState<Assignment | null>(null);
  const [closedNote, setClosedNote] = useState<string | null>(null);
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [loading, setLoading] = useState(true);
  const [assigningCoachId, setAssigningCoachId] = useState<number | null>(null);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const loadAssignment = useCallback(async () => {
    const res = await fetchActiveCoachForStudent(studentId);
    if (res.success) {
      setActiveAssignment(res.data ?? null);
      setClosedNote(typeof res.closed_note === "string" ? res.closed_note : null);
      return true;
    }
    setActiveAssignment(null);
    setClosedNote(null);
    setError(res.error || "Koç bilgisi yüklenemedi");
    return false;
  }, [studentId]);

  const loadCoaches = useCallback(async () => {
    const res = await fetchCoaches({ is_active: true, is_coach: true });
    if (res.success && res.data) {
      setCoaches(res.data);
      return;
    }
    setCoaches([]);
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      setLoading(true);
      setError(null);
      try {
        await loadAssignment();
        if (!cancelled && canManage && !authLoading) {
          await loadCoaches();
        }
      } catch {
        if (!cancelled) setError("Koç bilgisi yüklenemedi");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadAssignment, loadCoaches, canManage, authLoading]);

  useEffect(() => {
    if (!success) return;
    const t = window.setTimeout(() => setSuccess(null), 3600);
    return () => window.clearTimeout(t);
  }, [success]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      // Only auto-focus search on fine pointers so iPad/phone doesn't force the virtual keyboard open.
      if (window.matchMedia?.("(pointer: fine)").matches) {
        searchRef.current?.focus();
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  const busy = assigningCoachId !== null || removing;

  const closePicker = useCallback(() => {
    if (busy) return;
    setIsOpen(false);
    setSearch("");
    setConfirmingRemove(false);
  }, [busy]);

  const handleAssignCoach = async (coach: Coach) => {
    if (busy || coach.available_capacity <= 0) return;

    setAssigningCoachId(coach.id);
    setError(null);
    setSuccess(null);

    try {
      const coachId = coach.id;

      if (activeAssignment) {
        if (activeAssignment.coach_id === coachId) {
          setIsOpen(false);
          return;
        }
        const res = await changeCoach({
          student_id: studentId,
          new_coach_id: coachId,
        });
        if (res.success) {
          setSuccess(res.message || "Koç değiştirildi.");
          await Promise.all([loadAssignment(), loadCoaches()]);
          setIsOpen(false);
          setSearch("");
          setConfirmingRemove(false);
        } else {
          setError(coachingActionError(res, "Koç değiştirilemedi."));
        }
        return;
      }

      const res = await createAssignment({
        coach: coachId,
        student: studentId,
        is_primary: true,
      });

      if (res.success) {
        setSuccess(res.message || "Koç atandı.");
        await Promise.all([loadAssignment(), loadCoaches()]);
        setIsOpen(false);
        setSearch("");
        setConfirmingRemove(false);
        return;
      }

      const errMsg = coachingActionError(res, "Koç atanamadı.");
      const alreadyHasCoach =
        errMsg.includes("zaten aktif bir birincil koçu") ||
        (res.errors &&
          typeof res.errors === "object" &&
          JSON.stringify(res.errors).includes("birincil koçu"));

      if (alreadyHasCoach) {
        await loadAssignment();
        const changeRes = await changeCoach({
          student_id: studentId,
          new_coach_id: coachId,
        });
        if (changeRes.success) {
          setSuccess(changeRes.message || "Koç güncellendi.");
          await Promise.all([loadAssignment(), loadCoaches()]);
          setIsOpen(false);
          setSearch("");
          setConfirmingRemove(false);
          return;
        }
        setError(coachingActionError(changeRes, "Koç değiştirilemedi."));
        return;
      }

      setError(errMsg);
    } catch {
      setError("Bir hata oluştu.");
    } finally {
      setAssigningCoachId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!activeAssignment?.id || busy) return;
    setRemoving(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await removeAssignment(activeAssignment.id);
      if (res.success) {
        setActiveAssignment(null);
        setIsOpen(false);
        setSearch("");
        setConfirmingRemove(false);
        setSuccess(res.message || "Koç ataması kaldırıldı.");
        await Promise.all([loadAssignment(), loadCoaches()]);
      } else {
        setError(coachingActionError(res, "Koç kaldırılamadı."));
      }
    } catch {
      setError("Koç kaldırılırken bir hata oluştu.");
    } finally {
      setRemoving(false);
    }
  };

  const coachName = assignmentCoachName(activeAssignment);

  const selectableCoaches = useMemo(() => {
    const filtered = coaches.filter((c) => {
      if (activeAssignment && c.id === activeAssignment.coach_id) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const aAvail = a.available_capacity > 0 ? 1 : 0;
      const bAvail = b.available_capacity > 0 ? 1 : 0;
      if (aAvail !== bAvail) return bAvail - aAvail;
      return a.teacher_full_name.localeCompare(b.teacher_full_name, "tr");
    });
  }, [coaches, activeAssignment]);

  const visibleCoaches = useMemo(() => {
    const q = trFold(search.trim());
    if (!q) return selectableCoaches;
    return selectableCoaches.filter((c) => trFold(c.teacher_full_name).includes(q));
  }, [selectableCoaches, search]);

  const showSearch = selectableCoaches.length >= 4;

  return (
    <div className="student-coach-section detail-item student-identity-item student-coach-item">
      <div className="student-coach-item-top">
        <div className="detail-icon green">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="8.5" cy="7" r="4" />
            <polyline points="17 11 19 13 23 9" />
          </svg>
        </div>
        <div className="detail-content" style={{ flex: 1, minWidth: 0 }}>
          <div className="student-coach-label-row">
            <span className="detail-label">Koç</span>
            {canManage && !loading && (
              <button
                ref={triggerRef}
                type="button"
                aria-haspopup="dialog"
                aria-expanded={isOpen}
                onClick={() => {
                  if (isOpen) {
                    closePicker();
                    return;
                  }
                  setIsOpen(true);
                  setConfirmingRemove(false);
                  setError(null);
                  setSuccess(null);
                }}
                className={`student-coach-action-btn${isOpen ? " is-open" : ""}`}
              >
                {activeAssignment ? "Değiştir" : "Ata"}
              </button>
            )}
          </div>
          <span className="detail-value">
            {loading ? (
              <span className="meta-val-muted">Yükleniyor...</span>
            ) : activeAssignment ? (
              coachName
            ) : (
              <span className="meta-val-muted">Atanmamış</span>
            )}
          </span>
        </div>
      </div>

      {!loading && !activeAssignment && closedNote ? (
        <div className="ogd-kp-note">{closedNote}</div>
      ) : null}

      {error && !isOpen && (
        <div role="alert" className="ogd-kp-feedback is-err">
          {error}
        </div>
      )}
      {success && (
        <div role="status" className="ogd-kp-feedback is-ok">
          {success}
        </div>
      )}

      {canManage && (
        <FloatingMenu
          open={isOpen}
          anchorRef={triggerRef}
          onClose={closePicker}
          className="ogd-kp-menu"
          minWidth={280}
          align="end"
        >
          <div className="ogd-kp-head">
            <div className="ogd-kp-head-copy">
              <span className="ogd-kp-title">
                {activeAssignment ? "Koç Değiştir" : "Koç Ata"}
              </span>
              <span className="ogd-kp-count">{selectableCoaches.length}</span>
            </div>
            <button
              type="button"
              className="ogd-kp-close"
              onClick={closePicker}
              disabled={busy}
              aria-label="Kapat"
            >
              <X size={15} strokeWidth={2.2} />
            </button>
          </div>

          {showSearch && (
            <div className="ogd-kp-search-wrap">
              <Search size={14} strokeWidth={2} className="ogd-kp-search-ico" aria-hidden />
              <input
                ref={searchRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Koç ara..."
                className="ogd-kp-search"
                aria-label="Koç listesinde ara"
              />
            </div>
          )}

          {error && isOpen && (
            <div role="alert" className="ogd-kp-inline-err">
              {error}
            </div>
          )}

          <div className="ogd-kp-list" role="listbox" aria-label="Koç listesi">
            {visibleCoaches.length === 0 ? (
              <div className="ogd-kp-empty">
                {search.trim()
                  ? `"${search.trim()}" ile eşleşen koç yok.`
                  : coaches.length === 0
                    ? "Sistemde aktif koç bulunamadı."
                    : activeAssignment
                      ? "Değiştirilebilecek başka koç yok."
                      : "Atanabilecek koç bulunamadı."}
              </div>
            ) : (
              visibleCoaches.map((coach) => {
                const capacity = Math.max(0, coach.capacity || 0);
                const used = Math.max(0, coach.current_student_count || 0);
                const available = coach.available_capacity;
                const hasCapacity = available > 0;
                const tone = capacityTone(available, capacity);
                const fillPct = capacity > 0 ? Math.min(100, Math.round((used / capacity) * 100)) : 0;
                const isAssigning = assigningCoachId === coach.id;
                const initials = getInitials(coach.teacher_ad || "", coach.teacher_soyad || "") || "?";

                return (
                  <button
                    key={coach.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    aria-disabled={!hasCapacity || busy}
                    disabled={!hasCapacity || busy}
                    onClick={() => handleAssignCoach(coach)}
                    className={`ogd-kp-row${!hasCapacity ? " is-full" : ""}${isAssigning ? " is-busy" : ""}`}
                  >
                    <span className={`ogd-kp-avatar${tone === "full" ? " is-full" : ""}`} aria-hidden>
                      {coach.teacher_fotograf ? (
                        <img src={coach.teacher_fotograf} alt="" />
                      ) : (
                        initials
                      )}
                    </span>

                    <span className="ogd-kp-info">
                      <span className="ogd-kp-name">{coach.teacher_full_name}</span>
                      <span className="ogd-kp-cap-meta">
                        <span>{capacity > 0 ? `${used}/${capacity} öğrenci` : `${used} öğrenci`}</span>
                        {capacity > 0 && (
                          <span className="ogd-kp-bar" aria-hidden>
                            <span
                              className={`ogd-kp-bar-fill is-${tone}`}
                              style={{ width: `${fillPct}%` }}
                            />
                          </span>
                        )}
                      </span>
                    </span>

                    <span className={`ogd-kp-badge is-${tone}`}>
                      {isAssigning ? (
                        <Loader2 size={13} strokeWidth={2.4} className="ogd-kp-spin" aria-hidden />
                      ) : hasCapacity ? (
                        `${available} boş`
                      ) : (
                        "Dolu"
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {activeAssignment && (
            <div className="ogd-kp-foot">
              {!confirmingRemove ? (
                <button
                  type="button"
                  onClick={() => setConfirmingRemove(true)}
                  disabled={busy}
                  className="ogd-kp-remove-btn"
                >
                  <UserMinus size={13.5} strokeWidth={2} aria-hidden />
                  <span>Mevcut koçu kaldır ({coachName})</span>
                </button>
              ) : (
                <div className="ogd-kp-confirm">
                  <p>
                    <strong>{studentName}</strong> için koç ataması kaldırılsın mı? Önceki kayıtlar korunur.
                  </p>
                  <div className="ogd-kp-confirm-actions">
                    <button
                      type="button"
                      onClick={() => setConfirmingRemove(false)}
                      disabled={busy}
                      className="ogd-kp-confirm-btn"
                    >
                      İptal
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmRemove}
                      disabled={busy}
                      className="ogd-kp-confirm-btn is-danger"
                    >
                      {removing ? "Kaldırılıyor…" : "Evet, Kaldır"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </FloatingMenu>
      )}
    </div>
  );
}
