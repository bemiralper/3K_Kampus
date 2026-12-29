'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  CheckCircle2,
  Columns3,
  FileDown,
  Info,
  Loader2,
  SlidersHorizontal,
  Target,
  X,
} from 'lucide-react';
import {
  exportRankingsPdf,
  ALAN_LABELS, isSectionForAlan,
  DEFAULT_COLUMN_CONFIG,
  sortOptionsForExam,
  sortStudents,
  type SortField, type PdfColumnConfig,
  type SectionAvgInfo, type SinifAvgInfo,
} from './pdfExport';
import { analysisApi } from './api';
import { useModalScrollLock } from '@/hooks/useModalScrollLock';
import type { RankingItem, StudentAnalysis, RankingSectionInfo } from './types';
import { WsSelect } from './workspace/controls/WsControls';
import p from './pdfExportStudio.module.css';

const BATCH_SIZE = 80;

interface BaseProps {
  examName: string;
  examType: string;
  kurumAd?: string;
  uniqueSiniflar: string[];
  onClose: () => void;
}

interface RankingsProps extends BaseProps {
  mode: 'rankings';
  rankings: RankingItem[];
  sections: RankingSectionInfo[];
  referansYil: number;
  sectionAvgs?: Record<string, SectionAvgInfo>;
  avgScore?: number;
  avgNet?: number;
  puanTurleriAvgs?: Record<string, number>;
  sinifAvgs?: Record<string, SinifAvgInfo>;
  students?: never;
}

interface StudentsProps extends BaseProps {
  mode: 'students';
  examId: number;
  rankingYear?: number;
  students: StudentAnalysis[];
  rankings?: never;
  sections?: never;
  referansYil?: never;
}

type PdfExportModalProps = RankingsProps | StudentsProps;

export default function PdfExportModal(props: PdfExportModalProps) {
  const { mode, examName, examType, uniqueSiniflar, onClose } = props;
  const isAyt = examType === 'YKS_AYT';
  const isAyt11 = examType === 'AYT_11';

  const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);
  useEffect(() => { setPortalRoot(document.body); }, []);
  useModalScrollLock(Boolean(portalRoot));

  const [sortBy, setSortBy] = useState<SortField>(examType === 'YKS_AYT' ? 'kurum_sira' : 'puan');
  const [alanFilter, setAlanFilter] = useState<string | null>(null);
  const [sinifFilter, setSinifFilter] = useState<string | null>(null);
  const [onlyMatched, setOnlyMatched] = useState(false);
  const [columns, setColumns] = useState<PdfColumnConfig>({ ...DEFAULT_COLUMN_CONFIG });

  const [generating, setGenerating] = useState(false);
  const [busyBatch, setBusyBatch] = useState<number | null>(null);
  const [doneBatches, setDoneBatches] = useState<Set<number>>(new Set());
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !generating && busyBatch === null) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [generating, busyBatch, onClose]);

  const rawSections = mode === 'rankings' ? props.sections : undefined;
  const sections = useMemo(() => rawSections ?? [], [rawSections]);
  const mainSections = sections.filter(sec => !sec.is_sub_section);
  const subSectionsMap: Record<number, RankingSectionInfo[]> = {};
  sections.filter(sec => sec.is_sub_section && sec.parent_id).forEach(sec => {
    if (!subSectionsMap[sec.parent_id!]) subSectionsMap[sec.parent_id!] = [];
    subSectionsMap[sec.parent_id!].push(sec);
  });

  useEffect(() => {
    if (!isAyt || !alanFilter || mode !== 'rankings') return;
    const visibleIds = sections.filter(sec => isSectionForAlan(sec.name, alanFilter)).map(sec => sec.id);
    setColumns(prev => ({ ...prev, visibleSections: visibleIds }));
  }, [alanFilter, isAyt, mode, sections]);

  const toggleSection = useCallback((id: number, checked: boolean) => {
    setColumns(prev => {
      const current = prev.visibleSections ?? sections.map(sec => sec.id);
      const next = checked ? [...current, id] : current.filter(x => x !== id);
      return { ...prev, visibleSections: next.length === sections.length ? undefined : next };
    });
  }, [sections]);

  const isSectionVisible = (id: number) => !columns.visibleSections || columns.visibleSections.includes(id);

  const togglePuanTuru = useCallback((pt: 'SAY' | 'EA' | 'SOZ', checked: boolean) => {
    setColumns(prev => ({
      ...prev,
      visiblePuanTurleri: checked ? [...prev.visiblePuanTurleri, pt] : prev.visiblePuanTurleri.filter(x => x !== pt),
    }));
  }, []);

  const filteredStudents = useMemo(() => {
    if (mode !== 'students') return [];
    let list = [...props.students];
    if (onlyMatched) list = list.filter(st => Boolean(st.student_id));
    if (alanFilter) list = list.filter(st => st.alan === alanFilter);
    if (sinifFilter) list = list.filter(st => st.sinif === sinifFilter);
    let effectiveSort = sortBy;
    if (alanFilter && sortBy === 'kurum_sira') {
      const map: Record<string, SortField> = { SAYISAL: 'say', ESIT_AGIRLIK: 'ea', SOZEL: 'soz' };
      effectiveSort = map[alanFilter] || sortBy;
    }
    return sortStudents(list, effectiveSort);
  }, [mode, props, onlyMatched, alanFilter, sinifFilter, sortBy]);

  const studentBatches = useMemo(() => {
    if (mode !== 'students' || !filteredStudents.length) return [];
    const out: StudentAnalysis[][] = [];
    for (let i = 0; i < filteredStudents.length; i += BATCH_SIZE) {
      out.push(filteredStudents.slice(i, i + BATCH_SIZE));
    }
    return out;
  }, [mode, filteredStudents]);

  const filteredRankingCount = useMemo(() => {
    if (mode !== 'rankings') return 0;
    return props.rankings.filter(r => {
      if (alanFilter && r.alan !== alanFilter) return false;
      if (sinifFilter && r.sinif !== sinifFilter) return false;
      return true;
    }).length;
  }, [mode, props, alanFilter, sinifFilter]);

  useEffect(() => { setDoneBatches(new Set()); }, [alanFilter, sinifFilter, onlyMatched, sortBy]);

  const downloadBatch = async (batchIndex: number) => {
    if (mode !== 'students') return;
    const chunk = studentBatches[batchIndex];
    if (!chunk?.length) return;
    setBusyBatch(batchIndex);
    setExportError('');
    try {
      await analysisApi.downloadKarnelerPdf(props.examId, chunk.map(st => st.answer_id), props.rankingYear);
      setDoneBatches(prev => new Set([...prev, batchIndex]));
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'PDF indirilirken hata oluştu.');
    } finally {
      setBusyBatch(null);
    }
  };

  const handleExport = async () => {
    if (mode === 'students') {
      if (!filteredStudents.length) {
        setExportError('Seçilen filtrelere uyan öğrenci yok.');
        return;
      }
      if (studentBatches.length > 1) return;
      await downloadBatch(0);
      return;
    }
    setGenerating(true);
    setExportError('');
    try {
      await exportRankingsPdf({
        examName,
        examType,
        kurumAd: props.kurumAd,
        rankings: props.rankings,
        sections: props.sections,
        sortBy,
        alanFilter,
        sinifFilter,
        columns,
        referansYil: props.referansYil,
        sectionAvgs: props.sectionAvgs,
        avgScore: props.avgScore,
        avgNet: props.avgNet,
        puanTurleriAvgs: props.puanTurleriAvgs,
        sinifAvgs: props.sinifAvgs,
      });
      onClose();
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'PDF oluşturulurken bir hata oluştu.');
    } finally {
      setGenerating(false);
    }
  };

  const applyAlanPreset = (alan: string) => {
    setAlanFilter(alan);
    const map: Record<string, SortField> = { SAYISAL: 'say', ESIT_AGIRLIK: 'ea', SOZEL: 'soz' };
    if (map[alan]) setSortBy(map[alan]);
    if (mode === 'rankings') {
      setColumns(prev => ({
        ...prev,
        visibleSections: sections.filter(sec => isSectionForAlan(sec.name, alan)).map(sec => sec.id),
      }));
    }
  };

  if (!portalRoot) return null;

  const isBusy = generating || busyBatch !== null;
  const visibleSecCount = columns.visibleSections ? columns.visibleSections.length : sections.length;

  return createPortal(
    <div className={p.overlay} onClick={e => { if (e.target === e.currentTarget && !isBusy) onClose(); }}>
      <div className={p.modal} role="dialog" aria-modal="true" aria-labelledby="pdf-modal-title" onClick={e => e.stopPropagation()}>
        <header className={p.head}>
          <div className={p.headLeft}>
            <span className={p.iconTile}><FileDown size={18} /></span>
            <div style={{ minWidth: 0 }}>
              <h3 id="pdf-modal-title" className={p.title}>PDF Dışa Aktarma</h3>
              <p className={p.subtitle}>{mode === 'rankings' ? 'Sıralama Tablosu' : 'Öğrenci Karneleri'} · {examName}</p>
            </div>
          </div>
          <button type="button" className={p.closeBtn} onClick={onClose} disabled={isBusy} aria-label="Kapat">
            <X size={16} />
          </button>
        </header>

        <div className={p.body}>
          {exportError && <div className={p.errorBox} role="alert">{exportError}</div>}

          <div className={p.summaryStrip}>
            <div className={p.sumCard}>
              <span className={p.sumLabel}>{mode === 'students' ? 'Seçili Öğrenci' : 'Satır Sayısı'}</span>
              <span className={`${p.sumVal} ${p.sumBrand}`}>{mode === 'students' ? filteredStudents.length : filteredRankingCount}</span>
            </div>
            <div className={p.sumCard}>
              <span className={p.sumLabel}>{mode === 'students' ? 'Tahmini Sayfa' : 'Görünür Ders'}</span>
              <span className={p.sumVal}>
                {mode === 'students' ? `~${filteredStudents.length * 2}–${filteredStudents.length * 3}` : visibleSecCount}
              </span>
            </div>
            <div className={p.sumCard}>
              <span className={p.sumLabel}>{mode === 'students' ? 'Paket Sayısı' : 'Tahmini Sayfa'}</span>
              <span className={p.sumVal}>
                {mode === 'students' ? (studentBatches.length || 0) : `~${Math.max(1, Math.ceil(filteredRankingCount / 28))}`}
              </span>
            </div>
          </div>

          <div>
            <div className={p.sectionHead}><SlidersHorizontal size={14} /> Sıralama ve Filtreler</div>
            <div className={p.filterGrid} style={{ marginTop: 10 }}>
              <div className={p.field}>
                <span className={p.fieldLabel}>Sıralama Kriteri</span>
                <WsSelect
                  ariaLabel="Sıralama Kriteri"
                  value={sortBy}
                  options={sortOptionsForExam(examType).map(o => ({ value: o.value, label: o.label }))}
                  onChange={v => setSortBy(v as SortField)}
                />
              </div>
              <div className={p.field}>
                <span className={p.fieldLabel}>Alan Filtresi</span>
                <WsSelect
                  ariaLabel="Alan Filtresi"
                  value={alanFilter || ''}
                  options={[
                    { value: '', label: 'Tümü' },
                    ...Object.entries(ALAN_LABELS).map(([kod, label]) => ({ value: kod, label })),
                  ]}
                  onChange={val => {
                    if (val) applyAlanPreset(val);
                    else {
                      setAlanFilter(null);
                      setSortBy(examType === 'YKS_AYT' ? 'kurum_sira' : 'puan');
                    }
                  }}
                />
              </div>
              <div className={p.field}>
                <span className={p.fieldLabel}>Sınıf Filtresi</span>
                <WsSelect
                  ariaLabel="Sınıf Filtresi"
                  value={sinifFilter || ''}
                  options={[
                    { value: '', label: 'Tümü' },
                    ...uniqueSiniflar.map(sn => ({ value: sn, label: sn })),
                  ]}
                  onChange={val => setSinifFilter(val || null)}
                />
              </div>
            </div>
            {mode === 'students' && (
              <div style={{ marginTop: 10 }}>
                <CheckItem label="Yalnızca eşleşmiş öğrencileri dahil et" checked={onlyMatched} onChange={setOnlyMatched} />
              </div>
            )}
          </div>

          {mode === 'rankings' && sections.length > 0 && (
            <div>
              <div className={p.sectionHead}><BookOpen size={14} /> Görünür Alanlar ve Dersler</div>
              <div className={p.presetRow} style={{ margin: '10px 0' }}>
                <button type="button" className={p.miniBtn} onClick={() => setColumns(prev => ({ ...prev, visibleSections: undefined }))}>Tümünü Seç</button>
                <button type="button" className={p.miniBtn} onClick={() => setColumns(prev => ({ ...prev, visibleSections: [] }))}>Tümünü Kaldır</button>
                {isAyt && Object.entries(ALAN_LABELS).map(([kod, label]) => (
                  <button key={kod} type="button" className={alanFilter === kod ? p.miniBtnOn : p.miniBtn} onClick={() => applyAlanPreset(kod)}>
                    {label}
                  </button>
                ))}
              </div>
              <div className={p.secGrid}>
                {mainSections.map(main => {
                  const subs = subSectionsMap[main.id] || [];
                  return (
                    <div key={main.id} className={p.secCard}>
                      <CheckItem
                        label={`${main.name} (${main.question_count})`}
                        checked={isSectionVisible(main.id)}
                        onChange={c => {
                          toggleSection(main.id, c);
                          subs.forEach(sub => toggleSection(sub.id, c));
                        }}
                        bold
                      />
                      {subs.map(sub => (
                        <div key={sub.id} className={p.subIndent}>
                          <CheckItem label={`${sub.name} (${sub.question_count})`} checked={isSectionVisible(sub.id)} onChange={c => toggleSection(sub.id, c)} />
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {mode === 'rankings' && (
            <div>
              <div className={p.sectionHead}><Columns3 size={14} /> Sütun Seçenekleri</div>
              <div className={p.optGrid} style={{ marginTop: 10 }}>
                <CheckItem label="Öğrenci No (Ö.No)" checked={columns.showStudentId} onChange={c => setColumns(prev => ({ ...prev, showStudentId: c }))} />
                {columns.showStudentId && (
                  <div className={p.inlineField}>
                    <span className={p.fieldLabel}>Alan:</span>
                    <div style={{ minWidth: 145 }}>
                      <WsSelect
                        ariaLabel="Öğrenci no alanı"
                        value={columns.studentIdField}
                        options={[
                          { value: 'raw_student_id', label: 'Ham Öğrenci No' },
                          { value: 'student_id', label: 'Öğrenci ID' },
                        ]}
                        onChange={v => setColumns(prev => ({ ...prev, studentIdField: v as 'raw_student_id' | 'student_id' }))}
                      />
                    </div>
                  </div>
                )}
                <CheckItem label="Sınıf Sütunu" checked={columns.showSinif} onChange={c => setColumns(prev => ({ ...prev, showSinif: c }))} />
                <CheckItem label="Ders Detayları" checked={columns.showSubSections} onChange={c => setColumns(prev => ({ ...prev, showSubSections: c }))} />
                <CheckItem label="D / Y / B Detayı" checked={columns.showDYB} onChange={c => setColumns(prev => ({ ...prev, showDYB: c }))} />
                <CheckItem label="Tahmini TR Sıralaması" checked={columns.showTahminiSiralama} onChange={c => setColumns(prev => ({ ...prev, showTahminiSiralama: c }))} />
                <CheckItem label="Yüzdelik Dilim (TR)" checked={columns.showYuzdelikDilim} onChange={c => setColumns(prev => ({ ...prev, showYuzdelikDilim: c }))} />
                <CheckItem label="Kurum İçi Yüzdelik" checked={columns.showKurumYuzdelik} onChange={c => setColumns(prev => ({ ...prev, showKurumYuzdelik: c }))} />
                <CheckItem label="Kurs Ortalaması Satırı" checked={columns.showKursOrtalamasi} onChange={c => setColumns(prev => ({ ...prev, showKursOrtalamasi: c }))} />
                <CheckItem label="İstatistik Grafikleri (Son Sayfa)" checked={columns.showCharts} onChange={c => setColumns(prev => ({ ...prev, showCharts: c }))} />
              </div>
            </div>
          )}

          {mode === 'rankings' && (isAyt || isAyt11) && (
            <div>
              <div className={p.sectionHead}><Target size={14} /> Puan Türleri</div>
              <div className={p.ptRow} style={{ marginTop: 10 }}>
                <CheckItem label="Puan Türleri Göster" checked={columns.showPuanTurleri} onChange={c => setColumns(prev => ({ ...prev, showPuanTurleri: c }))} />
                {columns.showPuanTurleri && (isAyt11 ? (['SAY', 'EA'] as const) : (['SAY', 'EA', 'SOZ'] as const)).map(pt => (
                  <CheckItem key={pt} label={pt} checked={columns.visiblePuanTurleri.includes(pt)} onChange={c => togglePuanTuru(pt, c)} />
                ))}
              </div>
            </div>
          )}

          {mode === 'students' && studentBatches.length > 1 && (
            <div className={p.batchCard}>
              <span className={p.batchTitle}>
                {filteredStudents.length} öğrenci {BATCH_SIZE}’erli {studentBatches.length} pakete ayrıldı. Sırayla indirebilirsiniz:
              </span>
              <div className={p.batchGrid}>
                {studentBatches.map((chunk, idx) => {
                  const start = idx * BATCH_SIZE + 1;
                  const end = start + chunk.length - 1;
                  const done = doneBatches.has(idx);
                  const loading = busyBatch === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={done ? p.batchDone : p.batchBtn}
                      disabled={isBusy}
                      onClick={() => downloadBatch(idx)}
                    >
                      <span>Parça {idx + 1}: {start}–{end}</span>
                      {loading ? <Loader2 size={14} className={p.spin} /> : done ? <CheckCircle2 size={14} /> : <FileDown size={14} />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {isBusy && (
            <div className={p.progBar} role="progressbar" aria-label="PDF hazırlanıyor">
              <div className={p.progFill} />
            </div>
          )}

          <div className={p.infoBox}>
            <Info size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              {mode === 'students'
                ? 'Her öğrencinin orijinal sınav sonuç belgesi (karne) seçili sıralamaya göre tek PDF dosyasında birleştirilir.'
                : `${visibleSecCount} alan/ders · ${columns.showDYB ? 'D/Y/B + Net' : 'Yalnız Net'} · ${alanFilter ? ALAN_LABELS[alanFilter] : 'Tüm alanlar'} · Yazdırılabilir A4 tablo.`}
            </span>
          </div>
        </div>

        <footer className={p.foot}>
          <button type="button" className={p.btnGhost} onClick={onClose} disabled={isBusy}>
            {doneBatches.size > 0 ? 'Kapat' : 'İptal'}
          </button>
          {(mode === 'rankings' || studentBatches.length <= 1) && (
            <button type="button" className={p.btnPrimary} onClick={handleExport} disabled={isBusy || (mode === 'students' && filteredStudents.length === 0)}>
              {isBusy ? <Loader2 size={14} className={p.spin} /> : <FileDown size={14} />}
              {isBusy ? 'Hazırlanıyor…' : mode === 'students' ? 'Karneleri İndir' : 'PDF Oluştur ve İndir'}
            </button>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

function CheckItem({ label, checked, onChange, bold }: { label: string; checked: boolean; onChange: (c: boolean) => void; bold?: boolean }) {
  return (
    <label className={`${p.checkLabel} ${!checked ? p.checkOff : ''} ${bold ? p.checkBold : ''}`}>
      <input type="checkbox" className={p.checkbox} checked={checked} onChange={e => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
