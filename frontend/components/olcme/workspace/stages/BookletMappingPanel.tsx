'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { AnswerChoice, ExamSection } from '../../types';
import { flattenExamSections } from '../../booklet-choice-audit';
import w from '../theme.module.css';
import a from './answerStudio.module.css';

export interface MappingRow {
  question_number: number;
  correct_answer: AnswerChoice;
  is_cancelled: boolean;
  section_id: number;
  section_name: string;
  b_question_number: number | null;
}

export interface ParentTestGroup {
  id: number;
  name: string;
  start: number;
  end: number;
  size: number;
  rows: { row: MappingRow; idx: number }[];
  mappedCount: number;
  duplicates: Set<number>;
  outOfRange: Set<number>;
  derivedByBRel: Map<number, { aQ: number; ans: AnswerChoice; conflict: boolean }>;
}

/**
 * Ana test gruplarını çıkarır (b_question_number ana test içi 1..N sıradır).
 * Örn: TDE-Sosyal Bilimler-1 (1–40), Sosyal Bilimler-2 (41–80), Matematik (87–126), Fen (127–166).
 */
export function buildParentTestGroups(
  sections: ExamSection[] | undefined | null,
  rows: MappingRow[],
): ParentTestGroup[] {
  const all = flattenExamSections(sections);
  const byId = new Map(all.map(s => [s.id, s]));

  const groupMap = new Map<number, { id: number; name: string; start: number; end: number; rows: { row: MappingRow; idx: number }[] }>();

  rows.forEach((row, idx) => {
    const sec = byId.get(row.section_id);
    const parent = sec?.parent_section != null ? byId.get(sec.parent_section) : undefined;
    // Backend booklet_b_global() her zaman varsa parent.question_start tabanını kullanır
    // (ör. Felsefe (Seçmeli) 81–86, Sosyal Bilimler-2 tabanı 41 → b_q 41..46).
    const owner = parent ?? sec;
    const gid = owner?.id ?? row.section_id;
    const gname = owner?.name ?? row.section_name;
    const gstart = owner?.question_start ?? row.question_number;
    const gend = owner?.question_end ?? row.question_number;

    if (!groupMap.has(gid)) {
      groupMap.set(gid, { id: gid, name: gname, start: gstart, end: gend, rows: [] });
    }
    const g = groupMap.get(gid)!;
    g.start = Math.min(g.start, row.question_number);
    g.end = Math.max(g.end, row.question_number);
    g.rows.push({ row, idx });
  });

  return [...groupMap.values()]
    .sort((x, y) => x.start - y.start)
    .map(g => {
      const size = Math.max(1, g.end - g.start + 1);
      const counts = new Map<number, number>();
      const outOfRange = new Set<number>();
      const derivedByBRel = new Map<number, { aQ: number; ans: AnswerChoice; conflict: boolean }>();
      let mappedCount = 0;

      for (const { row } of g.rows) {
        const b = row.b_question_number;
        if (b == null) continue;
        mappedCount += 1;
        counts.set(b, (counts.get(b) ?? 0) + 1);
        if (b < 1 || b > size) {
          outOfRange.add(b);
        } else {
          const prev = derivedByBRel.get(b);
          if (prev) {
            derivedByBRel.set(b, { ...prev, conflict: true });
          } else {
            derivedByBRel.set(b, { aQ: row.question_number, ans: row.correct_answer, conflict: false });
          }
        }
      }

      const duplicates = new Set<number>();
      for (const [val, cnt] of counts.entries()) {
        if (cnt > 1) duplicates.add(val);
      }

      return { ...g, size, mappedCount, duplicates, outOfRange, derivedByBRel };
    });
}

function parseMappingLineToken(token: string): number | null {
  const t = token.trim();
  if (!t || t === '-' || t === '—' || t === '·') return null;
  // "1-3" veya "1:3" gibi numaralı satırlarda sağdaki sayıyı al
  const arrow = /^\d{1,3}\s*(?:[-–—:>→.]|\t)\s*(\d{1,3})$/.exec(t);
  const n = Number(arrow ? arrow[1] : t);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Alt alta (Excel sütunu) yapıştırmada boş satırları korur; böylece
 * ortadaki tek bir boş hücre sonraki soruları yukarı kaydırmaz.
 * Tek satırda virgül/boşlukla verildiyse token token böler.
 */
function parseNumbers(raw: string): (number | null)[] {
  const lines = raw.replace(/\r/g, '').split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return [];

  if (lines.length === 1) {
    return lines[0]
      .split(/[\t, ;]+/)
      .map(parseMappingLineToken)
      .filter((n): n is number => n !== null);
  }
  return lines.map(line => parseMappingLineToken(line.split('\t')[0] ?? ''));
}

export default function BookletMappingPanel({
  sections,
  rows,
  hasExistingBKey,
  saving,
  hideToolbar = false,
  actionSignal,
  onMetaChange,
  onSetBQuestion,
  onBulkSetBQuestions,
  onClearAllMappings,
  onRebuildBFromMapping,
  onShowToast,
}: {
  sections: ExamSection[] | undefined;
  rows: MappingRow[];
  hasExistingBKey: boolean;
  saving: boolean;
  hideToolbar?: boolean;
  actionSignal?: { kind: 'toggleAll' | 'paste' | 'clear'; seq: number } | null;
  onMetaChange?: (meta: { mapped: number; total: number; allExpanded: boolean; hasGroups: boolean }) => void;
  onSetBQuestion: (idx: number, val: number | null) => void;
  onBulkSetBQuestions: (updates: { idx: number; val: number | null }[]) => void;
  onClearAllMappings: () => void;
  onRebuildBFromMapping: () => void;
  onShowToast: (kind: 'ok' | 'warn' | 'err', text: string) => void;
}) {
  const groups = useMemo(() => buildParentTestGroups(sections, rows), [sections, rows]);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [pasteTarget, setPasteTarget] = useState<ParentTestGroup | 'all' | null>(null);
  const [pasteRaw, setPasteRaw] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const totalMapped = rows.filter(r => r.b_question_number != null).length;
  const totalDuplicates = groups.reduce((acc, g) => acc + g.duplicates.size, 0);
  const totalOutOfRange = groups.reduce((acc, g) => acc + g.outOfRange.size, 0);
  const hasErrors = totalDuplicates > 0 || totalOutOfRange > 0;
  const allExpanded = groups.length > 0 && groups.every(g => expanded.has(g.id));

  useEffect(() => {
    onMetaChange?.({
      mapped: totalMapped,
      total: rows.length,
      allExpanded,
      hasGroups: groups.length > 1,
    });
  }, [onMetaChange, totalMapped, rows.length, allExpanded, groups.length]);

  useEffect(() => {
    if (!actionSignal) return;
    if (actionSignal.kind === 'toggleAll') {
      setExpanded(prev => (groups.length > 0 && groups.every(g => prev.has(g.id)) ? new Set() : new Set(groups.map(g => g.id))));
    } else if (actionSignal.kind === 'paste') {
      setPasteTarget('all');
      setPasteRaw('');
    } else if (actionSignal.kind === 'clear') {
      setConfirmClear(true);
    }
  }, [actionSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (pasteTarget === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPasteTarget(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pasteTarget]);

  const toggleGroup = (gid: number) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(gid)) next.delete(gid);
      else next.add(gid);
      return next;
    });
  };

  const toggleAll = () => {
    setExpanded(prev => (groups.length > 0 && groups.every(g => prev.has(g.id)) ? new Set() : new Set(groups.map(g => g.id))));
  };

  const parsedPaste = useMemo(() => parseNumbers(pasteRaw), [pasteRaw]);
  const parsedPasteFilled = useMemo(
    () => parsedPaste.filter((n): n is number => n !== null),
    [parsedPaste],
  );
  const parsedPasteBlanks = parsedPaste.length - parsedPasteFilled.length;

  const globalToRelativeHint = useMemo(() => {
    if (!pasteTarget || pasteTarget === 'all' || pasteTarget.start <= 1 || !parsedPasteFilled.length) {
      return false;
    }
    return parsedPasteFilled.every(n => n >= pasteTarget.start && n <= pasteTarget.end);
  }, [pasteTarget, parsedPasteFilled]);

  const applyPaste = (convertFromGlobal = false) => {
    if (!pasteTarget) return;
    if (!parsedPasteFilled.length) {
      onShowToast('err', 'Geçerli sayı bulunamadı. Her satıra bir B soru numarası yazın.');
      return;
    }
    const targetEntries = pasteTarget === 'all'
      ? rows.map((row, idx) => ({ row, idx }))
      : pasteTarget.rows;

    const updates: { idx: number; val: number | null }[] = [];
    const offset = convertFromGlobal && pasteTarget !== 'all' ? pasteTarget.start - 1 : 0;

    targetEntries.forEach((entry, i) => {
      if (i >= parsedPaste.length) return;
      const rawVal = parsedPaste[i];
      if (rawVal === null) return; // Boş satır mevcut değeri korur, kaydırma yapmaz.
      const val = rawVal - offset;
      updates.push({ idx: entry.idx, val: val > 0 ? val : null });
    });

    onBulkSetBQuestions(updates);
    setPasteTarget(null);
    setPasteRaw('');
    onShowToast(
      'ok',
      `${updates.length} soru dönüşümü ${pasteTarget === 'all' ? 'tüm sınava' : pasteTarget.name} aktarıldı.`,
    );
  };

  const copyIdentity = (group: ParentTestGroup) => {
    onBulkSetBQuestions(
      group.rows.map(({ row, idx }) => ({
        idx,
        val: row.question_number - group.start + 1,
      })),
    );
    onShowToast('ok', `${group.name} için birebir (1→1) eşleme dolduruldu.`);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Özet & Hızlı İşlemler */}
      <div className={a.auditPanel}>
        <div className={a.auditHead}>
          <span className={hasErrors ? a.auditBadText : totalMapped === rows.length && rows.length > 0 ? a.auditOkText : ''}>
            {hasErrors ? (
              <><AlertTriangle size={15} /> Eşlemede hata var: {totalDuplicates > 0 ? `${totalDuplicates} tekrar` : ''}{totalDuplicates > 0 && totalOutOfRange > 0 ? ' · ' : ''}{totalOutOfRange > 0 ? `${totalOutOfRange} aralık dışı` : ''}</>
            ) : totalMapped === rows.length && rows.length > 0 ? (
              <><CheckCircle2 size={15} /> Tüm sorular eşlendi ({totalMapped}/{rows.length})</>
            ) : (
              <span>B soru dönüşümleri: <strong>{totalMapped}/{rows.length}</strong> eşlendi</span>
            )}
          </span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {!hideToolbar && groups.length > 1 && (
              <button
                type="button"
                className={`${w.btn} ${w.btnSm}`}
                onClick={toggleAll}
              >
                {allExpanded ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
                {allExpanded ? 'Tümünü kapat' : 'Tümünü aç'}
              </button>
            )}
            {!hideToolbar && (
              <button
                type="button"
                className={`${w.btn} ${w.btnSm}`}
                onClick={() => { setPasteTarget('all'); setPasteRaw(''); }}
              >
                <ClipboardPaste size={13} />
                Toplu dönüşüm yapıştır
              </button>
            )}
            {confirmClear ? (
              <div className={w.confirmBar}>
                <button
                  type="button"
                  className={w.confirmYes}
                  onClick={() => { setConfirmClear(false); onClearAllMappings(); }}
                >
                  Tüm eşlemeleri sil
                </button>
                <button type="button" className={w.confirmNo} onClick={() => setConfirmClear(false)}>
                  İptal
                </button>
              </div>
            ) : !hideToolbar ? (
              <button
                type="button"
                className={`${w.btnDanger} ${w.btnSm}`}
                disabled={totalMapped === 0}
                onClick={() => setConfirmClear(true)}
              >
                <Trash2 size={13} />
                Eşlemeleri temizle
              </button>
            ) : null}
          </div>
        </div>
        <p className={w.hint} style={{ margin: 0 }}>
          Her <strong>A</strong> sorusunun <strong>B</strong> kitapçığındaki <strong>ana test içi</strong> sırasını girin (örn. Sosyal-2’de <code>41 → 7</code> yazarsanız genel sıra <code>#47</code> olur).
          {hasExistingBKey
            ? ' Kayıtlı B cevap anahtarı zaten var; değişiklikten sonra yalnızca dönüşümü kaydedebilir veya B anahtarını dönüşümden yeniden kurabilirsiniz.'
            : ' Kaydettiğinizde B cevap anahtarı bu dönüşümden otomatik oluşturulur.'}
        </p>

        {hasExistingBKey && totalMapped > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, paddingTop: 4, borderTop: '1px solid var(--ws-border)' }}>
            <span className={w.hint}>
              Mevcut B anahtarını A cevapları + yukarıdaki dönüşüm tablosundan yeniden üretmek ister misiniz?
            </span>
            <button
              type="button"
              className={`${w.btnPrimary} ${w.btnSm}`}
              disabled={saving || hasErrors}
              onClick={onRebuildBFromMapping}
            >
              <RefreshCw size={13} />
              Dönüşümden B anahtarını kur
            </button>
          </div>
        )}
      </div>

      {/* Ana Test Grupları */}
      {groups.map(group => {
        const isOpen = expanded.has(group.id);
        const pct = group.rows.length ? Math.round((group.mappedCount / group.rows.length) * 100) : 0;
        const groupHasErr = group.duplicates.size > 0 || group.outOfRange.size > 0;
        const allDone = group.mappedCount === group.rows.length && group.rows.length > 0 && !groupHasErr;

        return (
          <section key={group.id} className={a.secGroup}>
            <div className={a.secHead}>
              <div className={a.secHeadLeft}>
                <button type="button" className={a.secCollapseBtn} onClick={() => toggleGroup(group.id)}>
                  {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  <span>{group.name}</span>
                </button>
                <span className={a.secRange}>{group.start}–{group.end}</span>
                {groupHasErr && (
                  <span className={`${w.chip} ${w.chipBad}`} style={{ fontSize: 10.5, padding: '1px 7px' }}>
                    {group.duplicates.size > 0 ? `${group.duplicates.size} tekrar` : ''}
                    {group.duplicates.size > 0 && group.outOfRange.size > 0 ? ' · ' : ''}
                    {group.outOfRange.size > 0 ? `1–${group.size} dışı` : ''}
                  </span>
                )}
              </div>

              <div className={a.secHeadRight}>
                <div className={a.secMiniBar} aria-hidden>
                  <div className={`${a.secMiniFill} ${allDone ? a.secMiniFillGood : ''}`} style={{ width: `${pct}%` }} />
                </div>
                <span className={`${a.secMeta} ${allDone ? a.secMetaGood : ''}`}>
                  {group.mappedCount}/{group.rows.length}
                </span>
                <button
                  type="button"
                  className={a.secActionBtn}
                  onClick={() => copyIdentity(group)}
                  title="B sırasını A ile birebir doldur (1→1, 2→2...)"
                >
                  1→1
                </button>
                <button
                  type="button"
                  className={a.secActionBtn}
                  onClick={() => { setPasteTarget(group); setPasteRaw(''); }}
                >
                  <ClipboardPaste size={11} />
                  Yapıştır
                </button>
              </div>
            </div>

            {isOpen && (
              <>
                <div className={a.mapGrid}>
                  {group.rows.map(({ row, idx }) => {
                    const b = row.b_question_number;
                    const isDup = b != null && group.duplicates.has(b);
                    const isOor = b != null && group.outOfRange.has(b);
                    const bad = isDup || isOor;
                    const globalB = b != null && b >= 1 ? group.start + b - 1 : null;
                    const ansChar = row.correct_answer === 'INVALID' ? 'İ' : row.correct_answer === 'EMPTY' ? '–' : row.correct_answer || '·';

                    return (
                      <div
                        key={row.question_number}
                        className={`${a.mapCell} ${bad ? a.mapCellError : b != null ? a.mapCellFilled : ''}`}
                      >
                        <span className={a.qNum} style={{ width: 26, height: 26, flexBasis: 26 }}>
                          {row.question_number}
                        </span>
                        <span className={a.mapAns} title={`A sorusu doğru cevabı: ${row.correct_answer || 'boş'}`}>
                          {ansChar}
                        </span>
                        <ArrowRight size={12} className={a.mapArrow} />
                        <input
                          type="number"
                          min={1}
                          max={group.size}
                          className={a.mapInput}
                          value={b ?? ''}
                          placeholder="B"
                          aria-label={`A ${row.question_number} sorusunun ${group.name} içindeki B numarası`}
                          onChange={e => {
                            const raw = e.target.value.trim();
                            onSetBQuestion(idx, raw === '' ? null : Number(raw));
                          }}
                        />
                        {group.start > 1 && globalB != null && !isOor && (
                          <span className={a.mapGlobal} title={`B kitapçığındaki genel sıra: #${globalB}`}>
                            #{globalB}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Türetilen B Cevap Anahtarı Önizleme Şeridi */}
                {group.mappedCount > 0 && (
                  <div className={a.derivedStrip}>
                    <span className={w.hint} style={{ width: '100%', fontSize: 11, fontWeight: 600, marginBottom: 2 }}>
                      Türetilen B cevap dizisi önizlemesi ({group.name}):
                    </span>
                    {Array.from({ length: group.size }, (_, i) => i + 1).map(bRel => {
                      const entry = group.derivedByBRel.get(bRel);
                      if (!entry) return null;
                      const letter = entry.ans === 'INVALID' ? 'İptal' : entry.ans || '·';
                      return (
                        <span
                          key={bRel}
                          className={`${a.derivedChip} ${entry.conflict ? a.derivedChipConflict : ''}`}
                          title={entry.conflict ? `Çakışma: birden fazla A sorusu B-${bRel} olarak işaretli` : `A #${entry.aQ} → B-${bRel} (${group.start + bRel - 1})`}
                        >
                          {bRel}: <b>{letter}</b>
                        </span>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        );
      })}

      {/* Toplu Dönüşüm Yapıştır Modalı */}
      {pasteTarget !== null && (
        <div
          className={a.modalBackdrop}
          onClick={e => { if (e.target === e.currentTarget) setPasteTarget(null); }}
        >
          <div className={a.modal} role="dialog" aria-modal="true" aria-label="Soru dönüşümü yapıştır">
            <div className={a.modalHead}>
              <div className={a.modalHeadTitle}>
                <strong>
                  {pasteTarget === 'all' ? 'Tüm Sınav için Soru Dönüşümü Yapıştır' : `${pasteTarget.name} · Soru Dönüşümü Yapıştır`}
                </strong>
                <small>
                  {pasteTarget === 'all'
                    ? `${rows.length} soru için A sırasına göre B numaralarını yapıştırın`
                    : `${pasteTarget.start}–${pasteTarget.end} (${pasteTarget.size} soru) · Test içi 1–${pasteTarget.size}`}
                </small>
              </div>
              <button type="button" className={w.btnGhostIcon} onClick={() => setPasteTarget(null)} aria-label="Kapat">
                <X size={15} />
              </button>
            </div>

            <div className={a.modalBody}>
              <p className={w.hint} style={{ margin: 0 }}>
                Excel sütunundan alt alta, virgül/boşlukla yan yana veya <code>1-3</code> biçiminde yapıştırabilirsiniz.
              </p>
              <textarea
                className={a.pasteArea}
                style={{ minHeight: 190 }}
                value={pasteRaw}
                onChange={e => setPasteRaw(e.target.value)}
                placeholder={'3\n1\n5\n2\n4\n...'}
                autoFocus
              />
              {parsedPasteFilled.length > 0 && (
                <span className={a.pasteCountOk}>
                  {parsedPasteFilled.length} numara okundu
                  {parsedPasteBlanks > 0 ? ` · ${parsedPasteBlanks} boş satır atlanacak` : ''}
                  {pasteTarget !== 'all' ? ` / ${pasteTarget.size} soru` : ` / ${rows.length} soru`}
                </span>
              )}
              {globalToRelativeHint && pasteTarget !== 'all' && (
                <div className={a.notice}>
                  <span>
                    Yapıştırılan sayılar genel soru numarasına (<strong>{pasteTarget.start}–{pasteTarget.end}</strong>) benziyor. Test içi sıraya (<strong>1–{pasteTarget.size}</strong>) çevrilsin mi?
                  </span>
                  <button
                    type="button"
                    className={`${w.btnPrimary} ${w.btnSm}`}
                    onClick={() => applyPaste(true)}
                  >
                    1–{pasteTarget.size}’e çevir ve uygula
                  </button>
                </div>
              )}
            </div>

            <div className={a.modalFoot}>
              <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={() => setPasteTarget(null)}>
                Vazgeç
              </button>
              <button
                type="button"
                className={`${w.btnPrimary} ${w.btnSm}`}
                disabled={!parsedPasteFilled.length}
                onClick={() => applyPaste(false)}
              >
                Uygula
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
