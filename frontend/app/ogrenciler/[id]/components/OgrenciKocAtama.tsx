"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/contexts/AuthContext";
import { canManageCoachAssignment } from "@/lib/auth-routes";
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
  const [selectedCoachId, setSelectedCoachId] = useState<number | "">("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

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

  const handleAssign = async () => {
    if (!selectedCoachId) return;

    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const coachId = Number(selectedCoachId);

      if (activeAssignment) {
        if (activeAssignment.coach_id === coachId) {
          setError("Seçilen koç zaten atanmış.");
          return;
        }
        const res = await changeCoach({
          student_id: studentId,
          new_coach_id: coachId,
        });
        if (res.success) {
          setSuccess(res.message || "Koç değiştirildi. Önceki koçun kayıtları korundu.");
          await loadAssignment();
          setSelectedCoachId("");
          setIsEditing(false);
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
        await loadAssignment();
        setSelectedCoachId("");
        setIsEditing(false);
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
          await loadAssignment();
          setSelectedCoachId("");
          setIsEditing(false);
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
      setSubmitting(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!activeAssignment?.id) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await removeAssignment(activeAssignment.id);
      if (res.success) {
        setActiveAssignment(null);
        setSelectedCoachId("");
        setIsEditing(false);
        setConfirmingRemove(false);
        setSuccess(res.message || "Koç ataması kaldırıldı.");
        await loadAssignment();
      } else {
        setError(coachingActionError(res, "Koç kaldırılamadı."));
      }
    } catch {
      setError("Koç kaldırılırken bir hata oluştu.");
    } finally {
      setSubmitting(false);
    }
  };

  const coachName = assignmentCoachName(activeAssignment);

  const selectableCoaches = coaches.filter(c => {
    if (activeAssignment && c.id === activeAssignment.coach_id) return false;
    return true;
  });

  const selectedCoach = coaches.find(c => c.id === selectedCoachId);
  const canSubmitSelection = !!selectedCoach && selectedCoach.available_capacity > 0;

  return (
    <div className="student-coach-section student-coach-row-block">
      <div className="student-identity-meta-row student-coach-summary-row">
        <span className="meta-key">Koç</span>
        <div className="student-coach-summary-right">
          {loading ? (
            <span className="meta-val-muted">...</span>
          ) : activeAssignment ? (
            <span className="meta-val student-coach-name">{coachName}</span>
          ) : (
            <span className="meta-val-muted">Atanmamış</span>
          )}
          {canManage && !loading && !isEditing && (
            <button
              type="button"
              onClick={() => {
                setIsEditing(true);
                setConfirmingRemove(false);
                setError(null);
                setSuccess(null);
              }}
              className="profile-inline-link-btn"
              style={{ fontSize: 11.5, padding: '1px 3px' }}
            >
              {activeAssignment ? "Değiştir" : "Ata"}
            </button>
          )}
        </div>
      </div>

      {!loading && !activeAssignment && closedNote ? (
        <div
          style={{
            padding: "0 12px 8px",
            fontSize: "11px",
            color: "#92400e",
            textAlign: "left",
            lineHeight: 1.35,
          }}
        >
          {closedNote}
        </div>
      ) : null}

      {canManage && !loading && isEditing && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "stretch",
            gap: "6px",
            padding: "8px 10px 10px",
            borderTop: "1px solid #f1f5f9",
            background: "#f8fafc",
          }}
        >
          <select
            aria-label="Koç seçimi"
            value={selectedCoachId}
            onChange={e => setSelectedCoachId(e.target.value ? Number(e.target.value) : "")}
            disabled={submitting || selectableCoaches.length === 0}
            style={{
              width: "100%",
              padding: "6px 8px",
              borderRadius: "8px",
              border: "1px solid #cbd5e1",
              fontSize: "12px",
              background: "#fff",
            }}
          >
            <option value="">
              {activeAssignment ? "Yeni koç seç..." : "Koç seç..."}
            </option>
            {selectableCoaches.map(coach => {
              const hasCapacity = coach.available_capacity > 0;
              return (
                <option
                  key={coach.id}
                  value={coach.id}
                  disabled={!hasCapacity}
                >
                  {coach.teacher_full_name}
                  {hasCapacity
                    ? ` (müsait: ${coach.available_capacity})`
                    : " (kapasite dolu)"}
                </option>
              );
            })}
          </select>

          {selectableCoaches.length === 0 && (
            <span style={{ fontSize: "11px", color: "#92400e", textAlign: "center" }}>
              {coaches.length === 0
                ? "Sistemde aktif koç bulunamadı."
                : activeAssignment
                  ? "Değiştirilebilecek başka koç yok."
                  : "Atanabilecek koç bulunamadı."}
            </span>
          )}

          <div style={{ display: "flex", gap: "6px" }}>
            <button
              type="button"
              onClick={handleAssign}
              disabled={submitting || !canSubmitSelection}
              style={{
                flex: 1,
                padding: "6px 10px",
                borderRadius: "8px",
                border: "none",
                fontSize: "11.5px",
                fontWeight: 600,
                cursor: submitting || !canSubmitSelection ? "not-allowed" : "pointer",
                background: submitting || !canSubmitSelection ? "#cbd5e1" : "#2563eb",
                color: "#fff",
              }}
            >
              {submitting
                ? "..."
                : activeAssignment
                  ? "Değiştir"
                  : "Ata"}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsEditing(false);
                setConfirmingRemove(false);
                setSelectedCoachId("");
                setError(null);
              }}
              disabled={submitting}
              style={{
                padding: "6px 10px",
                borderRadius: "8px",
                border: "1px solid #cbd5e1",
                fontSize: "11.5px",
                fontWeight: 600,
                cursor: submitting ? "not-allowed" : "pointer",
                background: "#fff",
                color: "#475569",
              }}
            >
              Vazgeç
            </button>
          </div>

          {activeAssignment && !confirmingRemove && (
            <button
              type="button"
              onClick={() => setConfirmingRemove(true)}
              disabled={submitting}
              style={{
                padding: "5px 10px",
                borderRadius: "8px",
                border: "1px solid #fecaca",
                fontSize: "11.5px",
                fontWeight: 600,
                cursor: submitting ? "not-allowed" : "pointer",
                background: "#fff",
                color: "#b91c1c",
              }}
            >
              Koçu Kaldır
            </button>
          )}

          {activeAssignment && confirmingRemove && (
            <div
              style={{
                padding: "8px",
                borderRadius: "8px",
                background: "#fef2f2",
                border: "1px solid #fecaca",
                display: "flex",
                flexDirection: "column",
                gap: "6px",
              }}
            >
              <span style={{ fontSize: "11px", color: "#991b1b", textAlign: "left", lineHeight: 1.35 }}>
                <strong>{studentName}</strong> için koç ataması kaldırılsın mı? Önceki kayıtlar korunur.
              </span>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  type="button"
                  onClick={() => setConfirmingRemove(false)}
                  disabled={submitting}
                  style={{
                    flex: 1,
                    padding: "5px 8px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                    background: "#fff",
                    color: "#475569",
                    fontSize: "11px",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  İptal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmRemove}
                  disabled={submitting}
                  style={{
                    flex: 1,
                    padding: "5px 8px",
                    borderRadius: "6px",
                    border: "none",
                    background: "#dc2626",
                    color: "#fff",
                    fontSize: "11px",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {submitting ? "..." : "Evet, Kaldır"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <div style={{ padding: "4px 12px 8px", fontSize: "11px", color: "#dc2626", textAlign: "left" }}>{error}</div>
      )}
      {success && (
        <div style={{ padding: "4px 12px 8px", fontSize: "11px", color: "#059669", textAlign: "left" }}>{success}</div>
      )}
    </div>
  );
}
