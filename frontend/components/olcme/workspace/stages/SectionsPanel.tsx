'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Layers,
  Link2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { curriculumApi, examApi } from '../../api';
import type { ExamDetail, ExamSection, SubjectItem } from '../../types';
import { BAND_LGS, BAND_YKS, bandIsLocked, bandLabel, resolveBand } from '../../curriculum-band';
import { subjectLabel } from '../../SubjectPicker';
import { useOlcmePermissions } from '../../useOlcmePath';
import { WsSelect } from '../controls/WsControls';
import w from '../theme.module.css';
import sp from './sectionsPanel.module.css';

function errText(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

function nextMainRange(exam: ExamDetail, count: number) {
  const mains = (exam.sections || []).filter(sec => !sec.is_sub_section);
  const lastEnd = mains.reduce((maxEnd, sec) => Math.max(maxEnd, sec.question_end || 0), 0);
  const start = lastEnd + 1;
  return { question_start: start, question_end: start + Math.max(1, count) - 1 };
}

/* ── Kompakt Tıklanabilir Müfredat Pill Seçici ─────────────────────────── */

function SubjectBadgePicker({
  subjects,
  value,
  disabled,
  ariaLabel,
  onSelect,
}: {
  subjects: SubjectItem[];
  value: number | null;
  disabled?: boolean;
  ariaLabel: string;
  onSelect: (id: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = value != null ? subjects.find(s => Number(s.id) === Number(value)) : undefined;
  const filtered = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase('tr');
    if (!needle) return subjects;
    return subjects.filter(s => subjectLabel(s).toLocaleLowerCase('tr').includes(needle));
  }, [subjects, q]);

  if (!subjects.length) return null;

  return (
    <div ref={ref} className={sp.subjectWrap}>
      <button
        type="button"
        aria-label={ariaLabel}
        disabled={disabled}
        className={`${sp.subjectPill} ${!current ? sp.subjectPillEmpty : ''}`}
        onClick={() => {
          setQ('');
          setOpen(v => !v);
        }}
      >
        <Link2 size={11} style={{ flexShrink: 0 }} />
        <span className={sp.subjectPillText}>
          {current ? subjectLabel(current) : 'Müfredat bağla'}
        </span>
      </button>

      {open && (
        <div className={sp.subjectPop} role="listbox" aria-label={ariaLabel}>
          <div style={{ position: 'relative' }}>
            <Search
              size={13}
              style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--ws-muted)' }}
            />
            <input
              className={w.input}
              style={{ minHeight: 32, paddingLeft: 28, fontSize: 12.5 }}
              placeholder="Ders ara…"
              value={q}
              onChange={e => setQ(e.target.value)}
              autoFocus
            />
          </div>
          <div className={sp.subjectList}>
            {current && (
              <button
                type="button"
                className={sp.subjectOpt}
                style={{ color: 'var(--ws-bad-text)' }}
                onClick={() => {
                  setOpen(false);
                  onSelect(null);
                }}
              >
                Bağı kaldır
              </button>
            )}
            {filtered.length === 0 ? (
              <span className={w.hint} style={{ padding: '8px 6px' }}>Eşleşen ders yok.</span>
            ) : (
              filtered.map(sub => {
                const active = Number(sub.id) === Number(value);
                return (
                  <button
                    key={sub.id}
                    type="button"
                    className={`${sp.subjectOpt} ${active ? sp.subjectOptOn : ''}`}
                    onClick={() => {
                      setOpen(false);
                      onSelect(sub.id);
                    }}
                  >
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {subjectLabel(sub)}
                    </span>
                    {active && <Check size={13} />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Ana Bölümler Paneli ───────────────────────────────────────────────── */

export default function SectionsPanel({
  exam,
  onExamUpdate,
}: {
  exam: ExamDetail;
  onExamUpdate: (e: ExamDetail) => void;
}) {
  const [open, setOpen] = useState(false);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editRange, setEditRange] = useState({ start: 1, end: 1 });
  const [confirmDelId, setConfirmDelId] = useState<number | null>(null);

  const [openSubAddId, setOpenSubAddId] = useState<number | null>(null);
  const [subSubjectId, setSubSubjectId] = useState('');
  const [subCustomName, setSubCustomName] = useState('');
  const [subCount, setSubCount] = useState('5');

  const [showMainAdd, setShowMainAdd] = useState(false);
  const [mainSubjectId, setMainSubjectId] = useState('');
  const [mainCustomName, setMainCustomName] = useState('');
  const [mainCount, setMainCount] = useState('20');

  const { canWrite } = useOlcmePermissions();
  const locked = exam.is_locked || !canWrite;
  const band = resolveBand(exam.exam_type, exam.curriculum_band);

  useEffect(() => {
    curriculumApi
      .listSubjects(undefined, band)
      .then(data => setSubjects(Array.isArray(data) ? data : []))
      .catch(() => setSubjects([]));
  }, [band, exam.id]);

  const mains = useMemo(
    () => (exam.sections || []).filter(sec => !sec.is_sub_section).slice().sort((a, b) => a.order - b.order),
    [exam.sections],
  );
  const subsOf = (main: ExamSection) =>
    (exam.sections || [])
      .filter(sec => sec.is_sub_section && sec.parent_section === main.id)
      .slice()
      .sort((a, b) => a.order - b.order);

  const totalQuestions = mains.reduce((acc, m) => acc + Math.max(0, m.question_end - m.question_start + 1), 0);
  const subjectOptions = useMemo(
    () => [
      { value: '', label: 'Özel / müfredat dışı ad…' },
      ...(Array.isArray(subjects) ? subjects : []).map(s => ({ value: String(s.id), label: subjectLabel(s) })),
    ],
    [subjects],
  );

  const bindSubject = async (sectionId: number, subjectId: number | null) => {
    setError('');
    try {
      onExamUpdate(await examApi.updateSection(exam.id, sectionId, { subject: subjectId }));
    } catch (err) {
      setError(errText(err, 'Müfredat bağlanamadı.'));
    }
  };

  const saveRange = async (sectionId: number) => {
    if (editRange.end < editRange.start || editRange.start < 1) {
      setError('Geçerli bir soru aralığı girin.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      onExamUpdate(
        await examApi.updateSection(exam.id, sectionId, {
          question_start: editRange.start,
          question_end: editRange.end,
        }),
      );
      setEditingId(null);
    } catch (err) {
      setError(errText(err, 'Soru aralığı güncellenemedi.'));
    } finally {
      setBusy(false);
    }
  };

  const removeSection = async (sec: ExamSection) => {
    setConfirmDelId(null);
    setError('');
    try {
      onExamUpdate(await examApi.removeSection(exam.id, sec.id));
      if (editingId === sec.id) setEditingId(null);
    } catch (err) {
      setError(errText(err, 'Bölüm kaldırılamadı.'));
    }
  };

  const addSub = async (parent: ExamSection) => {
    const picked = subSubjectId ? subjects.find(s => String(s.id) === subSubjectId) : undefined;
    const name = (picked ? subjectLabel(picked) : subCustomName).trim();
    const count = Number(subCount);
    if (!name) {
      setError('Alt ders adı zorunludur.');
      return;
    }
    if (!Number.isFinite(count) || count < 1) {
      setError('Soru sayısı en az 1 olmalıdır.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      onExamUpdate(
        await examApi.addSection(exam.id, {
          name,
          question_count: count,
          parent_section: parent.id,
          subject: picked?.id ?? null,
        }),
      );
      setOpenSubAddId(null);
      setSubSubjectId('');
      setSubCustomName('');
      setSubCount('5');
    } catch (err) {
      setError(errText(err, 'Alt ders eklenemedi.'));
    } finally {
      setBusy(false);
    }
  };

  const addMain = async () => {
    const picked = mainSubjectId ? subjects.find(s => String(s.id) === mainSubjectId) : undefined;
    const name = (picked ? subjectLabel(picked) : mainCustomName).trim();
    const count = Number(mainCount);
    if (!name) {
      setError('Üst ders adı zorunludur.');
      return;
    }
    if (!Number.isFinite(count) || count < 1) {
      setError('Soru sayısı en az 1 olmalıdır.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      onExamUpdate(
        await examApi.addSection(exam.id, {
          name,
          ...nextMainRange(exam, count),
          subject: picked?.id ?? null,
        }),
      );
      setShowMainAdd(false);
      setMainSubjectId('');
      setMainCustomName('');
      setMainCount('20');
    } catch (err) {
      setError(errText(err, 'Üst ders eklenemedi.'));
    } finally {
      setBusy(false);
    }
  };

  const renderRightControls = (sec: ExamSection, isMain: boolean) => {
    const count = Math.max(0, sec.question_end - sec.question_start + 1);
    if (editingId === sec.id) {
      return (
        <div className={sp.rangeEdit}>
          <input
            type="number"
            min={1}
            className={sp.rangeInput}
            value={editRange.start}
            onChange={e => setEditRange(p => ({ ...p, start: Number(e.target.value) || 1 }))}
            aria-label="Başlangıç sorusu"
          />
          <span style={{ color: 'var(--ws-muted)', fontSize: 12 }}>–</span>
          <input
            type="number"
            min={1}
            className={sp.rangeInput}
            value={editRange.end}
            onChange={e => setEditRange(p => ({ ...p, end: Number(e.target.value) || 1 }))}
            aria-label="Bitiş sorusu"
          />
          <button
            type="button"
            className={`${w.btnPrimary} ${w.btnSm}`}
            disabled={busy}
            onClick={() => saveRange(sec.id)}
          >
            <Check size={13} />
          </button>
          <button type="button" className={sp.iconBtn} onClick={() => setEditingId(null)} aria-label="Vazgeç">
            <X size={13} />
          </button>
        </div>
      );
    }

    return (
      <div className={sp.rowRight}>
        <span className={sp.rangeBadge}>
          <strong>{sec.question_start}–{sec.question_end}</strong>
          <span>· {count}{isMain ? ' soru' : ''}</span>
        </span>
        {!locked && (
          confirmDelId === sec.id ? (
            <div className={w.confirmBar}>
              <button type="button" className={w.confirmYes} onClick={() => removeSection(sec)}>
                Sil
              </button>
              <button type="button" className={w.confirmNo} onClick={() => setConfirmDelId(null)}>
                İptal
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className={sp.iconBtn}
                aria-label={`${sec.name} aralığını düzenle`}
                onClick={() => {
                  setEditingId(sec.id);
                  setEditRange({ start: sec.question_start, end: sec.question_end });
                  setError('');
                }}
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
                className={`${sp.iconBtn} ${sp.iconBtnDanger}`}
                aria-label={`${sec.name} bölümünü kaldır`}
                onClick={() => setConfirmDelId(sec.id)}
              >
                <Trash2 size={13} />
              </button>
            </>
          )
        )}
      </div>
    );
  };

  const preview = nextMainRange(exam, Number(mainCount) || 1);

  return (
    <section className={sp.card} aria-label="Bölümler ve ders yapısı">
      <button
        type="button"
        className={`${sp.toggleHead} ${open ? sp.toggleHeadOpen : ''}`}
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
      >
        <div className={sp.headLeft}>
          <span className={sp.iconBox}>
            <Layers size={16} />
          </span>
          <h2 className={sp.title}>Bölümler &amp; Ders Yapısı</h2>
          <span className={sp.summaryPill}>
            {mains.length} üst ders · {totalQuestions} soru
          </span>
        </div>
        <div className={sp.headRight}>
          <ChevronDown size={17} className={`${sp.chevron} ${open ? sp.chevronOpen : ''}`} />
        </div>
      </button>

      {open && (
        <div className={sp.body}>
          {error && (
            <p className={w.errInline} style={{ display: 'flex', alignItems: 'center', gap: 6 }} role="alert">
              <AlertTriangle size={14} />
              <span style={{ flex: 1 }}>{error}</span>
              <button
                type="button"
                onClick={() => setError('')}
                aria-label="Kapat"
                style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', display: 'inline-flex' }}
              >
                <X size={13} />
              </button>
            </p>
          )}

          <div className={sp.topMeta}>
            <div className={sp.bandGroup}>
              <span>Müfredat:</span>
              {bandIsLocked(exam.exam_type) || locked ? (
                <span className={`${sp.bandPill} ${sp.bandPillOn}`}>{bandLabel(band)}</span>
              ) : (
                <>
                  <button
                    type="button"
                    className={`${sp.bandPill} ${band === BAND_YKS ? sp.bandPillOn : ''}`}
                    onClick={() =>
                      examApi
                        .update(exam.id, { curriculum_band: BAND_YKS } as Partial<ExamDetail>)
                        .then(onExamUpdate)
                        .catch(err => setError(errText(err, 'Müfredat güncellenemedi.')))
                    }
                  >
                    {bandLabel(BAND_YKS)}
                  </button>
                  <button
                    type="button"
                    className={`${sp.bandPill} ${band === BAND_LGS ? sp.bandPillOn : ''}`}
                    onClick={() =>
                      examApi
                        .update(exam.id, { curriculum_band: BAND_LGS } as Partial<ExamDetail>)
                        .then(onExamUpdate)
                        .catch(err => setError(errText(err, 'Müfredat güncellenemedi.')))
                    }
                  >
                    {bandLabel(BAND_LGS)}
                  </button>
                </>
              )}
            </div>

            <span className={w.hint}>
              Toplam <strong>{totalQuestions}</strong> soru · <strong>{mains.length}</strong> üst ders
            </span>
          </div>

          {mains.length === 0 ? (
            <div className={w.emptyBox}>
              Henüz bölüm eklenmedi. Aşağıdan ilk üst dersi (örn. Türkçe, Fen Bilimleri) ekleyebilirsiniz.
            </div>
          ) : (
            mains.map(main => {
              const subs = subsOf(main);
              const addingHere = openSubAddId === main.id;
              return (
                <div key={main.id} className={sp.secCard}>
                  <div className={`${sp.mainRow} ${subs.length > 0 || !locked ? sp.mainRowHasSubs : ''}`}>
                    <div className={sp.rowLeft}>
                      <span className={sp.badgeMain}>Üst ders</span>
                      <span className={sp.mainName}>{main.name}</span>
                      <SubjectBadgePicker
                        subjects={subjects}
                        value={main.subject}
                        disabled={locked}
                        ariaLabel={`${main.name} müfredat bağı`}
                        onSelect={id => bindSubject(main.id, id)}
                      />
                    </div>
                    {renderRightControls(main, true)}
                  </div>

                  {subs.length > 0 && (
                    <div className={sp.subList}>
                      {subs.map(sub => (
                        <div key={sub.id} className={sp.subRow}>
                          <div className={sp.rowLeft}>
                            <span className={sp.subName}>{sub.name}</span>
                            <SubjectBadgePicker
                              subjects={subjects}
                              value={sub.subject}
                              disabled={locked}
                              ariaLabel={`${sub.name} müfredat bağı`}
                              onSelect={id => bindSubject(sub.id, id)}
                            />
                          </div>
                          {renderRightControls(sub, false)}
                        </div>
                      ))}
                    </div>
                  )}

                  {!locked && (
                    <div className={sp.subAddFoot}>
                      {!addingHere ? (
                        <button
                          type="button"
                          className={sp.addTrigger}
                          onClick={() => {
                            setOpenSubAddId(main.id);
                            setSubSubjectId('');
                            setSubCustomName('');
                            setSubCount('5');
                            setError('');
                          }}
                        >
                          <Plus size={13} />
                          Alt ders ekle
                        </button>
                      ) : (
                        <div className={sp.addForm}>
                          <div className={w.field} style={{ flex: '1 1 200px' }}>
                            <span className={w.label}>Müfredat dersi</span>
                            <WsSelect
                              ariaLabel="Eklenecek alt ders"
                              value={subSubjectId}
                              options={subjectOptions}
                              onChange={val => {
                                setSubSubjectId(val);
                                const hit = subjects.find(s => String(s.id) === val);
                                if (hit) setSubCustomName(subjectLabel(hit));
                              }}
                            />
                          </div>
                          {!subSubjectId && (
                            <div className={w.field} style={{ flex: '1 1 160px' }}>
                              <label className={w.label}>Ders adı</label>
                              <input
                                className={w.input}
                                placeholder="Örn: Fizik"
                                value={subCustomName}
                                onChange={e => setSubCustomName(e.target.value)}
                              />
                            </div>
                          )}
                          <div className={w.field} style={{ width: 84 }}>
                            <label className={w.label}>Soru</label>
                            <input
                              type="number"
                              min={1}
                              className={w.input}
                              value={subCount}
                              onChange={e => setSubCount(e.target.value)}
                            />
                          </div>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className={`${w.btnPrimary} ${w.btnSm}`}
                              disabled={busy}
                              onClick={() => addSub(main)}
                            >
                              Ekle
                            </button>
                            <button
                              type="button"
                              className={`${w.btn} ${w.btnSm}`}
                              onClick={() => setOpenSubAddId(null)}
                            >
                              İptal
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {!locked && (
            showMainAdd ? (
              <div className={sp.mainAddBox}>
                <div className={w.field} style={{ flex: '1 1 220px' }}>
                  <span className={w.label}>Üst ders (müfredat)</span>
                  <WsSelect
                    ariaLabel="Eklenecek üst ders"
                    value={mainSubjectId}
                    options={subjectOptions}
                    onChange={val => {
                      setMainSubjectId(val);
                      const hit = subjects.find(s => String(s.id) === val);
                      if (hit) setMainCustomName(subjectLabel(hit));
                    }}
                  />
                </div>
                {!mainSubjectId && (
                  <div className={w.field} style={{ flex: '1 1 180px' }}>
                    <label className={w.label}>Alan adı</label>
                    <input
                      className={w.input}
                      placeholder="Örn: Fen Bilimleri"
                      value={mainCustomName}
                      onChange={e => setMainCustomName(e.target.value)}
                    />
                  </div>
                )}
                <div className={w.field} style={{ width: 92 }}>
                  <label className={w.label}>Soru</label>
                  <input
                    type="number"
                    min={1}
                    className={w.input}
                    value={mainCount}
                    onChange={e => setMainCount(e.target.value)}
                  />
                </div>
                <span className={sp.rangeBadge}>
                  <strong>{preview.question_start}–{preview.question_end}</strong>
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`${w.btnPrimary} ${w.btnSm}`}
                    disabled={busy}
                    onClick={addMain}
                  >
                    <Plus size={13} />
                    Üst ders ekle
                  </button>
                  <button
                    type="button"
                    className={`${w.btn} ${w.btnSm}`}
                    onClick={() => setShowMainAdd(false)}
                  >
                    İptal
                  </button>
                </div>
              </div>
            ) : (
              <div className={sp.mainAddBar}>
                <button
                  type="button"
                  className={`${w.btn} ${w.btnSm}`}
                  onClick={() => {
                    setShowMainAdd(true);
                    setError('');
                  }}
                >
                  <Plus size={14} />
                  Üst ders ekle
                </button>
              </div>
            )
          )}
        </div>
      )}
    </section>
  );
}
