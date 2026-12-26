'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Link2,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { answerKeyApi, curriculumApi } from '../../api';
import type {
  AnswerChoice,
  ExamDetail,
  ExamSection,
  OutcomeItem,
  SubjectItem,
  TopicItem,
} from '../../types';
import { curriculumProgramForExam, topicDisplayName } from '../../curriculum-band';
import {
  dottedParts,
  filterTopicsByQuery,
  topicNameBelongsElsewhere,
} from '../../outcome-search';
import { optionalSectionIds } from '../../section-ranges';
import { WsSelect } from '../controls/WsControls';
import w from '../theme.module.css';
import a from './answerStudio.module.css';

export type OutcomeRowState = 'linked' | 'topic' | 'suggested' | 'missed' | 'none';

export interface OutcomeGridRow {
  question_number: number;
  correct_answer: AnswerChoice;
  is_cancelled: boolean;
  section_id: number;
  section_name: string;
  outcome_id: number | null;
  sub_outcome_id: number | null;
  outcome_code: string;
  outcome_text: string;
  topic_name: string;
  imported_outcome_text: string;
  item_id: number | null;
}

interface SectionInfo {
  section: ExamSection;
  subject: SubjectItem | null;
  topics: TopicItem[];
}

const norm = (v: string) => (v || '').trim().replace(/\.+$/, '').toLocaleLowerCase('tr');

function isDumpTopic(topic: TopicItem): boolean {
  return (topic.name || '').trim() === 'Toplu Yükleme' || (topic.code || '').trim().toUpperCase() === 'TOPLU';
}

function withoutGrade(name: string): string {
  const raw = (name || '').trim();
  if (!raw) return '';
  const parts = raw.split(/\s*·\s*/).map(part => part.trim()).filter(Boolean);
  const kept = parts.filter(part => !/^\d+\.\s*s[ıi]n[ıi]f$/i.test(part) && !/^maarif$/i.test(part));
  return (kept.join(' · ') || raw).trim();
}

function findTopicForOutcome(topics: TopicItem[], outcomeId: number): string {
  for (const t of topics) {
    if (isDumpTopic(t)) continue;
    if ((t.outcomes ?? []).some(o => o.id === outcomeId)) return withoutGrade(t.name);
  }
  return '';
}

function topicsForHomeSubject(home: SubjectItem | null, allSubjects: SubjectItem[], program = ''): TopicItem[] {
  return (home?.topics ?? []).filter(t =>
    !isDumpTopic(t)
    && (!program || !t.program || t.program === program)
    && !topicNameBelongsElsewhere(t, home, allSubjects),
  );
}

function topicsForSection(examType: string, sectionName: string, home: SubjectItem | null, tree: SubjectItem[]): TopicItem[] {
  const program = curriculumProgramForExam(examType);
  const topics = topicsForHomeSubject(home, tree, program);
  if (examType !== 'AYT_11' || sectionName !== 'Matematik') return topics;
  const extra = tree.find(subject => (subject.code || '').toUpperCase() === 'GEOMETRI');
  if (!extra || extra.id === home?.id) return topics;
  const seen = new Set(topics.map(topic => topic.id));
  for (const topic of topicsForHomeSubject(extra, tree, program)) {
    if (!seen.has(topic.id)) topics.push(topic);
  }
  return topics;
}

function firstOutcomeForImported(topics: TopicItem[], raw: string): OutcomeItem | null {
  const code = (raw || '').trim().replace(/\.+$/, '').toLowerCase();
  if (!code) return null;
  const queryParts = dottedParts(code);
  for (const t of topics) {
    if (isDumpTopic(t)) continue;
    const outcomes = t.outcomes ?? [];
    const exact = outcomes.find(o => (o.code || '').trim().replace(/\.+$/, '').toLowerCase() === code);
    if (exact) return exact;
    const under = outcomes.find(o => {
      const parts = dottedParts(o.code || '');
      return parts.length > queryParts.length && queryParts.every((p, i) => parts[i] === p);
    });
    if (under && queryParts.length >= 3) return under;
  }
  const needle = (raw || '').trim().toLowerCase();
  for (const t of topics) {
    if (isDumpTopic(t)) continue;
    const hit = (t.outcomes ?? []).find(o => (o.text || '').trim().toLowerCase() === needle);
    if (hit) return hit;
  }
  return null;
}

interface ComputedRow extends OutcomeGridRow {
  idx: number;
  state: OutcomeRowState;
  resolvedTopic: string;
  suggestion: OutcomeItem | null;
}

export default function OutcomesPanel({
  exam,
  sections,
  rows,
  subjects,
  primaryAnswerKeyId,
  sectionFilter,
  onlyMissing,
  saving,
  onPickOutcome,
  onBulkPickOutcome,
  onAcceptSuggestions,
  onRepairLinks,
  onRefresh,
  onShowToast,
}: {
  exam: ExamDetail;
  sections: ExamSection[];
  rows: OutcomeGridRow[];
  subjects: SubjectItem[];
  primaryAnswerKeyId: number | null;
  sectionFilter: number | 'all';
  onlyMissing: boolean;
  saving: boolean;
  onPickOutcome: (rowIdx: number, outcome: OutcomeItem | null) => Promise<void>;
  onBulkPickOutcome: (rowIdxs: number[], outcome: OutcomeItem) => Promise<void>;
  onAcceptSuggestions: (items: { item_id: number; outcome: OutcomeItem }[]) => Promise<void>;
  onRepairLinks: () => Promise<void>;
  onRefresh: (opts?: { preserveAnswers?: boolean }) => Promise<void>;
  onShowToast: (kind: 'ok' | 'warn' | 'err', text: string) => void;
}) {
  const [allSubjects, setAllSubjects] = useState<SubjectItem[]>([]);
  const [linkingId, setLinkingId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const autoExpandedRef = useRef(false);
  const [pickerIdx, setPickerIdx] = useState<number | null>(null);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [recentBySection, setRecentBySection] = useState<Record<number, OutcomeItem[]>>({});
  const [pasteScope, setPasteScope] = useState<number | 'all' | null>(null);

  const optionalIds = useMemo(() => optionalSectionIds(exam.sections), [exam.sections]);

  const sectionInfos = useMemo<SectionInfo[]>(() => {
    return sections.map(sec => {
      const subject = sec.subject ? subjects.find(s => Number(s.id) === Number(sec.subject)) ?? null : null;
      return {
        section: sec,
        subject,
        topics: subject ? topicsForSection(exam.exam_type, sec.name, subject, subjects) : [],
      };
    });
  }, [sections, subjects, exam.exam_type]);

  const infoById = useMemo(() => new Map(sectionInfos.map(i => [i.section.id, i])), [sectionInfos]);
  const unlinkedInfos = useMemo(() => sectionInfos.filter(i => !i.subject), [sectionInfos]);

  useEffect(() => {
    if (!unlinkedInfos.length) return;
    curriculumApi.listSubjects().then(setAllSubjects).catch(() => {});
  }, [unlinkedInfos.length]);

  const computedRows = useMemo<ComputedRow[]>(() => {
    return rows.map((row, idx) => {
      const info = infoById.get(row.section_id);
      const imported = (row.imported_outcome_text || '').trim();
      const baseTopic = withoutGrade(row.topic_name || '');

      if (row.outcome_id) {
        return {
          ...row,
          idx,
          state: 'linked',
          resolvedTopic: baseTopic || (info ? findTopicForOutcome(info.topics, row.outcome_id) : ''),
          suggestion: null,
        };
      }
      if (imported && row.outcome_code && row.outcome_text) {
        return { ...row, idx, state: 'topic', resolvedTopic: baseTopic, suggestion: null };
      }
      const guess = imported && info ? firstOutcomeForImported(info.topics, imported) : null;
      if (guess) {
        return {
          ...row,
          idx,
          outcome_code: guess.code,
          outcome_text: guess.text,
          resolvedTopic: findTopicForOutcome(info!.topics, guess.id),
          state: 'suggested',
          suggestion: guess,
        };
      }
      return {
        ...row,
        idx,
        resolvedTopic: baseTopic,
        state: imported ? 'missed' : 'none',
        suggestion: null,
      };
    });
  }, [rows, infoById]);

  const suggestedItems = useMemo(() => {
    return computedRows
      .filter(r => r.state === 'suggested' && r.item_id != null && r.suggestion != null)
      .map(r => ({ item_id: r.item_id!, outcome: r.suggestion! }));
  }, [computedRows]);

  const grouped = useMemo(() => {
    const map = new Map<number, { name: string; items: ComputedRow[] }>();
    for (const r of computedRows) {
      if (sectionFilter !== 'all' && r.section_id !== sectionFilter) continue;
      if (onlyMissing && (r.state === 'linked' || r.state === 'topic')) continue;
      if (!map.has(r.section_id)) {
        map.set(r.section_id, { name: r.section_name, items: [] });
      }
      map.get(r.section_id)!.items.push(r);
    }
    return [...map.entries()];
  }, [computedRows, sectionFilter, onlyMissing]);

  const toggleGroup = (secId: number) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(secId)) next.delete(secId);
      else next.add(secId);
      return next;
    });
  };

  const allExpanded = grouped.length > 0 && grouped.every(([secId]) => expanded.has(secId));
  const toggleAll = () => {
    setExpanded(prev => (grouped.length > 0 && grouped.every(([secId]) => prev.has(secId)) ? new Set() : new Set(grouped.map(([secId]) => secId))));
  };

  const handleLinkSubject = async (sectionId: number, subjectId: number) => {
    setLinkingId(sectionId);
    try {
      await curriculumApi.linkSection(subjectId, sectionId);
      await onRefresh({ preserveAnswers: true });
      onShowToast('ok', 'Müfredat dersi bağlandı.');
    } catch (err) {
      onShowToast('err', err instanceof Error ? err.message : 'Ders bağlanamadı.');
    } finally {
      setLinkingId(null);
    }
  };

  /* Akıllı varsayılan akordeon: ilk eksik dersi otomatik aç */
  useEffect(() => {
    if (autoExpandedRef.current || computedRows.length === 0 || sections.length === 0) return;
    autoExpandedRef.current = true;
    const firstMissing = sections.find(sec =>
      computedRows.some(r => r.section_id === sec.id && r.state !== 'linked' && r.state !== 'topic'),
    );
    const target = firstMissing ?? sections[0];
    if (target) setExpanded(new Set([target.id]));
  }, [computedRows, sections]);

  const pickerRow = pickerIdx != null ? computedRows[pickerIdx] ?? null : null;

  const rememberRecent = (sectionId: number, o: OutcomeItem) => {
    setRecentBySection(prev => {
      const list = prev[sectionId] ?? [];
      const key = `${o.id}:${o.sub_outcome_id ?? ''}`;
      const next = [o, ...list.filter(x => `${x.id}:${x.sub_outcome_id ?? ''}` !== key)].slice(0, 5);
      return { ...prev, [sectionId]: next };
    });
  };

  const findNextEmptyIdx = (fromIdx: number, sectionId: number): number | null => {
    for (let i = fromIdx + 1; i < computedRows.length; i += 1) {
      if (computedRows[i].section_id === sectionId && computedRows[i].state !== 'linked' && computedRows[i].state !== 'topic') {
        return i;
      }
    }
    return null;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Toplu Yapıştır Aksiyon Şeridi */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <span className={w.hint}>
          {primaryAnswerKeyId
            ? 'Satıra tıklayarak kazanım seçin veya Excel/listeden toplu yapıştırın.'
            : 'Kazanım toplu yapıştırmak için önce cevap anahtarını kaydedin.'}
        </span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {sectionFilter === 'all' && grouped.length > 1 && (
            <button
              type="button"
              className={`${w.btn} ${w.btnSm}`}
              onClick={toggleAll}
            >
              {allExpanded ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
              {allExpanded ? 'Tümünü kapat' : 'Tümünü aç'}
            </button>
          )}
          <button
            type="button"
            className={`${w.btnPrimary} ${w.btnSm}`}
            disabled={!primaryAnswerKeyId || saving}
            onClick={() => setPasteScope(sectionFilter === 'all' ? 'all' : sectionFilter)}
          >
            <ClipboardPaste size={13} />
            Toplu kazanım yapıştır
          </button>
        </div>
      </div>

      {/* Öneri Bildirimi */}
      {suggestedItems.length > 0 && (
        <div className={a.notice}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <Sparkles size={15} style={{ color: 'var(--ws-primary)' }} />
            <span>
              <strong>{suggestedItems.length} soru için müfredat önerisi bulundu.</strong>{' '}
              Henüz kaydedilmediği için analizde sayılmıyor.
            </span>
          </span>
          <button
            type="button"
            className={`${w.btnPrimary} ${w.btnSm}`}
            disabled={saving}
            onClick={() => void onAcceptSuggestions(suggestedItems)}
          >
            <Check size={13} />
            Tümünü kaydet ({suggestedItems.length})
          </button>
        </div>
      )}

      {/* Müfredat Dersi Bağsız Bölümler */}
      {unlinkedInfos.length > 0 && (
        <div className={a.noticeWarn}>
          <div className={a.noticeWarnTop}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
              <AlertTriangle size={15} />
              Müfredat dersi bağlı olmayan bölümler ({unlinkedInfos.length})
            </span>
            <button
              type="button"
              className={`${w.btn} ${w.btnSm}`}
              disabled={saving}
              onClick={() => void onRepairLinks()}
            >
              <Link2 size={13} />
              Otomatik bağla
            </button>
          </div>
          <div className={a.linkList}>
            {unlinkedInfos.map(info => (
              <div key={info.section.id} className={a.linkRow}>
                <span>{info.section.name}</span>
                <div style={{ minWidth: 180 }}>
                  <WsSelect
                    ariaLabel={`${info.section.name} dersi`}
                    value=""
                    disabled={linkingId === info.section.id}
                    placeholder="Ders seç…"
                    options={allSubjects.map(sub => ({
                      value: String(sub.id),
                      label: `${sub.display_name || sub.name}${sub.exam_type_filter && sub.exam_type_filter !== 'ALL' ? ` (${sub.exam_type_filter.replace('YKS_', '')})` : ''}`,
                    }))}
                    onChange={val => { if (val) void handleLinkSubject(info.section.id, Number(val)); }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bölüm Kartları */}
      {grouped.length === 0 ? (
        <div className={w.emptyBox}>Bu filtreye uyan soru bulunamadı.</div>
      ) : (
        grouped.map(([secId, group]) => {
          const info = infoById.get(secId);
          const doneCount = group.items.filter(r => r.state === 'linked' || r.state === 'topic').length;
          const total = group.items.length;
          const pct = total ? Math.round((doneCount / total) * 100) : 0;
          const isOpen = sectionFilter !== 'all' || expanded.has(secId);
          const subjectLabel = info?.subject
            ? (info.subject.display_name || info.subject.name)
            : '';

          return (
            <section key={secId} className={a.secGroup}>
              <div className={a.secHead}>
                <div className={a.secHeadLeft}>
                  <button type="button" className={a.secCollapseBtn} onClick={() => toggleGroup(secId)}>
                    {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    <span>{group.name}</span>
                  </button>
                  {info && <span className={a.secRange}>{info.section.question_start}–{info.section.question_end}</span>}
                  {optionalIds.has(secId) && !/seçmeli/i.test(group.name) && (
                    <span className={a.optTag}>Seçmeli</span>
                  )}
                  {subjectLabel && norm(subjectLabel) !== norm(group.name) && (
                    <span className={a.secSubj}>{subjectLabel}</span>
                  )}
                </div>

                <div className={a.secHeadRight}>
                  <div className={a.secMiniBar} aria-hidden>
                    <div className={`${a.secMiniFill} ${pct === 100 ? a.secMiniFillGood : ''}`} style={{ width: `${pct}%` }} />
                  </div>
                  <span className={`${a.secMeta} ${pct === 100 ? a.secMetaGood : ''}`}>
                    {doneCount}/{total}
                  </span>
                  <button
                    type="button"
                    className={a.secActionBtn}
                    disabled={!primaryAnswerKeyId || saving}
                    onClick={() => setPasteScope(secId)}
                  >
                    <ClipboardPaste size={11} />
                    Yapıştır
                  </button>
                </div>
              </div>

              {isOpen && group.items.map(row => {
                const ans = row.is_cancelled || row.correct_answer === 'INVALID'
                  ? 'İ'
                  : row.correct_answer === 'EMPTY' ? 'B' : row.correct_answer || '—';
                const numCls = row.state === 'linked' || row.state === 'topic'
                  ? a.qNumGood
                  : row.state === 'suggested'
                    ? a.qNumWarn
                    : row.state === 'missed'
                      ? a.qNumBad
                      : '';
                const imported = (row.imported_outcome_text || '').trim();
                const differs = row.state === 'linked'
                  && imported
                  && norm(imported) !== norm(row.outcome_code)
                  && !norm(row.outcome_text).includes(norm(imported));

                return (
                  <div key={row.question_number} className={a.outRow}>
                    <span className={`${a.qNum} ${numCls}`}>{row.question_number}</span>
                    <span className={a.ansBadge}>{ans}</span>
                    <button
                      type="button"
                      className={a.outCell}
                      disabled={!info?.subject}
                      onClick={() => setPickerIdx(row.idx)}
                    >
                      {row.state === 'linked' || row.state === 'topic' || row.state === 'suggested' ? (
                        <>
                          <span className={a.outLine}>
                            {row.outcome_code && (
                              <span className={`${a.outCode} ${row.state === 'suggested' ? a.outCodeSuggest : ''}`}>
                                {row.outcome_code}
                              </span>
                            )}
                            <span>{row.outcome_text}</span>
                          </span>
                          <span className={a.outMeta}>
                            {row.state === 'topic' && <span className={a.outTag}>Konu</span>}
                            {row.state === 'suggested' && <span className={`${a.outTag} ${a.outTagSuggest}`}>Öneri · kaydedilmedi</span>}
                            {row.state !== 'topic' && row.resolvedTopic && <span>{row.resolvedTopic}</span>}
                            {differs && <span style={{ color: 'var(--ws-warn-text)' }}>Girilen: {imported}</span>}
                          </span>
                        </>
                      ) : row.state === 'missed' ? (
                        <span className={a.outMissed}>
                          Eşleşmedi: <span>{imported}</span>
                        </span>
                      ) : (
                        <span className={a.outEmpty}>
                          {info?.subject ? '+ Kazanım seç' : 'Müfredat dersi bağlı değil'}
                        </span>
                      )}
                    </button>

                    <div className={a.outActions}>
                      {row.state === 'suggested' && row.item_id != null && row.suggestion && (
                        <button
                          type="button"
                          className={`${w.btnPrimary} ${w.btnSm}`}
                          disabled={saving}
                          onClick={() => void onAcceptSuggestions([{ item_id: row.item_id!, outcome: row.suggestion! }])}
                        >
                          Kaydet
                        </button>
                      )}
                      {(row.state === 'linked' || row.state === 'topic' || row.state === 'missed' || row.state === 'suggested') && (
                        <button
                          type="button"
                          className={a.iconBtn}
                          aria-label={`${row.question_number}. sorunun kazanımını kaldır`}
                          title={row.state === 'suggested' ? 'Öneriyi ve girilen kodu kaldır' : 'Bağı kaldır'}
                          onClick={() => void onPickOutcome(row.idx, null)}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </section>
          );
        })
      )}

      {/* Konu Gruplu & Alt Kazanımlı Seçim Modalı */}
      {pickerRow && (
        <OutcomePickerModal
          row={pickerRow}
          info={infoById.get(pickerRow.section_id) ?? null}
          recentOutcomes={recentBySection[pickerRow.section_id] ?? []}
          autoAdvance={autoAdvance}
          canPrev={pickerRow.idx > 0}
          canNext={pickerRow.idx < computedRows.length - 1}
          onToggleAutoAdvance={setAutoAdvance}
          onPrev={() => setPickerIdx(Math.max(0, pickerRow.idx - 1))}
          onNext={() => setPickerIdx(Math.min(computedRows.length - 1, pickerRow.idx + 1))}
          onSelect={o => {
            rememberRecent(pickerRow.section_id, o);
            void onPickOutcome(pickerRow.idx, o);
            if (autoAdvance) {
              const nextEmpty = findNextEmptyIdx(pickerRow.idx, pickerRow.section_id);
              if (nextEmpty !== null) {
                setPickerIdx(nextEmpty);
                return;
              }
            }
            setPickerIdx(null);
          }}
          onApplyRange={(o, fromQ, toQ) => {
            rememberRecent(pickerRow.section_id, o);
            const idxs = computedRows
              .filter(r => r.section_id === pickerRow.section_id && r.question_number >= fromQ && r.question_number <= toQ)
              .map(r => r.idx);
            void onBulkPickOutcome(idxs, o);
            setPickerIdx(null);
          }}
          onClear={pickerRow.state === 'none' ? null : () => {
            setPickerIdx(null);
            void onPickOutcome(pickerRow.idx, null);
          }}
          onClose={() => setPickerIdx(null)}
        />
      )}

      {/* Toplu Kazanım Yapıştır Modalı */}
      {pasteScope !== null && primaryAnswerKeyId != null && (
        <OutcomePasteModal
          scope={pasteScope}
          rows={rows}
          sectionInfos={sectionInfos}
          examId={exam.id}
          answerKeyId={primaryAnswerKeyId}
          onScope={setPasteScope}
          onClose={() => setPasteScope(null)}
          onDone={async (kind, text) => {
            setPasteScope(null);
            await onRefresh({ preserveAnswers: true });
            onShowToast(kind, text);
          }}
        />
      )}
    </div>
  );
}

/* ── Toplu Kazanım Yapıştır Modalı ────────────────────────────────────────── */

function OutcomePasteModal({
  scope,
  rows,
  sectionInfos,
  examId,
  answerKeyId,
  onScope,
  onClose,
  onDone,
}: {
  scope: number | 'all';
  rows: OutcomeGridRow[];
  sectionInfos: SectionInfo[];
  examId: number;
  answerKeyId: number;
  onScope: (s: number | 'all') => void;
  onClose: () => void;
  onDone: (kind: 'ok' | 'warn', msg: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [createMissing, setCreateMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof answerKeyApi.bulkAssignOutcomes>> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving && !previewing) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving, previewing]);

  const targets = useMemo(() => {
    const infos = scope === 'all' ? sectionInfos : sectionInfos.filter(i => i.section.id === scope);
    const out: number[] = [];
    for (const i of infos) {
      for (let q = i.section.question_start; q <= i.section.question_end; q += 1) out.push(q);
    }
    return out;
  }, [scope, sectionInfos]);

  const lines = useMemo(() => {
    const ls = text.split(/\r?\n/).map(l => l.trim());
    while (ls.length && !ls[ls.length - 1]) ls.pop();
    return ls;
  }, [text]);

  const filled = lines.filter(Boolean).length;
  const extra = Math.max(0, lines.length - targets.length);
  const lastQ = sectionInfos.reduce((m, i) => Math.max(m, i.section.question_end), 0);
  const scopeInfo = scope === 'all' ? null : sectionInfos.find(i => i.section.id === scope) ?? null;
  const noSubject = scopeInfo ? !scopeInfo.subject : false;

  const buildAligned = () => {
    const byQ = new Map<number, string>();
    targets.forEach((q, i) => { if (lines[i]) byQ.set(q, lines[i]); });
    const existingItems = rows.filter(r => r.item_id != null).sort((x, y) => x.question_number - y.question_number);
    const aligned = existingItems.map(r => byQ.get(r.question_number) ?? '');
    const notInKey = [...byQ.keys()].filter(q => !existingItems.some(r => r.question_number === q)).length;
    return { aligned, notInKey };
  };

  const runPreview = async () => {
    const { aligned } = buildAligned();
    setPreviewing(true);
    setError('');
    try {
      const res = await answerKeyApi.bulkAssignOutcomes(examId, answerKeyId, aligned, createMissing, true);
      setPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Önizleme oluşturulamadı.');
    } finally {
      setPreviewing(false);
    }
  };

  const submit = async () => {
    const { aligned, notInKey } = buildAligned();
    setSaving(true);
    setError('');
    try {
      const res = await answerKeyApi.bulkAssignOutcomes(examId, answerKeyId, aligned, createMissing, false);
      const sent = aligned.filter(Boolean).length;
      const unmatched = Math.max(0, sent - res.matched);
      const notes = [
        res.created ? `${res.created} yeni kazanım eklendi` : '',
        res.yks_matched ? `${res.yks_matched} YKS kataloğundan` : '',
        unmatched ? `${unmatched} satır eşleşmedi` : '',
        extra ? `${extra} satır fazla` : '',
        notInKey ? `${notInKey} soru anahtarda yok` : '',
        res.foreign_subject ? `${res.foreign_subject} satır başka derse ait (yazılmadı)` : '',
      ].filter(Boolean);
      await onDone(
        unmatched || notInKey || res.foreign_subject ? 'warn' : 'ok',
        notes.length
          ? `${res.matched} soruya kazanım bağlandı · ${notes.join(' · ')}.`
          : `${res.matched} soruya kazanım bağlandı.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eşleştirme yapılamadı.');
      setSaving(false);
    }
  };

  const previewRows = useMemo(
    () => (preview?.results ?? []).filter(r => Boolean(r.input_text)),
    [preview],
  );
  const previewUnmatched = preview
    ? (preview.unmatched ?? previewRows.filter(r => !r.outcome_id && r.match_type !== 'topic' && !r.foreign_subject).length)
    : 0;

  return (
    <div className={a.modalBackdrop} onClick={e => { if (e.target === e.currentTarget && !saving && !previewing) onClose(); }}>
      <div className={a.modal} style={{ width: 'min(720px, calc(100vw - 24px))' }} role="dialog" aria-modal="true" aria-label="Toplu kazanım yapıştır">
        <div className={a.modalHead}>
          <div className={a.modalHeadTitle}>
            <strong>{preview ? 'Toplu Kazanım · Canlı Önizleme' : 'Toplu Kazanım Yapıştır'}</strong>
            <small>
              {preview
                ? 'Aşağıdaki eşleşmeler henüz veritabanına yazılmadı. Kontrol edip onaylayın.'
                : `Her satır bir soru · ${targets[0] ?? 1}. sorudan başlar (boş satır mevcut bağı korur)`}
            </small>
          </div>
          <button type="button" className={w.btnGhostIcon} onClick={onClose} disabled={saving || previewing} aria-label="Kapat">
            <X size={15} />
          </button>
        </div>

        <div className={a.modalBody}>
          {!preview ? (
            <>
              <div className={w.field}>
                <span className={w.label}>Kapsam</span>
                <WsSelect
                  ariaLabel="Kazanım yapıştırma kapsamı"
                  value={scope === 'all' ? 'all' : String(scope)}
                  disabled={saving || previewing}
                  options={[
                    { value: 'all', label: `Tüm sınav · 1–${lastQ}` },
                    ...sectionInfos.map(i => ({
                      value: String(i.section.id),
                      label: `${i.section.name} · ${i.section.question_start}–${i.section.question_end}`,
                    })),
                  ]}
                  onChange={v => onScope(v === 'all' ? 'all' : Number(v))}
                />
              </div>

              <textarea
                className={a.pasteArea}
                style={{ minHeight: 190 }}
                value={text}
                onChange={e => setText(e.target.value)}
                placeholder={'21.1.1\n21.1.2\n\nDoğal sayılarla dört işlem yapar'}
                autoFocus
                disabled={saving || previewing}
              />

              <span className={extra || (filled && lines.length < targets.length) ? a.pasteCountWarn : a.pasteCountOk}>
                {filled} kazanım · {targets.length} soru{extra ? ` · ${extra} satır fazla` : ''}
              </span>

              {noSubject && <p className={w.errInline}>Bu bölüme müfredat dersi bağlı değil; önce ders bağlayın.</p>}
              {error && <p className={w.errInline}>{error}</p>}

              <label className={a.checkRow}>
                <input
                  type="checkbox"
                  checked={createMissing}
                  onChange={e => setCreateMissing(e.target.checked)}
                  disabled={saving || previewing}
                />
                <span>Eşleşmeyenleri yalnız bu dersin müfredatına yeni kazanım olarak ekle</span>
              </label>
            </>
          ) : (
            <>
              <div className={a.drySummary}>
                <span className={`${a.dryPill} ${a.dryPillOk}`}>Eşleşti: {preview.matched - preview.created}</span>
                {preview.created > 0 && <span className={`${a.dryPill} ${a.dryPillNew}`}>Yeni Eklenecek: {preview.created}</span>}
                {preview.foreign_subject > 0 && <span className={`${a.dryPill} ${a.dryPillWarn}`}>Başka Ders: {preview.foreign_subject}</span>}
                {previewUnmatched > 0 && <span className={`${a.dryPill} ${a.dryPillBad}`}>Eşleşmedi: {previewUnmatched}</span>}
              </div>

              <div className={a.dryTableWrap}>
                <table className={a.dryTable}>
                  <thead>
                    <tr>
                      <th>Soru</th>
                      <th>Ders</th>
                      <th>Girilen</th>
                      <th>Eşleşen Kazanım</th>
                      <th>Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map(r => {
                      const isOk = Boolean(r.outcome_id || r.match_type === 'topic') && !r.created;
                      const badgeCls = r.foreign_subject
                        ? a.dryPillWarn
                        : r.created
                          ? a.dryPillNew
                          : isOk
                            ? a.dryPillOk
                            : a.dryPillBad;
                      const badgeText = r.foreign_subject
                        ? 'Başka ders'
                        : r.created
                          ? 'Yeni'
                          : isOk
                            ? (r.match_type === 'topic' ? 'Konu' : 'Eşleşti')
                            : 'Eşleşmedi';
                      return (
                        <tr key={r.question_number}>
                          <td className={a.dryNum}>{r.question_number}</td>
                          <td>{r.section_name}</td>
                          <td className={a.dryInput}>{r.input_text}</td>
                          <td>
                            {r.outcome_code || r.outcome_text
                              ? <>{r.outcome_code ? <b className={a.pickCode}>{r.outcome_code} </b> : null}{r.outcome_text}</>
                              : <span style={{ color: 'var(--ws-muted)' }}>—</span>}
                          </td>
                          <td><span className={`${a.dryPill} ${badgeCls}`}>{badgeText}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {error && <p className={w.errInline}>{error}</p>}
            </>
          )}
        </div>

        <div className={a.modalFoot}>
          {preview ? (
            <>
              <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={() => setPreview(null)} disabled={saving}>
                Geri Düzenle
              </button>
              <button
                type="button"
                className={`${w.btnPrimary} ${w.btnSm}`}
                disabled={saving}
                onClick={() => void submit()}
              >
                {saving ? 'Kaydediliyor…' : `Onayla ve Kaydet (${preview.matched} eşleşti)`}
              </button>
            </>
          ) : (
            <>
              <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={onClose} disabled={previewing}>
                Vazgeç
              </button>
              <button
                type="button"
                className={`${w.btn} ${w.btnSm}`}
                disabled={previewing || filled === 0 || noSubject}
                onClick={() => void submit()}
              >
                Doğrudan Kaydet
              </button>
              <button
                type="button"
                className={`${w.btnPrimary} ${w.btnSm}`}
                disabled={previewing || filled === 0 || noSubject}
                onClick={() => void runPreview()}
              >
                {previewing ? 'Analiz ediliyor…' : 'Önizle'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Konu Gruplu & Alt Kazanımlı Seçici Modalı ───────────────────────────── */

function OutcomePickerModal({
  row,
  info,
  recentOutcomes,
  autoAdvance,
  canPrev,
  canNext,
  onToggleAutoAdvance,
  onPrev,
  onNext,
  onSelect,
  onApplyRange,
  onClear,
  onClose,
}: {
  row: ComputedRow;
  info: SectionInfo | null;
  recentOutcomes: OutcomeItem[];
  autoAdvance: boolean;
  canPrev: boolean;
  canNext: boolean;
  onToggleAutoAdvance: (next: boolean) => void;
  onPrev: () => void;
  onNext: () => void;
  onSelect: (o: OutcomeItem) => void;
  onApplyRange: (o: OutcomeItem, fromQ: number, toQ: number) => void;
  onClear: (() => void) | null;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const [rangeEnabled, setRangeEnabled] = useState(false);
  const [rangeFrom, setRangeFrom] = useState(row.question_number);
  const [rangeTo, setRangeTo] = useState(row.question_number);

  useEffect(() => {
    setRangeFrom(row.question_number);
    setRangeTo(row.question_number);
    setRangeEnabled(false);
  }, [row.question_number]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const topics = useMemo(
    () => filterTopicsByQuery(info?.topics ?? [], search).filter(t => (t.outcomes ?? []).length > 0),
    [info?.topics, search],
  );

  const firstVisibleOutcome = useMemo<OutcomeItem | null>(() => {
    for (const t of topics) {
      if (t.outcomes.length > 0) return { ...t.outcomes[0], sub_outcome_id: null };
    }
    return null;
  }, [topics]);

  const choose = (o: OutcomeItem) => {
    if (rangeEnabled) {
      const lo = Math.min(rangeFrom, rangeTo);
      const hi = Math.max(rangeFrom, rangeTo);
      onApplyRange(o, lo, hi);
    } else {
      onSelect(o);
    }
  };

  const isCurrent = (id: number, subId: number | null) =>
    row.state === 'linked' && row.outcome_id === id && (row.sub_outcome_id ?? null) === subId;

  return (
    <div className={a.modalBackdrop} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={a.modal} style={{ width: 'min(640px, calc(100vw - 24px))' }} role="dialog" aria-modal="true" aria-label="Kazanım seç">
        <div className={a.modalHead}>
          <div className={a.modalHeadTitle}>
            <strong>Soru {row.question_number} · Kazanım Seç</strong>
            <small>
              {info?.section.name}
              {info?.subject && norm(info.subject.display_name || info.subject.name) !== norm(info.section.name)
                ? ` · ${info.subject.display_name || info.subject.name}`
                : ''}
            </small>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <button type="button" className={w.btnGhostIcon} disabled={!canPrev} onClick={onPrev} aria-label="Önceki soru" title="Önceki soru">
              <ArrowLeft size={14} />
            </button>
            <button type="button" className={w.btnGhostIcon} disabled={!canNext} onClick={onNext} aria-label="Sonraki soru" title="Sonraki soru">
              <ArrowRight size={14} />
            </button>
            <button type="button" className={w.btnGhostIcon} onClick={onClose} aria-label="Kapat">
              <X size={15} />
            </button>
          </div>
        </div>

        <div className={a.modalBody}>
          {row.imported_outcome_text && row.state !== 'linked' && (
            <div className={a.notice} style={{ padding: '8px 12px' }}>
              <span>Girilen: <strong>{row.imported_outcome_text}</strong></span>
            </div>
          )}

          <div className={a.pickerFlowBar}>
            <label className={a.checkRow} style={{ fontSize: 12 }}>
              <input
                type="checkbox"
                checked={autoAdvance}
                onChange={e => onToggleAutoAdvance(e.target.checked)}
              />
              <span>Seçince sonraki boş soruya geç</span>
            </label>
            <label className={a.checkRow} style={{ fontSize: 12 }}>
              <input
                type="checkbox"
                checked={rangeEnabled}
                onChange={e => setRangeEnabled(e.target.checked)}
              />
              <span>Aralığa uygula</span>
            </label>
            {rangeEnabled && info && (
              <div className={a.rangeInputs}>
                <input
                  type="number"
                  className={a.rangeInput}
                  min={info.section.question_start}
                  max={info.section.question_end}
                  value={rangeFrom}
                  onChange={e => setRangeFrom(Number(e.target.value) || row.question_number)}
                  aria-label="Başlangıç sorusu"
                />
                <span>–</span>
                <input
                  type="number"
                  className={a.rangeInput}
                  min={info.section.question_start}
                  max={info.section.question_end}
                  value={rangeTo}
                  onChange={e => setRangeTo(Number(e.target.value) || row.question_number)}
                  aria-label="Bitiş sorusu"
                />
              </div>
            )}
          </div>

          <div className={a.searchWrap}>
            <Search size={14} className={a.searchIcon} />
            <input
              className={w.input}
              style={{ paddingLeft: 32 }}
              placeholder="Konu, kazanım kodu veya metni ara… (Enter: ilk sonucu seç)"
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && search.trim() && firstVisibleOutcome) {
                  e.preventDefault();
                  choose(firstVisibleOutcome);
                }
              }}
              autoFocus
            />
          </div>

          {recentOutcomes.length > 0 && !search.trim() && (
            <div className={a.recentWrap}>
              <span className={a.recentLabel}>Son kullanılanlar</span>
              <div className={a.recentChips}>
                {recentOutcomes.map(ro => (
                  <button
                    key={`${ro.id}-${ro.sub_outcome_id ?? ''}`}
                    type="button"
                    className={a.recentChip}
                    onClick={() => choose(ro)}
                    title={ro.text}
                  >
                    {ro.code && <b>{ro.code}</b>}
                    <span>{ro.text}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!info?.subject ? (
            <p className={w.hint}>Bu bölüme müfredat dersi bağlı değil.</p>
          ) : topics.length === 0 ? (
            <p className={w.hint}>Eşleşen kazanım bulunamadı.</p>
          ) : (
            topics.map(topic => (
              <div key={topic.id} className={a.topicGroup}>
                <div className={a.topicTitle}>{topicDisplayName(topic.name)}</div>
                {topic.outcomes.map(o => (
                  <div key={o.id} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <button
                      type="button"
                      className={`${a.pickItem} ${isCurrent(o.id, null) ? a.pickItemOn : ''}`}
                      onClick={() => choose({ ...o, sub_outcome_id: null })}
                    >
                      {o.code && <span className={a.pickCode}>{o.code}</span>}
                      <span>{o.text}</span>
                    </button>
                    {(o.sub_outcomes ?? []).map(sub => (
                      <button
                        key={sub.id}
                        type="button"
                        className={`${a.pickItem} ${a.pickItemSub} ${isCurrent(o.id, sub.id) ? a.pickItemOn : ''}`}
                        onClick={() => choose({ id: o.id, code: sub.code, text: sub.text, sub_outcome_id: sub.id })}
                      >
                        {sub.code && <span className={a.pickCode}>{sub.code}</span>}
                        <span>{sub.text}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            ))
          )}
        </div>

        {onClear && (
          <div className={a.modalFoot} style={{ justifyContent: 'flex-start' }}>
            <button type="button" className={`${w.btnDanger} ${w.btnSm}`} onClick={onClear}>
              <Trash2 size={12} />
              {row.state === 'missed' ? 'Girilen kodu sil' : 'Kazanımı kaldır'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
