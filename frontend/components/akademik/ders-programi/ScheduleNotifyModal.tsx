'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Checkbox, Input, Modal, Spin, message } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  EyeOutlined,
  LoadingOutlined,
  SearchOutlined,
  SendOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { ClassLessonPlanClassroom } from '@/lib/academic-api';
import { formatPhone } from '@/lib/phone-format';
import {
  fetchScheduleNotifyProgress,
  previewScheduleNotify,
  sendScheduleNotify,
  type ScheduleNotifyClassPreview,
  type ScheduleNotifyProgress,
} from '@/lib/schedule-notify-api';
import { trIncludes } from '@/lib/text-format';
import './schedule-modals.css';

function planBatchKey(termId: number) {
  return `lms-schedule-notify:plan:${termId}`;
}

type Props = {
  open: boolean;
  onClose: () => void;
  termId: number | null;
  versionId: number | null;
  currentClassroomId: number | null;
  classrooms: ClassLessonPlanClassroom[];
};

export default function ScheduleNotifyModal({
  open,
  onClose,
  termId,
  versionId,
  currentClassroomId,
  classrooms,
}: Props) {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [classSearch, setClassSearch] = useState('');
  const [sendVeli, setSendVeli] = useState(true);
  const [sendOgrenci, setSendOgrenci] = useState(true);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [sending, setSending] = useState(false);
  const [preview, setPreview] = useState<ScheduleNotifyClassPreview[] | null>(null);
  const [includeUnchanged, setIncludeUnchanged] = useState<number[]>([]);
  const [excludedVeliIds, setExcludedVeliIds] = useState<number[]>([]);
  const [excludedStudentIds, setExcludedStudentIds] = useState<number[]>([]);
  const [expandedSinifIds, setExpandedSinifIds] = useState<number[]>([]);
  const [recipFilter, setRecipFilter] = useState<'all' | 'veli' | 'ogrenci'>('all');
  const [recipSearch, setRecipSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ScheduleNotifyProgress | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedIds(currentClassroomId ? [currentClassroomId] : classrooms.map((c) => c.id));
    setClassSearch('');
    setSendVeli(true);
    setSendOgrenci(true);
    setPreview(null);
    setIncludeUnchanged([]);
    setExcludedVeliIds([]);
    setExcludedStudentIds([]);
    setExpandedSinifIds([]);
    setRecipFilter('all');
    setRecipSearch('');
    setError(null);
    const saved = termId ? window.sessionStorage.getItem(planBatchKey(termId)) : null;
    setBatchId(saved);
    setProgress(null);
    setSending(Boolean(saved));
  }, [open, currentClassroomId, classrooms, termId]);

  const prevSelectedKeyRef = useRef('');
  useEffect(() => {
    const nextKey = [...selectedIds].sort((a, b) => a - b).join(',');
    if (prevSelectedKeyRef.current && prevSelectedKeyRef.current !== nextKey) {
      setPreview(null);
      setIncludeUnchanged([]);
      setExcludedVeliIds([]);
      setExcludedStudentIds([]);
      setExpandedSinifIds([]);
    }
    prevSelectedKeyRef.current = nextKey;
  }, [selectedIds]);

  const filteredClasses = useMemo(() => {
    const q = classSearch.trim();
    if (!q) return classrooms;
    return classrooms.filter((c) => trIncludes([c.ad, c.alan_ad].filter(Boolean).join(' '), q));
  }, [classSearch, classrooms]);

  const excludedVeliSet = useMemo(() => new Set(excludedVeliIds), [excludedVeliIds]);
  const excludedStudentSet = useMemo(() => new Set(excludedStudentIds), [excludedStudentIds]);

  const sendableClasses = useMemo(() => {
    if (!preview) return [];
    return preview.filter(
      (c) => !c.empty_grid && (c.has_changes || includeUnchanged.includes(c.sinif_id)),
    );
  }, [includeUnchanged, preview]);

  const totalSelectedRecipients = useMemo(() => {
    let total = 0;
    for (const c of sendableClasses) {
      if (sendVeli) {
        for (const v of c.veliler || []) {
          if (v.has_phone && !excludedVeliSet.has(v.id)) total += 1;
        }
      }
      if (sendOgrenci) {
        for (const s of c.students || []) {
          if (s.has_phone && !excludedStudentSet.has(s.id)) total += 1;
        }
      }
    }
    return total;
  }, [excludedStudentSet, excludedVeliSet, sendOgrenci, sendVeli, sendableClasses]);

  const toggleClass = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleVeli = (id: number) => {
    setExcludedVeliIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleStudent = (id: number) => {
    setExcludedStudentIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const setClassAllRecipients = (cls: ScheduleNotifyClassPreview, include: boolean) => {
    const veliIds = (cls.veliler || []).filter((v) => v.has_phone).map((v) => v.id);
    const stuIds = (cls.students || []).filter((s) => s.has_phone).map((s) => s.id);
    if (include) {
      setExcludedVeliIds((prev) => prev.filter((id) => !veliIds.includes(id)));
      setExcludedStudentIds((prev) => prev.filter((id) => !stuIds.includes(id)));
    } else {
      setExcludedVeliIds((prev) => Array.from(new Set([...prev, ...veliIds])));
      setExcludedStudentIds((prev) => Array.from(new Set([...prev, ...stuIds])));
    }
  };

  const runPreview = async () => {
    if (!termId || !versionId) {
      message.warning('Önce dönem ve saat programı seçin.');
      return;
    }
    if (!selectedIds.length) {
      message.warning('En az bir sınıf seçin.');
      return;
    }
    setLoadingPreview(true);
    setError(null);
    try {
      const res = await previewScheduleNotify({
        term_id: termId,
        version_id: versionId,
        sinif_ids: selectedIds,
      });
      setPreview(res.classes);
      setIncludeUnchanged([]);
      setExcludedVeliIds([]);
      setExcludedStudentIds([]);
      setRecipFilter('all');
      setRecipSearch('');
      setExpandedSinifIds(res.classes.length === 1 ? [res.classes[0].sinif_id] : []);
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : 'Önizleme alınamadı.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const toggleIncludeUnchanged = (sinifId: number, checked: boolean) => {
    setIncludeUnchanged((prev) =>
      checked ? Array.from(new Set([...prev, sinifId])) : prev.filter((id) => id !== sinifId),
    );
  };

  useEffect(() => {
    if (!open || !batchId || progress?.state === 'done') return;
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await fetchScheduleNotifyProgress(batchId);
        if (cancelled) return;
        setProgress(res);
        setError(null);
        if (res.state === 'done') setSending(false);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'İlerleme alınamadı.');
          setSending(false);
          if (termId) window.sessionStorage.removeItem(planBatchKey(termId));
          setBatchId(null);
          window.clearInterval(timer);
        }
      }
    };
    tick();
    const timer = window.setInterval(tick, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, batchId, progress?.state, termId]);

  const handleClose = () => {
    if (progress?.state === 'done' && termId) {
      window.sessionStorage.removeItem(planBatchKey(termId));
    }
    onClose();
  };

  const runSend = async () => {
    if (!termId || !versionId) return;
    if (!sendVeli && !sendOgrenci) {
      message.warning('En az bir alıcı grubu (Veli veya Öğrenci) seçin.');
      return;
    }
    if (!preview?.length) {
      message.warning('Önce alıcıları önizleyin.');
      return;
    }
    if (!sendableClasses.length) {
      message.warning('Gönderilecek sınıf yok. Değişmemiş sınıflar için "Yine de gönder" seçin.');
      return;
    }
    if (totalSelectedRecipients === 0) {
      message.warning('Seçili sınıflarda gönderilecek en az bir veli veya öğrenci seçin.');
      return;
    }

    setSending(true);
    setError(null);
    try {
      const sendTo: Array<'veli' | 'ogrenci'> = [];
      if (sendVeli) sendTo.push('veli');
      if (sendOgrenci) sendTo.push('ogrenci');
      const res = await sendScheduleNotify({
        term_id: termId,
        version_id: versionId,
        sinif_ids: sendableClasses.map((c) => c.sinif_id),
        force_unchanged_ids: includeUnchanged,
        send_to: sendTo,
        exclude_veli_ids: excludedVeliIds,
        exclude_ogrenci_ids: excludedStudentIds,
      });
      window.sessionStorage.setItem(planBatchKey(termId), res.batch_id);
      setBatchId(res.batch_id);
      setProgress(res);
      setSending(res.state !== 'done');
      if (res.state === 'done') {
        message.success(
          `${res.sent} kişiye gönderildi`
          + (res.failed ? ` · ${res.failed} başarısız` : '')
          + (res.skipped ? ` · ${res.skipped} atlandı` : ''),
        );
      }
    } catch (err) {
      setSending(false);
      setError(err instanceof Error ? err.message : 'Gönderim başarısız.');
    }
  };

  return (
    <Modal
      rootClassName="smod-modal"
      title={null}
      closable={false}
      footer={null}
      open={open}
      onCancel={handleClose}
      width="min(620px, calc(100vw - 24px))"
      destroyOnHidden
      centered
    >
      <header className="smod-head">
        <div className="smod-head-left">
          <div className="smod-head-ico is-green" aria-hidden>
            <SendOutlined />
          </div>
          <div className="smod-head-text">
            <h2>WhatsApp ile Gönder</h2>
            <p>PDF gönderilecek veli ve öğrencileri seçin</p>
          </div>
        </div>
        <button
          type="button"
          className="smod-close"
          aria-label="Kapat"
          onClick={handleClose}
        >
          <CloseOutlined />
        </button>
      </header>

      <div className="smod-body">
        {progress && (
          <Alert
            type={progress.state === 'done' ? (progress.failed ? 'warning' : 'success') : 'info'}
            showIcon
            message={
              progress.state === 'running'
                ? `${progress.label || 'Program'} gönderiliyor · ${progress.done} / ${progress.total}`
                : `${progress.sent} iletildi${progress.failed ? ` · ${progress.failed} gitmedi` : ''}${progress.skipped ? ` · ${progress.skipped} atlandı` : ''}`
            }
            description="Pencereyi kapatabilirsiniz; gönderim sunucuda devam eder."
          />
        )}

        <section className="smod-section">
          <div className="smod-section-head">
            <span className="smod-label">Sınıflar</span>
            <div className="smod-link-row">
              <span className="smod-badge">
                {selectedIds.length}/{classrooms.length} seçili
              </span>
              <button
                type="button"
                className="smod-text-btn"
                onClick={() => setSelectedIds(classrooms.map((c) => c.id))}
              >
                Tümü
              </button>
              <button
                type="button"
                className="smod-text-btn is-muted"
                onClick={() => setSelectedIds([])}
              >
                Temizle
              </button>
            </div>
          </div>

          <div className="smod-class-box">
            {classrooms.length > 6 && (
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined />}
                placeholder="Sınıf ara…"
                value={classSearch}
                onChange={(e) => setClassSearch(e.target.value)}
              />
            )}
            <div className="smod-class-grid">
              {filteredClasses.map((c) => {
                const active = selectedIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`smod-class-chip${active ? ' is-on' : ''}`}
                    aria-pressed={active}
                    onClick={() => toggleClass(c.id)}
                  >
                    <span className="smod-class-chip-text">
                      <strong>{c.ad}</strong>
                      {c.alan_ad && <small>{c.alan_ad}</small>}
                    </span>
                    <span className="smod-chip-check" aria-hidden>
                      <CheckOutlined />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="smod-section">
          <span className="smod-label">Alıcı Grupları</span>
          <div className="smod-two-col">
            <button
              type="button"
              className={`smod-card-btn is-green${sendVeli ? ' is-on' : ''}`}
              aria-pressed={sendVeli}
              onClick={() => setSendVeli((v) => !v)}
            >
              <span className="smod-card-ico" aria-hidden>
                <TeamOutlined />
              </span>
              <span className="smod-card-meta">
                <strong>Veliler</strong>
                <span>Kayıtlı veli hatları</span>
              </span>
            </button>

            <button
              type="button"
              className={`smod-card-btn is-green${sendOgrenci ? ' is-on' : ''}`}
              aria-pressed={sendOgrenci}
              onClick={() => setSendOgrenci((v) => !v)}
            >
              <span className="smod-card-ico" aria-hidden>
                <UserOutlined />
              </span>
              <span className="smod-card-meta">
                <strong>Öğrenciler</strong>
                <span>Kayıtlı öğrenci hatları</span>
              </span>
            </button>
          </div>
        </section>

        {error && <Alert type="error" showIcon message={error} />}

        {loadingPreview && (
          <div className="smod-loading">
            <Spin size="small" />
            <span>Veli ve öğrenci listesi hazırlanıyor…</span>
          </div>
        )}

        {preview && !loadingPreview && (
          <section className="smod-section">
            <div className="smod-section-head">
              <span className="smod-label">Alıcı Listesi (Çıkar / Ekle)</span>
              <span className="smod-badge">{totalSelectedRecipients} kişi seçili</span>
            </div>
            <div className="smod-preview-list">
              {preview.map((c) => {
                const isWarn = c.empty_grid || !c.has_changes;
                const expanded = expandedSinifIds.includes(c.sinif_id);
                const veliler = c.veliler || [];
                const students = c.students || [];
                const activeVeli = sendVeli
                  ? veliler.filter((v) => v.has_phone && !excludedVeliSet.has(v.id)).length
                  : 0;
                const activeStu = sendOgrenci
                  ? students.filter((s) => s.has_phone && !excludedStudentSet.has(s.id)).length
                  : 0;

                const q = recipSearch.trim();
                const showVeliler = sendVeli && (recipFilter === 'all' || recipFilter === 'veli');
                const showStudents = sendOgrenci && (recipFilter === 'all' || recipFilter === 'ogrenci');
                const visibleVeliler = showVeliler
                  ? veliler.filter(
                      (v) => !q || trIncludes([v.name, v.ogrenci_ad, v.phone].filter(Boolean).join(' '), q),
                    )
                  : [];
                const visibleStudents = showStudents
                  ? students.filter(
                      (s) => !q || trIncludes([s.name, s.phone].filter(Boolean).join(' '), q),
                    )
                  : [];

                return (
                  <div
                    key={c.sinif_id}
                    className={`smod-preview-card${isWarn ? ' is-warn' : ''}`}
                  >
                    <div className="smod-preview-top">
                      <strong>{c.sinif_ad}</strong>
                      <div className="smod-preview-stats">
                        <span className="smod-stat-pill">
                          {activeVeli}/{c.veli_count} veli
                        </span>
                        <span className="smod-stat-pill">
                          {activeStu}/{c.student_count} öğrenci
                        </span>
                      </div>
                    </div>
                    <p className="smod-preview-msg">
                      {c.warning || 'Programda değişiklik var — gönderime hazır.'}
                    </p>
                    {!c.has_changes && !c.empty_grid && (
                      <Checkbox
                        checked={includeUnchanged.includes(c.sinif_id)}
                        onChange={(e) => toggleIncludeUnchanged(c.sinif_id, e.target.checked)}
                      >
                        Değişiklik olmasa da yine de gönder
                      </Checkbox>
                    )}

                    {(veliler.length > 0 || students.length > 0) && (
                      <button
                        type="button"
                        className="smod-recip-toggle"
                        aria-expanded={expanded}
                        onClick={() =>
                          setExpandedSinifIds((prev) =>
                            prev.includes(c.sinif_id)
                              ? prev.filter((id) => id !== c.sinif_id)
                              : [...prev, c.sinif_id],
                          )
                        }
                      >
                        {expanded
                          ? 'Kişi listesini gizle'
                          : `Kişileri gör / çıkar-ekle (${veliler.length + students.length})`}
                      </button>
                    )}

                    {expanded && (
                      <div className="smod-recip-wrap">
                        <div className="smod-recip-toolbar">
                          <div className="smod-recip-tabs" role="tablist" aria-label="Kişi filtresi">
                            {([
                              ['all', 'Tümü'],
                              ['veli', `Veliler (${veliler.length})`],
                              ['ogrenci', `Öğrenciler (${students.length})`],
                            ] as const).map(([val, label]) => (
                              <button
                                key={val}
                                type="button"
                                role="tab"
                                aria-selected={recipFilter === val}
                                className={recipFilter === val ? 'is-on' : ''}
                                onClick={() => setRecipFilter(val)}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          <div className="smod-link-row">
                            <button
                              type="button"
                              className="smod-text-btn"
                              onClick={() => setClassAllRecipients(c, true)}
                            >
                              Tümünü ekle
                            </button>
                            <button
                              type="button"
                              className="smod-text-btn is-muted"
                              onClick={() => setClassAllRecipients(c, false)}
                            >
                              Tümünü çıkar
                            </button>
                          </div>
                        </div>

                        {veliler.length + students.length > 5 && (
                          <Input
                            size="small"
                            allowClear
                            prefix={<SearchOutlined />}
                            placeholder="Veli, öğrenci veya telefon ara…"
                            value={recipSearch}
                            onChange={(e) => setRecipSearch(e.target.value)}
                          />
                        )}

                        <div className="smod-recip-list">
                          {visibleVeliler.map((v) => {
                            const excluded = excludedVeliSet.has(v.id);
                            return (
                              <button
                                key={`v-${v.id}`}
                                type="button"
                                disabled={!v.has_phone}
                                className={`smod-recip-row${excluded ? ' is-excluded' : ''}`}
                                aria-pressed={v.has_phone && !excluded}
                                onClick={() => toggleVeli(v.id)}
                              >
                                <div className="smod-recip-main">
                                  <span className="smod-recip-kind is-veli">Veli</span>
                                  <div className="smod-recip-info">
                                    <strong>{v.name || 'Veli'}</strong>
                                    <small>
                                      {v.has_phone ? formatPhone(v.phone) : 'Telefon yok'}
                                      {v.ogrenci_ad ? ` · Öğr: ${v.ogrenci_ad}` : ''}
                                    </small>
                                  </div>
                                </div>
                                <span className="smod-recip-state">
                                  {!v.has_phone ? 'No yok' : excluded ? 'Çıkarıldı' : 'Dahil'}
                                </span>
                              </button>
                            );
                          })}

                          {visibleStudents.map((s) => {
                            const excluded = excludedStudentSet.has(s.id);
                            return (
                              <button
                                key={`s-${s.id}`}
                                type="button"
                                disabled={!s.has_phone}
                                className={`smod-recip-row${excluded ? ' is-excluded' : ''}`}
                                aria-pressed={s.has_phone && !excluded}
                                onClick={() => toggleStudent(s.id)}
                              >
                                <div className="smod-recip-main">
                                  <span className="smod-recip-kind">Öğr</span>
                                  <div className="smod-recip-info">
                                    <strong>{s.name || 'Öğrenci'}</strong>
                                    <small>
                                      {s.has_phone ? formatPhone(s.phone) : 'Telefon yok'}
                                    </small>
                                  </div>
                                </div>
                                <span className="smod-recip-state">
                                  {!s.has_phone ? 'No yok' : excluded ? 'Çıkarıldı' : 'Dahil'}
                                </span>
                              </button>
                            );
                          })}

                          {visibleVeliler.length === 0 && visibleStudents.length === 0 && (
                            <p className="smod-note" style={{ textAlign: 'center' }}>
                              Eşleşen kişi bulunamadı.
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>

      <footer className="smod-foot">
        {progress?.state === 'running' ? (
          <button type="button" className="smod-btn smod-btn-ghost" onClick={handleClose}>
            Kapat
          </button>
        ) : (
          <>
            <button type="button" className="smod-btn smod-btn-ghost" onClick={handleClose}>
              Vazgeç
            </button>
            <button
              type="button"
              className="smod-btn smod-btn-ghost"
              disabled={!termId || !versionId || !selectedIds.length || loadingPreview}
              onClick={() => void runPreview()}
            >
              {loadingPreview ? <LoadingOutlined /> : <EyeOutlined />}
              <span>{preview ? 'Yeniden Önizle' : 'Alıcıları Önizle'}</span>
            </button>
            <button
              type="button"
              className="smod-btn smod-btn-green"
              disabled={
                sending ||
                !preview?.length ||
                sendableClasses.length === 0 ||
                totalSelectedRecipients === 0 ||
                (!sendVeli && !sendOgrenci)
              }
              onClick={() => void runSend()}
            >
              {sending ? <LoadingOutlined /> : <SendOutlined />}
              <span>
                {sending
                  ? 'Gönderiliyor…'
                  : totalSelectedRecipients > 0
                    ? `Gönder (${totalSelectedRecipients} kişi)`
                    : 'Gönder'}
              </span>
            </button>
          </>
        )}
      </footer>
    </Modal>
  );
}
