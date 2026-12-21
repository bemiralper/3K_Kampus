'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, Download, Search, X } from 'lucide-react';
import InfoTip from '../../../../components/olcme/analysis/InfoTip';
import { leafExamSections, optionalSectionIds } from '../../../../components/olcme/section-ranges';
import type { ExamDetail, QuestionAnalysis } from '../../../../components/olcme/types';
import { WsSelect } from '../../../../components/olcme/workspace/controls/WsControls';
import QuestionDetailModal from '../../../../components/olcme/workspace/stages/analysis/QuestionDetailModal';
import qm from '../../../../components/olcme/workspace/stages/analysis/questionsStudio.module.css';
import { LoadState, SortTh, type SortDir } from './analysis-ui';
import { fmt, fmtPct, norm } from './analysis-utils';
import type { Resource } from './AnalysisTab';

type Diff = '' | 'Kolay' | 'Orta' | 'Zor' | 'weak' | 'high_empty' | 'cancelled' | 'low_sample';
type SortKey = 'no' | 'correct' | 'disc' | 'empty';

const CHOICES = ['A', 'B', 'C', 'D', 'E'] as const;

const answeredTotal = (q: QuestionAnalysis) => q.answered_count ?? Object.values(q.choices).reduce((s, n) => s + n, 0);
const isLowSample = (q: QuestionAnalysis) => !q.is_cancelled && answeredTotal(q) < 4;
const weakDisc = (q: QuestionAnalysis) => !q.is_cancelled && q.discrimination != null && q.discrimination < 0.15;

function csvSafe(v: string | number | null | undefined) {
  const s = v == null ? '' : String(v);
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export default function AnalysisQuestions({
  exam,
  questions,
  availableBooklets = [],
  booklet = '',
  onBookletChange,
}: {
  exam: ExamDetail;
  questions: Resource<QuestionAnalysis[]>;
  availableBooklets?: string[];
  booklet?: string;
  onBookletChange?: (b: string) => void;
}) {
  const [sectionId, setSectionId] = useState<number | ''>('');
  const [diff, setDiff] = useState<Diff>('');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('no');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [selectedQ, setSelectedQ] = useState<QuestionAnalysis | null>(null);

  const list = useMemo(() => questions.data ?? [], [questions.data]);
  const leaves = useMemo(() => leafExamSections(exam.sections), [exam.sections]);
  const optionalIds = useMemo(() => optionalSectionIds(exam.sections), [exam.sections]);
  const usedSections = useMemo(() => leaves.filter(sec => list.some(q => q.section_id === sec.id)), [leaves, list]);
  const hasOutcomes = list.some(q => q.outcome_code || q.outcome_text);

  const bookletMixed = useMemo(() => {
    const live = list.filter(q => !q.is_cancelled && q.correct_answer);
    if (live.length < 5) return false;
    const off = live.filter(q => {
      const n = answeredTotal(q);
      const expected = (q.correct_pct / 100) * n;
      return Math.abs((q.choices[q.correct_answer] ?? 0) - expected) > Math.max(1.5, n * 0.02);
    }).length;
    return off >= Math.max(3, live.length * 0.1);
  }, [list]);

  const scoped = useMemo(
    () => list.filter(q => sectionId === '' || q.section_id === sectionId),
    [list, sectionId],
  );

  const counts = useMemo(() => ({
    total: scoped.length,
    Kolay: scoped.filter(q => q.difficulty === 'Kolay').length,
    Orta: scoped.filter(q => q.difficulty === 'Orta').length,
    Zor: scoped.filter(q => q.difficulty === 'Zor').length,
    weak: scoped.filter(weakDisc).length,
    highEmpty: scoped.filter(q => q.empty_pct >= 40).length,
    cancelled: scoped.filter(q => q.is_cancelled).length,
    lowSample: scoped.filter(isLowSample).length,
  }), [scoped]);

  const visible = useMemo(() => {
    const s = norm(search);
    const rows = scoped.filter(q => {
      if (diff === 'weak' && !weakDisc(q)) return false;
      if (diff === 'high_empty' && q.empty_pct < 40) return false;
      if (diff === 'cancelled' && !q.is_cancelled) return false;
      if (diff === 'low_sample' && !isLowSample(q)) return false;
      if ((diff === 'Kolay' || diff === 'Orta' || diff === 'Zor') && q.difficulty !== diff) return false;
      if (s && !norm(`${q.question_number} ${q.outcome_code} ${q.outcome_text} ${q.section_name}`).includes(s)) return false;
      return true;
    });
    const value = (q: QuestionAnalysis) =>
      sortKey === 'no' ? q.question_number
        : sortKey === 'correct' ? q.correct_pct
          : sortKey === 'empty' ? q.empty_pct
            : (q.discrimination ?? -99);
    return rows.sort((x, y) => (sortDir === 'asc' ? value(x) - value(y) : value(y) - value(x)));
  }, [scoped, diff, search, sortKey, sortDir]);

  const onSort = (k: SortKey) => {
    if (k === sortKey) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(k);
    setSortDir(k === 'no' || k === 'correct' ? 'asc' : 'desc');
  };

  const pctOf = (n: number) => (counts.total > 0 ? Math.round((n / counts.total) * 100) : 0);
  const filtersActive = !!(sectionId !== '' || diff || search);

  const exportCsv = () => {
    const headers = ['No', 'Ders', 'Kazanım', 'Cevap', 'Doğru %', 'Yanlış %', 'Boş %', 'Zorluk', 'Ayırt Edicilik', 'Çözen', 'En Güçlü Çeldirici', 'A', 'B', 'C', 'D', 'E', 'Boş'];
    const lines = [headers.map(csvSafe).join(';')];
    for (const q of visible) {
      lines.push([
        q.question_number,
        q.section_name,
        `${q.outcome_code} ${q.outcome_text}`.trim(),
        q.is_cancelled ? 'İptal' : q.correct_answer,
        fmt(q.correct_pct, 1),
        fmt(q.wrong_pct, 1),
        fmt(q.empty_pct, 1),
        q.difficulty,
        q.discrimination != null ? fmt(q.discrimination) : '',
        answeredTotal(q),
        q.top_distractor ?? '',
        q.choices.A ?? 0,
        q.choices.B ?? 0,
        q.choices.C ?? 0,
        q.choices.D ?? 0,
        q.choices.E ?? 0,
        q.choices.EMPTY ?? 0,
      ].map(csvSafe).join(';'));
    }
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${exam.name}_Soru_Analizi.csv`.replace(/\s+/g, '_');
    link.click();
    URL.revokeObjectURL(url);
  };

  const sectionLabel = (sec: { id: number; name: string }) => {
    const showOpt = optionalIds.has(sec.id) && !norm(sec.name).includes('secmeli');
    return `${sec.name}${showOpt ? ' (seçmeli)' : ''} (${list.filter(q => q.section_id === sec.id).length})`;
  };

  return (
    <LoadState loading={questions.loading} error={questions.error} onRetry={questions.reload} hasData={!!questions.data}>
      <div className={qm.wrap}>
        {bookletMixed && !booklet && (
          <div className={qm.warnBanner} role="note">
            <span className={qm.warnLeft}>
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              <span><b>A ve B şık dağılımları karışık görünüyor.</b> Güvenilir çeldirici oranları için tek kitapçık seçin.</span>
            </span>
            {availableBooklets.length > 1 && onBookletChange && (
              <span className={qm.warnBtns}>
                {availableBooklets.map(b => (
                  <button key={b} type="button" className={qm.warnBtn} onClick={() => onBookletChange(b)}>
                    {b} kitapçığı
                  </button>
                ))}
              </span>
            )}
          </div>
        )}

        <div className={qm.kpiGrid}>
          {([
            { key: 'Kolay' as Diff, label: 'Kolay', count: counts.Kolay, fill: qm.fillGood },
            { key: 'Orta' as Diff, label: 'Orta', count: counts.Orta, fill: qm.fillWarn },
            { key: 'Zor' as Diff, label: 'Zor', count: counts.Zor, fill: qm.fillBad },
            { key: 'weak' as Diff, label: 'Ayırt etmeyen', count: counts.weak, fill: qm.fillMid },
          ]).map(card => (
            <button
              key={card.key}
              type="button"
              className={`${qm.kpiCard} ${diff === card.key ? qm.kpiActive : ''}`}
              onClick={() => setDiff(d => (d === card.key ? '' : card.key))}
            >
              <div className={qm.kpiTop}>
                <span className={qm.kpiLabel}>{card.label}</span>
                <span className={qm.kpiPct}>%{pctOf(card.count)}</span>
              </div>
              <span className={qm.kpiVal}>{card.count}</span>
              <span className={qm.kpiTrack}>
                <span className={`${qm.kpiFill} ${card.fill}`} style={{ width: `${Math.max(card.count > 0 ? 4 : 0, pctOf(card.count))}%` }} />
              </span>
            </button>
          ))}
        </div>

        <section className={qm.panel}>
          <div className={qm.toolbar}>
            <div className={qm.searchBox}>
              <Search size={14} />
              <input
                type="text"
                role="searchbox"
                placeholder={hasOutcomes ? 'Soru no, ders veya kazanım ara…' : 'Soru no veya ders ara…'}
                value={search}
                onChange={e => setSearch(e.target.value)}
                aria-label="Soru ara"
              />
              {search && (
                <button type="button" className={qm.searchClear} onClick={() => setSearch('')} aria-label="Temizle">
                  <X size={11} />
                </button>
              )}
            </div>

            {usedSections.length > 1 && (
              <div className={qm.selectSlot}>
                <WsSelect
                  ariaLabel="Ders"
                  value={sectionId === '' ? '' : String(sectionId)}
                  options={[
                    { value: '', label: `Tüm dersler (${list.length})` },
                    ...usedSections.map(sec => ({ value: String(sec.id), label: sectionLabel(sec) })),
                  ]}
                  onChange={v => setSectionId(v ? Number(v) : '')}
                />
              </div>
            )}

            {availableBooklets.length > 1 && onBookletChange && (
              <div className={qm.bookletTabs} role="group" aria-label="Kitapçık filtresi">
                <button type="button" className={`${qm.bookletTab} ${booklet === '' ? qm.bookletTabOn : ''}`} onClick={() => onBookletChange('')}>
                  Tümü
                </button>
                {availableBooklets.map(b => (
                  <button
                    key={b}
                    type="button"
                    className={`${qm.bookletTab} ${booklet === b ? qm.bookletTabOn : ''}`}
                    onClick={() => onBookletChange(booklet === b ? '' : b)}
                  >
                    {b}
                  </button>
                ))}
              </div>
            )}

            <button type="button" className={qm.btnGhost} onClick={exportCsv} disabled={!visible.length}>
              <Download size={13} />
              CSV
            </button>
          </div>

          <div className={qm.chips}>
            <button type="button" className={diff === '' ? qm.chipOn : qm.chip} onClick={() => setDiff('')}>
              Tümü {counts.total}
            </button>
            <button type="button" className={diff === 'weak' ? qm.chipOn : qm.chip} onClick={() => setDiff(d => (d === 'weak' ? '' : 'weak'))}>
              Ayırt etmeyen {counts.weak}
            </button>
            {counts.highEmpty > 0 && (
              <button type="button" className={diff === 'high_empty' ? qm.chipOn : qm.chip} onClick={() => setDiff(d => (d === 'high_empty' ? '' : 'high_empty'))}>
                Yüksek boş {counts.highEmpty}
              </button>
            )}
            {counts.lowSample > 0 && (
              <button type="button" className={diff === 'low_sample' ? qm.chipOn : qm.chip} onClick={() => setDiff(d => (d === 'low_sample' ? '' : 'low_sample'))}>
                Çözen &lt; 4 ({counts.lowSample})
              </button>
            )}
            {counts.cancelled > 0 && (
              <button type="button" className={diff === 'cancelled' ? qm.chipOn : qm.chip} onClick={() => setDiff(d => (d === 'cancelled' ? '' : 'cancelled'))}>
                İptal {counts.cancelled}
              </button>
            )}
            {filtersActive && (
              <button type="button" className={qm.linkBtn} onClick={() => { setSectionId(''); setDiff(''); setSearch(''); }}>
                Temizle
              </button>
            )}
          </div>

          {visible.length === 0 ? (
            <div className={qm.empty}>
              <span>{list.length ? 'Filtreye uyan soru yok.' : 'Soru analizi için veri yok.'}</span>
              {filtersActive && (
                <button type="button" className={qm.linkBtn} onClick={() => { setSectionId(''); setDiff(''); setSearch(''); }}>
                  Filtreleri temizle
                </button>
              )}
            </div>
          ) : (
            <div className={qm.tableContainer}>
              <div className={qm.tableWrap}>
                <table className={qm.table}>
                  <thead>
                    <tr>
                      <SortTh k="no" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={qm.num}>No</SortTh>
                      <th>Ders{hasOutcomes ? ' · kazanım' : ''}</th>
                      <th className={qm.num}>Cevap</th>
                      <SortTh k="correct" sortKey={sortKey} sortDir={sortDir} onSort={onSort}>Doğru · Yanlış · Boş</SortTh>
                      <SortTh k="empty" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={qm.num}>Boş</SortTh>
                      <th className={qm.num}>Zorluk <InfoTip tip="zorluk" /></th>
                      <SortTh k="disc" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={qm.num}>Ayırt. <InfoTip tip="ayirtEdicilik" /></SortTh>
                      <th>Şıklar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map(q => {
                      const n = answeredTotal(q);
                      const low = n < 4;
                      const discTone = q.discrimination == null ? qm.dim : q.discrimination >= 0.3 ? qm.good : q.discrimination >= 0.15 ? qm.warn : qm.bad;
                      return (
                        <tr key={q.question_number} onClick={() => setSelectedQ(q)} title="Detaylı çeldirici ve üst/alt %27 grafiği için tıklayın">
                          <td className={qm.num}><strong>{q.question_number}</strong></td>
                          <td>
                            <div className={qm.qTitle}>
                              <span>{q.section_name}</span>
                              {optionalIds.has(q.section_id) && !norm(q.section_name).includes('secmeli') && (
                                <span className={qm.optTag}>Seçmeli</span>
                              )}
                            </div>
                            {(q.outcome_code || q.outcome_text) && (
                              <div className={qm.qMeta} title={q.outcome_text}>
                                {q.outcome_code ? `${q.outcome_code} ` : ''}{q.outcome_text !== q.outcome_code ? q.outcome_text : ''}
                              </div>
                            )}
                          </td>
                          <td className={qm.num}>
                            {q.is_cancelled
                              ? <span className={`${qm.pill} ${qm.pillWarn}`}>İptal</span>
                              : <span className={qm.ansBox}>{q.correct_answer}</span>}
                          </td>
                          <td>
                            <div className={qm.stackWrap}>
                              <span className={qm.stackTrack}>
                                <span className={qm.segGood} style={{ width: `${q.correct_pct}%` }} />
                                <span className={qm.segBad} style={{ width: `${q.wrong_pct}%` }} />
                                <span className={qm.segEmpty} style={{ width: `${q.empty_pct}%` }} />
                              </span>
                              <span className={qm.stackText}>
                                <span className={qm.good}>{fmtPct(q.correct_pct)}</span>
                                <span className={qm.bad}>{fmtPct(q.wrong_pct)}</span>
                                <span className={qm.dim}>{fmtPct(q.empty_pct)}</span>
                              </span>
                            </div>
                          </td>
                          <td className={qm.num}>{fmtPct(q.empty_pct)}</td>
                          <td className={qm.num}>
                            {n === 0 || !q.difficulty
                              ? <span className={`${qm.pill} ${qm.pillMuted}`}>Çözen yok</span>
                              : low
                                ? <span className={`${qm.pill} ${qm.pillMuted}`} title={`Yalnız ${n} öğrenci yanıtladı`}>n={n}</span>
                                : <span className={`${qm.pill} ${q.difficulty === 'Kolay' ? qm.pillOk : q.difficulty === 'Orta' ? qm.pillMid : qm.pillBad}`}>{q.difficulty}</span>}
                          </td>
                          <td className={qm.num}>
                            {q.discrimination == null
                              ? <span className={qm.dim} title={q.is_cancelled ? 'İptal soru' : `Yetersiz örneklem (n=${n})`}>—</span>
                              : <span className={discTone}>{fmt(q.discrimination)}</span>}
                          </td>
                          <td>
                            <div className={qm.choices}>
                              {CHOICES.map(ch => {
                                const cnt = q.choices[ch] ?? 0;
                                const cls = !q.is_cancelled && ch === q.correct_answer
                                  ? qm.chOk
                                  : !q.is_cancelled && ch === q.top_distractor
                                    ? qm.chBad
                                    : qm.ch;
                                return <span key={ch} className={cls} title={`${ch}: ${cnt} öğrenci`}><b>{ch}</b>{cnt}</span>;
                              })}
                              <span className={qm.ch} title={`Boş: ${q.choices.EMPTY ?? 0} öğrenci`}><b>–</b>{q.choices.EMPTY ?? 0}</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className={qm.mobileList}>
                {visible.map(q => {
                  const n = answeredTotal(q);
                  return (
                    <article key={q.question_number} className={qm.mCard} onClick={() => setSelectedQ(q)}>
                      <div className={qm.mTop}>
                        <div className={qm.mTitle}>
                          <span>#{q.question_number}</span>
                          <span>{q.section_name}</span>
                        </div>
                        {q.is_cancelled
                          ? <span className={`${qm.pill} ${qm.pillWarn}`}>İptal</span>
                          : <span className={qm.ansBox}>{q.correct_answer}</span>}
                      </div>
                      <span className={qm.stackTrack}>
                        <span className={qm.segGood} style={{ width: `${q.correct_pct}%` }} />
                        <span className={qm.segBad} style={{ width: `${q.wrong_pct}%` }} />
                        <span className={qm.segEmpty} style={{ width: `${q.empty_pct}%` }} />
                      </span>
                      <div className={qm.mFoot}>
                        <span>D {fmtPct(q.correct_pct)} · Y {fmtPct(q.wrong_pct)} · B {fmtPct(q.empty_pct)}</span>
                        <span>{q.discrimination != null ? `Ayırt. ${fmt(q.discrimination)}` : `n=${n}`}</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          <p className={qm.footHint}>
            Herhangi bir soruya tıklayarak A–E çeldirici grafiğini ve Üst %27 vs Alt %27 analizini açabilirsiniz. Düşük örneklemli (n &lt; 4) ve iptal sorularda ayırt edicilik hesaplanmaz.
          </p>
        </section>
      </div>

      {selectedQ && (
        <QuestionDetailModal
          question={selectedQ}
          bookletLabel={booklet || undefined}
          onClose={() => setSelectedQ(null)}
        />
      )}
    </LoadState>
  );
}
