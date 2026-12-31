"use client";

import { acquireScrollLock, releaseScrollLock } from '@/hooks/useModalScrollLock';
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  LogOut,
  MessageSquareText,
  Phone,
  Search,
  X,
} from "lucide-react";
import { NotificationStatusChips } from "./AttendanceNotifyPanel";
import TimeStepper from "@/components/attendance/TimeStepper";
import {
  type AttendanceNotifyStatusResponse,
  type AttendancePendingNotification,
  type AttendanceRecord,
  type AttendanceSession,
  type AttendanceStatus,
} from "@/lib/kutuphane-api";
import styles from "@/components/attendance/Yoklama.module.css";

interface StatusLabelInfo {
  label: string;
  color: string;
  bg: string;
}

interface YoklamaSessionDrawerProps {
  session: AttendanceSession;
  sessions?: AttendanceSession[];
  onSelectSession?: (session: AttendanceSession) => void;
  libraryName?: string;
  records: AttendanceRecord[];
  loading: boolean;
  saving: boolean;
  dirty?: boolean;
  onClose: () => void;
  onSave: () => void;
  onUpdateRecord: (recordId: string, field: string, value: string) => void;
  onSetAllStatus: (status: AttendanceStatus) => void;
  notifyStatus: AttendanceNotifyStatusResponse | null;
  notifyOpen?: boolean;
  onOpenNotify: () => void;
  pendingBanner: AttendancePendingNotification | null;
  onDismissPending: () => void;
  onPreviewPending: () => void;
  attendanceStatusLabels: Record<string, StatusLabelInfo>;
}

// Sınıf yoklaması ile aynı kısayol sırası: 1 Var · 2 Geç · 3 Yok · 4 İzin · 5 Masada Değil
const STATUS_ORDER: AttendanceStatus[] = ["PRESENT", "LATE", "ABSENT", "EXCUSED", "NOT_AT_DESK"];
const STATUS_KEYS: Record<string, AttendanceStatus> = {
  "1": "PRESENT",
  "2": "LATE",
  "3": "ABSENT",
  "4": "EXCUSED",
  "5": "NOT_AT_DESK",
};

function cleanName(name?: string | null) {
  return (name || "").replace(/\s+/g, " ").trim();
}

function telHref(phone?: string | null) {
  const digits = (phone || "").replace(/[^\d+]/g, "");
  return digits ? `tel:${digits}` : null;
}

function initials(name: string) {
  const parts = cleanName(name).split(" ").filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0][0] || "") + (parts[1]?.[0] || "")).toLocaleUpperCase("tr");
}

function deskSort(a: AttendanceRecord, b: AttendanceRecord) {
  if (a.masa_no && !b.masa_no) return -1;
  if (!a.masa_no && b.masa_no) return 1;
  const nA = parseInt(a.masa_no || "", 10);
  const nB = parseInt(b.masa_no || "", 10);
  if (!Number.isNaN(nA) && !Number.isNaN(nB) && nA !== nB) return nA - nB;
  return (a.masa_no || a.ogrenci_adi || "").localeCompare(b.masa_no || b.ogrenci_adi || "", "tr");
}

function liveLessonLine(info?: AttendanceRecord["canli_ders"]) {
  if (!info?.derste) return "";
  return [info.ders_turu_label, info.ders_adi, info.saat].filter(Boolean).join(" · ");
}

function formatDateTR(iso: string) {
  if (!iso) return "";
  const safe = iso.includes("T") ? iso : `${iso}T12:00:00`;
  return new Date(safe).toLocaleDateString("tr-TR", { day: "numeric", month: "long", weekday: "long" });
}

function nowHm() {
  const d = new Date();
  const m = Math.floor(d.getMinutes() / 5) * 5;
  return `${String(d.getHours()).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export default function YoklamaSessionDrawer({
  session,
  sessions = [],
  onSelectSession,
  libraryName,
  records,
  loading,
  saving,
  dirty = false,
  onClose,
  onSave,
  onUpdateRecord,
  onSetAllStatus,
  notifyStatus,
  notifyOpen = false,
  onOpenNotify,
  pendingBanner,
  onDismissPending,
  onPreviewPending,
  attendanceStatusLabels,
}: YoklamaSessionDrawerProps) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<AttendanceStatus | "">("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isNarrow, setIsNarrow] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<{ title: string; message: string; label: string; onConfirm: () => void } | null>(null);
  const editable = true;

  const requestClose = () => {
    if (dirty && editable) {
      setConfirmState({
        title: "Kaydedilmemiş değişiklikler var",
        message: "Yaptığınız yoklama değişikliklerini kaydetmeden kapatmak istediğinize emin misiniz?",
        label: "Kaydetmeden kapat",
        onConfirm: onClose,
      });
    } else {
      onClose();
    }
  };

  const requestSwitchSession = (target: AttendanceSession) => {
    if (target.id === session.id || !onSelectSession) return;
    if (dirty && editable) {
      setConfirmState({
        title: "Oturumu değiştir",
        message: "Kaydedilmemiş değişiklikler kaybolacak. Yine de diğer oturuma geçmek istiyor musunuz?",
        label: "Değişiklikleri sil ve geç",
        onConfirm: () => {
          setStatusFilter("");
          onSelectSession(target);
        },
      });
    } else {
      setStatusFilter("");
      onSelectSession(target);
    }
  };

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 900px)");
    const sync = () => setIsNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const counts = useMemo(() => {
    const map: Record<AttendanceStatus, number> = {
      PRESENT: 0,
      LATE: 0,
      ABSENT: 0,
      EXCUSED: 0,
      NOT_AT_DESK: 0,
    };
    records.forEach((r) => {
      if (map[r.durum] != null) map[r.durum] += 1;
    });
    return map;
  }, [records]);

  const sortedAll = useMemo(() => [...records].sort(deskSort), [records]);

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("tr");
    return sortedAll.filter((r) => {
      if (statusFilter && r.durum !== statusFilter) return false;
      if (!q) return true;
      return (
        cleanName(r.ogrenci_adi).toLocaleLowerCase("tr").includes(q) ||
        (r.masa_no || "").toLocaleLowerCase("tr").includes(q)
      );
    });
  }, [query, sortedAll, statusFilter]);

  const active = visible.find((r) => r.id === activeId) || visible[0] || null;
  const activeIndex = active ? visible.findIndex((r) => r.id === active.id) : -1;

  useEffect(() => {
    if (!visible.length) return;
    if (!activeId || !visible.some((r) => r.id === activeId)) {
      setActiveId(visible[0].id);
    }
  }, [activeId, visible]);

  useEffect(() => {
    if (photoOpen && !active?.profil_foto) setPhotoOpen(false);
  }, [photoOpen, active?.profil_foto]);

  useEffect(() => {
        acquireScrollLock();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (notifyOpen) return;
        if (confirmState) { setConfirmState(null); return; }
        if (photoOpen) { setPhotoOpen(false); return; }
        if (isNarrow && sheetOpen) { setSheetOpen(false); return; }
        requestClose();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        if (editable && !saving) onSave();
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const status = STATUS_KEYS[e.key];
      if (status && active && editable) {
        e.preventDefault();
        onUpdateRecord(active.id, "durum", status);
        return;
      }
      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        const next = visible[Math.min(visible.length - 1, activeIndex + 1)];
        if (next) setActiveId(next.id);
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        const prevItem = visible[Math.max(0, activeIndex - 1)];
        if (prevItem) setActiveId(prevItem.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      releaseScrollLock();
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, activeIndex, confirmState, dirty, editable, isNarrow, notifyOpen, onSave, onUpdateRecord, photoOpen, saving, sheetOpen, visible]);

  const dateLabel = formatDateTR(session.tarih);
  const pendingCount =
    (notifyStatus?.summary?.ABSENT?.pending ?? 0) +
    (notifyStatus?.summary?.LATE?.pending ?? 0) +
    (notifyStatus?.summary?.EXIT?.pending ?? 0);

  const latePresets = useMemo(() => {
    const code = (session.periyot_kodu || "").toUpperCase();
    if (code === "AFTERNOON") return ["13:30", "13:45", "14:00", "14:15"];
    if (code === "EVENING") return ["17:30", "18:00", "18:15", "18:30"];
    return ["09:05", "09:10", "09:15", "09:30"];
  }, [session.periyot_kodu]);

  const canShowExit = active && (active.durum === "PRESENT" || active.durum === "LATE" || active.durum === "NOT_AT_DESK");
  const call = active ? telHref(active.veli_telefon) : null;
  const activeName = active ? cleanName(active.ogrenci_adi) || `Öğrenci #${active.ogrenci_id}` : "";
  const live = active ? liveLessonLine(active.canli_ders) : "";
  const headingTitle = libraryName || session.oturum_adi || "Kütüphane";
  const subParts = [
    dateLabel,
    session.oturum_adi || (session.yoklama_tipi === "LESSON" ? "Ders" : "Periyot"),
    session.ders_no != null ? `${session.ders_no}. ders` : "",
  ].filter(Boolean);

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="lib-editor-title">
      <header className={styles.ckHead}>
        <div className={styles.ckHeadLeft}>
          <button type="button" className={styles.iconBtn} onClick={requestClose} aria-label="Salon oturumlarına dön">
            <ArrowLeft size={16} aria-hidden />
          </button>
          <div className={styles.edTitle}>
            <h2 id="lib-editor-title">{headingTitle}</h2>
            <p>{subParts.join(" · ")}</p>
          </div>
          {sessions.length > 1 && onSelectSession && (
            <div className={styles.edPeriods} role="tablist" aria-label="Oturumlar">
              {sessions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  className={styles.edPeriod}
                  aria-selected={item.id === session.id}
                  onClick={() => requestSwitchSession(item)}
                >
                  {(item.toplam_kayit ?? 0) > 0 && <Check size={13} aria-label="alındı" />}
                  {item.oturum_adi || item.periyot_kodu}
                  {item.ders_no ? ` ${item.ders_no}.` : ""}
                </button>
              ))}
            </div>
          )}
        </div>

        {records.length > 0 && (
          <div className={styles.ckMeters} role="group" aria-label="Duruma göre süz">
            {STATUS_ORDER.map((status) => (
              <button
                key={status}
                type="button"
                className={styles.ckMeter}
                data-tone={status}
                aria-pressed={statusFilter === status}
                onClick={() => setStatusFilter((prev) => (prev === status ? "" : status))}
              >
                <b>{counts[status]}</b>
                <span>{attendanceStatusLabels[status]?.label || status}</span>
              </button>
            ))}
          </div>
        )}
      </header>

      {pendingBanner && (
        <div className={styles.ckPendingBar} role="status">
          <span>
            <strong>{pendingBanner.count} öğrenci</strong> · {pendingBanner.label} bildirimi gönderime hazır
          </span>
          <div className={styles.ckPendingActions}>
            <button type="button" className={styles.btnPrimary} onClick={onPreviewPending}>
              Önizle ve gönder
            </button>
            <button type="button" className={styles.btn} onClick={onDismissPending}>Sonra</button>
          </div>
        </div>
      )}

      <div className={styles.ckStage}>
        <section className={styles.ckFloor} aria-label="Öğrenci kartları">
          <div className={styles.ckFloorBar}>
            <label className={styles.search}>
              <Search size={15} aria-hidden />
              <input
                type="search"
                placeholder="Öğrenci veya masa ara"
                aria-label="Öğrenci veya masa ara"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            {statusFilter && (
              <button type="button" className={styles.btnGhost} onClick={() => setStatusFilter("")}>
                <X size={14} aria-hidden /> Tümü ({records.length})
              </button>
            )}
            {editable && records.length > 0 && (
              <button type="button" className={styles.edAllBtn} onClick={() => onSetAllStatus("PRESENT")}>
                <CheckCheck size={15} aria-hidden /> Hepsi var
              </button>
            )}
          </div>

          {loading ? (
            <div className={styles.state} role="status">Öğrenci listesi yükleniyor…</div>
          ) : !records.length ? (
            <div className={styles.state}><h3>Bu oturumda öğrenci yok</h3></div>
          ) : !visible.length ? (
            <div className={styles.state}><p>Bu filtrede öğrenci yok.</p></div>
          ) : (
            <div className={styles.ckGrid}>
              {visible.map((r) => {
                const selected = active?.id === r.id;
                const name = cleanName(r.ogrenci_adi) || `#${r.ogrenci_id}`;
                const liveText = liveLessonLine(r.canli_ders);
                const label = attendanceStatusLabels[r.durum]?.label || r.durum;
                return (
                  <button
                    key={r.id}
                    type="button"
                    className={styles.ckCard}
                    data-status={r.durum}
                    data-selected={selected || undefined}
                    onClick={() => {
                      setActiveId(r.id);
                      if (isNarrow) setSheetOpen(true);
                    }}
                  >
                    <div className={styles.ckCardTop}>
                      <span className={styles.ckAvatar}>
                        {r.profil_foto ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={r.profil_foto} alt="" />
                        ) : initials(name)}
                      </span>
                      <span className={styles.ckStatusBadge} data-status={r.durum}>
                        {label}
                        {r.durum === "LATE" && r.giris_saati ? ` · ${r.giris_saati}` : ""}
                      </span>
                    </div>
                    <strong className={styles.ckCardName}>{name}</strong>
                    <div className={styles.ckCardMeta}>
                      {r.masa_no && <span className={styles.ckDeskTag}>Masa {r.masa_no}</span>}
                      {r.cikis_saati && <span className={styles.ckMiniTag}>Çıkış {r.cikis_saati}</span>}
                      {r.izinli_mi && <span className={`${styles.ckMiniTag} ${styles.tagIzin}`}>İzinli</span>}
                      {liveText && <span className={`${styles.ckMiniTag} ${styles.tagLive}`}>Derste</span>}
                      {r.notlar && <span className={styles.ckMiniTag}><MessageSquareText size={11} aria-hidden /> Not</span>}
                      {!r.masa_no && !r.cikis_saati && !r.izinli_mi && !liveText && !r.notlar && (
                        <span className={styles.ckMutedMeta}>{r.veli_ad || "Masasız"}</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {isNarrow && sheetOpen && <div className={styles.ckScrim} onClick={() => setSheetOpen(false)} />}
        <aside
          className={`${styles.ckInspect} ${isNarrow ? styles.ckInspectSheet : ""} ${isNarrow && sheetOpen ? styles.ckInspectOpen : ""}`}
          aria-label="Öğrenci detayı"
        >
          {isNarrow && (
            <div className={styles.ckSheetTop}>
              <button type="button" className={styles.ckSheetGrip} onClick={() => setSheetOpen(false)} aria-label="Kapat">
                <i />
              </button>
              <button type="button" className={styles.ckSheetClose} onClick={() => setSheetOpen(false)} aria-label="Detayı kapat">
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
                    onClick={() => setPhotoOpen(true)}
                    aria-label={`${activeName} fotoğrafını büyüt`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={active.profil_foto} alt="" />
                  </button>
                ) : (
                  <span className={styles.ckBigAvatar} aria-hidden>{initials(activeName)}</span>
                )}
                <div className={styles.ckInspectWho}>
                  <span className={styles.ckInspectEyebrow}>
                    {active.masa_no ? `Masa ${active.masa_no}` : "Masasız"}
                    {session.oturum_adi ? ` · ${session.oturum_adi}` : ""}
                  </span>
                  <h3>{activeName}</h3>
                  <div className={styles.whoMeta}>
                    {active.izinli_mi && (
                      <span className={`${styles.tag} ${styles.tagIzin}`}>
                        İzinli{active.izin_sebep ? ` · ${active.izin_sebep}` : ""}
                      </span>
                    )}
                  </div>
                </div>
                <div className={styles.ckStepper}>
                  <button
                    type="button"
                    aria-label="Önceki öğrenci"
                    disabled={activeIndex <= 0}
                    onClick={() => {
                      const prevItem = visible[Math.max(0, activeIndex - 1)];
                      if (prevItem) setActiveId(prevItem.id);
                    }}
                  >
                    <ChevronLeft size={16} aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-label="Sonraki öğrenci"
                    disabled={activeIndex < 0 || activeIndex >= visible.length - 1}
                    onClick={() => {
                      const next = visible[Math.min(visible.length - 1, activeIndex + 1)];
                      if (next) setActiveId(next.id);
                    }}
                  >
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

              <div className={styles.ckKeys} role="radiogroup" aria-label={`${activeName} yoklama durumu`}>
                {STATUS_ORDER.map((status, idx) => (
                  <button
                    key={status}
                    type="button"
                    role="radio"
                    disabled={!editable}
                    aria-checked={active.durum === status}
                    className={styles.ckKey}
                    data-status={status}
                    onClick={() => onUpdateRecord(active.id, "durum", status)}
                  >
                    <small>{idx + 1}</small>
                    <b>{attendanceStatusLabels[status]?.label || status}</b>
                  </button>
                ))}
              </div>

              <div className={styles.ckMetaActions}>
                {call ? (
                  <a className={styles.ckVeli} href={call}>
                    <Phone size={15} aria-hidden />
                    <span>
                      <em>Veliyi ara</em>
                      <b>{cleanName(active.veli_ad) || active.veli_telefon}</b>
                    </span>
                  </a>
                ) : (
                  <span className={styles.ckVeliEmpty}>Veli telefonu yok</span>
                )}
                {editable && canShowExit && !active.cikis_saati && (
                  <button
                    type="button"
                    className={styles.ckActionBtn}
                    onClick={() => onUpdateRecord(active.id, "cikis_saati", nowHm())}
                  >
                    <LogOut size={15} aria-hidden /> Çıkış ekle
                  </button>
                )}
              </div>

              {(active.durum === "LATE" || active.cikis_saati) && (
                <div className={styles.ckTimeStack}>
                  {active.durum === "LATE" && (
                    <TimeStepper
                      label="Geliş saati"
                      value={active.giris_saati || ""}
                      presets={latePresets}
                      onChange={(next) => { if (editable) onUpdateRecord(active.id, "giris_saati", next); }}
                    />
                  )}
                  {active.cikis_saati && (
                    <TimeStepper
                      label="Çıkış saati"
                      value={active.cikis_saati}
                      onChange={(next) => { if (editable) onUpdateRecord(active.id, "cikis_saati", next); }}
                      onClear={editable ? () => onUpdateRecord(active.id, "cikis_saati", "") : undefined}
                    />
                  )}
                </div>
              )}

              <label className={styles.ckNoteField}>
                <span>Not</span>
                <textarea
                  aria-label={`${activeName} notu`}
                  placeholder="Öğrenci hakkında not ekleyin…"
                  maxLength={500}
                  disabled={!editable}
                  value={active.notlar || ""}
                  onChange={(e) => onUpdateRecord(active.id, "notlar", e.target.value)}
                />
              </label>

              <div className={styles.ckNotifyWrap}>
                <NotificationStatusChips ogrenciId={active.ogrenci_id} status={notifyStatus} />
              </div>

              {isNarrow && (
                <div className={styles.ckSheetFoot}>
                  <button type="button" className={styles.btn} onClick={() => setSheetOpen(false)}>
                    Tamam
                  </button>
                  {editable && (
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      disabled={saving}
                      onClick={() => { onSave(); setSheetOpen(false); }}
                    >
                      {saving ? "Kaydediliyor…" : "Kaydet"}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      <footer className={styles.edFoot}>
        <div className={styles.edStatus} data-tone={dirty ? "dirty" : undefined} role="status">
          {dirty ? <><strong>Kaydedilmemiş değişiklikler</strong> var</> : <><strong>Kaydedildi</strong> · {records.length} öğrenci</>}
        </div>
        <span className={styles.edKeyHint}>←→ Gez · 1 Var · 2 Geç · 3 Yok · 4 İzin · 5 Masada Değil · ⌘S Kaydet</span>
        <div className={styles.edActions}>
          <button
            type="button"
            className={styles.btn}
            disabled={loading || dirty}
            title={dirty ? "Önce değişiklikleri kaydedin" : undefined}
            onClick={onOpenNotify}
          >
            <Bell size={15} aria-hidden /> Veli bildirimi{pendingCount ? ` (${pendingCount})` : ""}
          </button>
          <button type="button" className={styles.btnPrimary} onClick={onSave} disabled={saving}>
            {saving ? "Kaydediliyor…" : "Kaydet"}
          </button>
        </div>
      </footer>

      {photoOpen && active?.profil_foto && (
        <button type="button" className={styles.photo} onClick={() => setPhotoOpen(false)} aria-label="Fotoğrafı kapat">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={active.profil_foto} alt={activeName} />
          <span>{activeName}</span>
        </button>
      )}

      {confirmState && (
        <div className={styles.confirmOverlay} role="presentation" onClick={() => setConfirmState(null)}>
          <div className={styles.confirmBox} role="alertdialog" aria-modal="true" aria-labelledby="lib-confirm-title"
            onClick={(e) => e.stopPropagation()}>
            <h3 id="lib-confirm-title">{confirmState.title}</h3>
            <p>{confirmState.message}</p>
            <div className={styles.confirmActions}>
              <button type="button" className={styles.btn} onClick={() => setConfirmState(null)}>Düzenlemeye dön</button>
              <button type="button" className={styles.btnPrimary} onClick={() => {
                const fn = confirmState.onConfirm;
                setConfirmState(null);
                fn();
              }}>{confirmState.label}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
