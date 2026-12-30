'use client';

import { ChevronLeft, ChevronRight, LogOut, Phone, X } from 'lucide-react';
import type { AttendanceRosterRow } from '@/lib/academic-api';
import { cleanStudentName, liveLessonLine } from './EditorCardGrid';
import TimeStepper from './TimeStepper';
import { STATUS_LABEL, STATUS_ORDER, initials, nowHm, type Status } from './attendance-utils';
import styles from './Yoklama.module.css';

function canExit(status: Status) {
  return status === 'PRESENT' || status === 'LATE';
}

function telHref(phone?: string | null) {
  const digits = (phone || '').replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : null;
}

export default function EditorInspector({
  active,
  classroomName,
  periodLabel,
  latePresets,
  changed,
  invalidExit,
  activeIndex,
  totalVisible,
  isNarrow,
  sheetOpen,
  saveDisabled,
  saving,
  onCloseSheet,
  onMove,
  onStatus,
  onPatch,
  onPhoto,
  onSaveAndClose,
}: {
  active: AttendanceRosterRow | null;
  classroomName: string;
  periodLabel?: string;
  latePresets: string[];
  changed: boolean;
  invalidExit: boolean;
  activeIndex: number;
  totalVisible: number;
  isNarrow: boolean;
  sheetOpen: boolean;
  saveDisabled: boolean;
  saving: boolean;
  onCloseSheet: () => void;
  onMove: (step: number) => void;
  onStatus: (row: AttendanceRosterRow, status: Status) => void;
  onPatch: (studentId: number, next: Partial<AttendanceRosterRow>) => void;
  onPhoto: (row: AttendanceRosterRow) => void;
  onSaveAndClose: () => void;
}) {
  const call = active ? telHref(active.veli_telefon) : null;
  const live = active ? liveLessonLine(active.canli_ders) : '';

  return (
    <aside
      className={`${styles.ckInspect} ${isNarrow ? styles.ckInspectSheet : ''} ${isNarrow && sheetOpen ? styles.ckInspectOpen : ''}`}
      aria-label="Öğrenci detayı"
      aria-hidden={isNarrow && !sheetOpen}
    >
      {isNarrow && (
        <div className={styles.ckSheetTop}>
          <button type="button" className={styles.ckSheetGrip} onClick={onCloseSheet} aria-label="Kapat">
            <i />
          </button>
          <button type="button" className={styles.ckSheetClose} onClick={onCloseSheet} aria-label="Detayı kapat">
            <X size={16} aria-hidden />
          </button>
        </div>
      )}
      {!active ? (
        <div className={styles.state}><p>Soldan bir öğrenci kartı seçin.</p></div>
      ) : (
        <div className={styles.ckInspectBody}>
          <div className={styles.ckInspectHead}>
            {active.profil_foto ? (
              <button
                type="button"
                className={styles.ckBigAvatar}
                onClick={() => onPhoto(active)}
                aria-label={`${cleanStudentName(active.student_name)} fotoğrafını büyüt`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={active.profil_foto} alt="" />
              </button>
            ) : (
              <span className={styles.ckBigAvatar} aria-hidden>{initials(cleanStudentName(active.student_name))}</span>
            )}
            <div className={styles.ckInspectWho}>
              <span className={styles.ckInspectEyebrow}>{classroomName}{periodLabel ? ` · ${periodLabel}` : ''}</span>
              <h3>{cleanStudentName(active.student_name)}</h3>
              <div className={styles.whoMeta}>
                {active.izinli_mi && (
                  <span className={`${styles.tag} ${styles.tagIzin}`}>İzinli{active.izin_sebep ? ` · ${active.izin_sebep}` : ''}</span>
                )}
                {changed && <span className={`${styles.tag} ${styles.tagChanged}`}>Değişti</span>}
              </div>
            </div>
            <div className={styles.ckStepper}>
              <button type="button" aria-label="Önceki öğrenci" disabled={activeIndex <= 0} onClick={() => onMove(-1)}>
                <ChevronLeft size={16} aria-hidden />
              </button>
              <button type="button" aria-label="Sonraki öğrenci" disabled={activeIndex < 0 || activeIndex >= totalVisible - 1} onClick={() => onMove(1)}>
                <ChevronRight size={16} aria-hidden />
              </button>
            </div>
          </div>

          {live && (
            <div className={styles.ckLiveBox} role="status">
              <b>Şu anda derste</b>
              <span>{live}</span>
            </div>
          )}

          <div className={styles.ckKeys} role="radiogroup" aria-label={`${cleanStudentName(active.student_name)} yoklama durumu`}>
            {STATUS_ORDER.map((status, idx) => (
              <button
                key={status}
                type="button"
                role="radio"
                aria-checked={active.status === status}
                className={styles.ckKey}
                data-status={status}
                onClick={() => onStatus(active, status)}
              >
                <small>{idx + 1}</small>
                <b>{STATUS_LABEL[status]}</b>
              </button>
            ))}
          </div>

          <div className={styles.ckMetaActions}>
            {call ? (
              <a className={styles.ckVeli} href={call}>
                <Phone size={15} aria-hidden />
                <span>
                  <em>Veliyi ara</em>
                  <b>{active.veli_ad || active.veli_telefon}</b>
                </span>
              </a>
            ) : (
              <span className={styles.ckVeliEmpty}>Veli telefonu yok</span>
            )}
            {canExit(active.status) && !active.exit_time && (
              <button type="button" className={styles.ckActionBtn} onClick={() => onPatch(active.student_id, { exit_time: nowHm() })}>
                <LogOut size={15} aria-hidden /> Çıkış ekle
              </button>
            )}
          </div>

          {(active.status === 'LATE' || active.exit_time) && (
            <div className={styles.ckTimeStack}>
              {active.status === 'LATE' && (
                <TimeStepper
                  label="Geliş saati"
                  value={active.late_time || ''}
                  presets={latePresets}
                  onChange={(next) => onPatch(active.student_id, { late_time: next })}
                />
              )}
              {active.exit_time && (
                <TimeStepper
                  label="Çıkış saati"
                  value={active.exit_time}
                  onChange={(next) => onPatch(active.student_id, { exit_time: next })}
                  onClear={() => onPatch(active.student_id, { exit_time: null })}
                />
              )}
            </div>
          )}

          {invalidExit && (
            <p className={styles.inlineError} role="alert" style={{ margin: 0 }}>
              Çıkış saati geliş saatinden önce olamaz.
            </p>
          )}

          <label className={styles.ckNoteField}>
            <span>Not</span>
            <textarea
              aria-label={`${cleanStudentName(active.student_name)} notu`}
              placeholder="Öğrenci hakkında not ekleyin…"
              maxLength={500}
              value={active.note || ''}
              onChange={(event) => onPatch(active.student_id, { note: event.target.value })}
            />
          </label>

          {isNarrow && (
            <div className={styles.ckSheetFoot}>
              <button type="button" className={styles.btn} onClick={onCloseSheet}>
                Tamam
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={saveDisabled}
                onClick={onSaveAndClose}
              >
                {saving ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
