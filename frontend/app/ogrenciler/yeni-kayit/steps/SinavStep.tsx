"use client";

import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import { GunuBirlikSinav } from "../types";

type SinavStepProps = {
  exams: GunuBirlikSinav[];
  examId: string;
  sessionId: string;
  error?: string;
  loading?: boolean;
  emptyMessage?: string;
  hint?: string;
  onChange: (examId: string, sessionId: string) => void;
};

function formatDate(iso?: string | null) {
  if (!iso) return "";
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("tr-TR");
}

export default function SinavStep({
  exams,
  examId,
  sessionId,
  error,
  loading = false,
  emptyMessage = "Bu sınıf seviyesi için tarihi gelmemiş deneme yok.",
  hint = "İlk oturum geçse bile tarihi gelmemiş sonraki oturum listede kalır. Liste, deneme adımına her girişte yenilenir.",
  onChange,
}: SinavStepProps) {
  const exam = exams.find((item) => String(item.id) === examId);
  const sessions = exam?.sessions || [];

  return (
    <div className="wizard-form-grid">
      <div className="wizard-field" style={{ gridColumn: "1 / -1" }}>
        <label className="wizard-label required" htmlFor="sinav-step-exam">Deneme sınavı</label>
        <AuraSelect
          id="sinav-step-exam"
          ariaLabel="Deneme sınavı"
          value={examId}
          disabled={loading}
          placeholder={loading ? "Yükleniyor…" : "Seçiniz"}
          options={[
            { value: "", label: "Seçiniz" },
            ...exams.map((item) => ({
              value: String(item.id),
              label: `${item.name}${item.exam_date ? ` — ${formatDate(item.exam_date)}` : ""}${item.exam_type ? ` (${item.exam_type})` : ""}`,
            })),
          ]}
          onChange={(nextId) => {
            const next = exams.find((item) => String(item.id) === nextId);
            const onlySession = next?.sessions.length === 1 ? String(next.sessions[0].id) : "";
            onChange(nextId, onlySession);
          }}
        />
        {error && <span className="wizard-error">{error}</span>}
        {loading && <span style={{ color: "var(--ogd-text-3, #6b7280)", fontSize: 13 }}>Denemeler yükleniyor…</span>}
        {!loading && exams.length === 0 && <span className="wizard-error">{emptyMessage}</span>}
        {!loading && exams.length > 0 && hint && (
          <span style={{ color: "var(--ogd-text-3, #6b7280)", fontSize: 13 }}>{hint}</span>
        )}
      </div>

      {sessions.length > 1 && (
        <div className="wizard-field" style={{ gridColumn: "1 / -1" }}>
          <label className="wizard-label required" htmlFor="sinav-step-session">Oturum</label>
          <AuraSelect
            id="sinav-step-session"
            ariaLabel="Oturum"
            value={sessionId}
            placeholder="Seçiniz"
            options={[
              { value: "", label: "Seçiniz" },
              ...sessions.map((session) => ({
                value: String(session.id),
                label: `${session.name}${session.session_date ? ` — ${formatDate(session.session_date)}` : ""}${session.schedule_preference_display ? ` (${session.schedule_preference_display})` : ""}`,
              })),
            ]}
            onChange={(nextSession) => onChange(examId, nextSession)}
          />
        </div>
      )}
    </div>
  );
}
