'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LayoutDashboard, ListChecks, School, Users } from 'lucide-react';
import { analysisApi, puanAyarlariApi } from '../../../../components/olcme/api';
import type { ExamDetail, StudentAnalysis } from '../../../../components/olcme/types';
import StudentDetailModal from '../../../../components/olcme/analysis/StudentDetailModal';
import { WsSelect } from '../../../../components/olcme/workspace/controls/WsControls';
import AnalysisOverviewStudio from '../../../../components/olcme/workspace/stages/analysis/AnalysisOverviewStudio';
import sStudio from '../../../../components/olcme/workspace/stages/analysis/analysisStudio.module.css';
import w from '../../../../components/olcme/workspace/theme.module.css';
import AnalysisStudents from './AnalysisStudents';
import AnalysisClasses from './AnalysisClasses';
import AnalysisQuestions from './AnalysisQuestions';
import { RANKED_EXAM_TYPES } from './analysis-utils';
import a from './analysis.module.css';

type View = 'ozet' | 'ogrenciler' | 'siniflar' | 'sorular';

const VIEWS: { key: View; label: string; Icon: typeof LayoutDashboard }[] = [
  { key: 'ozet', label: 'Özet', Icon: LayoutDashboard },
  { key: 'ogrenciler', label: 'Öğrenciler', Icon: Users },
  { key: 'siniflar', label: 'Sınıflar', Icon: School },
  { key: 'sorular', label: 'Sorular', Icon: ListChecks },
];

export interface Resource<T> {
  data: T | null;
  loading: boolean;
  error: string;
  reload: () => void;
}

function useResource<T>(enabled: boolean, key: string, fetcher: () => Promise<T>): Resource<T> {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string }>({ data: null, loading: false, error: '' });
  const [nonce, setNonce] = useState(0);
  const loadedKey = useRef<string | null>(null);
  const reqId = useRef(0);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;

  useEffect(() => {
    const k = `${key}#${nonce}`;
    if (!enabled || loadedKey.current === k) return;
    loadedKey.current = k;
    const id = ++reqId.current;
    setState(s => ({ ...s, loading: true, error: '' }));
    fetchRef.current()
      .then(data => {
        if (id === reqId.current) setState({ data, loading: false, error: '' });
      })
      .catch((err: unknown) => {
        if (id !== reqId.current) return;
        loadedKey.current = null;
        setState(s => ({ ...s, loading: false, error: err instanceof Error ? err.message : 'Veri yüklenemedi.' }));
      });
  }, [enabled, key, nonce]);

  const reload = useCallback(() => setNonce(n => n + 1), []);
  return { ...state, reload };
}

export default function AnalysisTab({
  exam,
  onGoToStage,
}: {
  exam: ExamDetail;
  onGoToStage?: (stage: 'kurulum' | 'katilim' | 'anahtar' | 'sonuc') => void;
}) {
  const [view, setView] = useState<View>('ozet');
  const [sessionId, setSessionId] = useState<number | undefined>(undefined);
  const [questionBooklet, setQuestionBooklet] = useState<string>('');
  const [rankingYear, setRankingYear] = useState<number>(exam.puan_yili ?? new Date().getFullYear());
  const [years, setYears] = useState<number[]>([]);
  const [defaultYear, setDefaultYear] = useState<number | null>(exam.puan_yili ?? null);
  const [classFilter, setClassFilter] = useState('');
  const [selected, setSelected] = useState<StudentAnalysis | null>(null);
  const showYear = RANKED_EXAM_TYPES.includes(exam.exam_type);

  useEffect(() => {
    puanAyarlariApi.get().then(d => {
      setYears(d.managed_years);
      if (!exam.puan_yili) {
        setRankingYear(d.default_puan_yili);
        setDefaultYear(d.default_puan_yili);
      }
    }).catch(() => {});
  }, [exam.puan_yili]);

  const scope = `${exam.id}|${sessionId ?? ''}`;
  const yearScope = `${scope}|${rankingYear}`;

  const summary = useResource(true, yearScope, () => analysisApi.summary(exam.id, sessionId, rankingYear));
  const sections = useResource(view === 'ozet', scope, () => analysisApi.sections(exam.id, sessionId).then(r => r.sections));
  const comparison = useResource(view === 'ozet', String(exam.id), () => analysisApi.comparison(exam.id).then(r => r.comparisons));
  const students = useResource(
    view === 'ozet' || view === 'ogrenciler' || view === 'siniflar',
    yearScope,
    () => analysisApi.students(exam.id, sessionId, undefined, rankingYear).then(r => r.students),
  );
  const questions = useResource(
    view === 'sorular',
    `${scope}|${questionBooklet}`,
    () => analysisApi.questions(exam.id, sessionId, undefined, questionBooklet || undefined),
  );

  const sessions = summary.data?.sessions ?? [];
  const yearOptions = years.length ? years : [rankingYear];

  const openClass = (name: string) => {
    setClassFilter(name);
    setView('ogrenciler');
  };

  if (summary.data && summary.data.katilim === 0 && !sessionId) {
    return (
      <div className={a.page}>
        <div className={a.empty}>
          <b>Henüz analiz edilecek sonuç yok.</b>
          <span>4. Sonuç İşleme aşamasından optik okuyucu dosyasını yükleyip okuyun.</span>
          {onGoToStage && (
            <button type="button" className={a.btnPrimary} style={{ marginTop: 8 }} onClick={() => onGoToStage('sonuc')}>
              Sonuç İşlemeye Git →
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={a.page}>
      <div className={a.topBar}>
        <div className={`${w.subTabs} ${sStudio.analysisSubTabs}`} role="tablist" aria-label="Analiz görünümü">
          {VIEWS.map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              className={`${w.subTab} ${view === key ? w.subTabActive : ''}`}
              onClick={() => setView(key)}
            >
              <Icon size={14} />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className={a.scope}>
          {sessions.length > 1 && (
            <div className={a.inline}>
              <span>Yükleme</span>
              <div style={{ minWidth: 190 }}>
                <WsSelect
                  ariaLabel="Yükleme"
                  value={sessionId ? String(sessionId) : ''}
                  options={[
                    { value: '', label: `Tümü (${sessions.length} dosya)` },
                    ...sessions.map(ses => ({
                      value: String(ses.id),
                      label: `${ses.original_filename} · ${ses.total_rows}`,
                    })),
                  ]}
                  onChange={v => setSessionId(v ? Number(v) : undefined)}
                />
              </div>
            </div>
          )}
          {showYear && (
            <div className={a.inline} title="Tahmini Türkiye sırası ve yüzdelik bu yılın ÖSYM verisine göre hesaplanır.">
              <span>Puan yılı</span>
              <div style={{ minWidth: 145 }}>
                <WsSelect
                  ariaLabel="Puan yılı"
                  value={String(rankingYear)}
                  options={yearOptions.map(y => ({
                    value: String(y),
                    label: `${y}${y === defaultYear ? ' (varsayılan)' : ''}`,
                  }))}
                  onChange={v => setRankingYear(Number(v))}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {sessions.length > 1 && !sessionId && (
        <div className={a.alertWarn} role="note">
          <span>
            <b>{sessions.length} farklı yükleme birleştirilmiş durumda.</b> Bu sınavda birden fazla DAT oturumu olduğu için
            ortalamalar tüm dosyaların birleşiminden hesaplanır; tek dosyayı incelemek için yukarıdaki <b>Yükleme</b> filtresini kullanın.
          </span>
        </div>
      )}

      {view === 'ozet' && (
        <AnalysisOverviewStudio
          exam={exam}
          summary={summary}
          sections={sections}
          comparison={comparison}
          students={students}
          onGoToStage={onGoToStage}
          onOpenStudent={setSelected}
          onOpenClass={openClass}
        />
      )}
      {view === 'ogrenciler' && (
        <AnalysisStudents
          exam={exam}
          students={students}
          sessionId={sessionId}
          rankingYear={rankingYear}
          classFilter={classFilter}
          onClassFilter={setClassFilter}
          onSelect={setSelected}
        />
      )}
      {view === 'siniflar' && (
        <AnalysisClasses
          exam={exam}
          students={students}
          successThreshold={summary.data?.basari_esik ?? null}
          onOpenClass={openClass}
        />
      )}
      {view === 'sorular' && (
        <AnalysisQuestions
          exam={exam}
          questions={{
            data: questions.data?.questions ?? null,
            loading: questions.loading,
            error: questions.error,
            reload: questions.reload,
          }}
          availableBooklets={questions.data?.available_booklets ?? []}
          booklet={questionBooklet}
          onBookletChange={setQuestionBooklet}
        />
      )}

      {selected && typeof document !== 'undefined' && (() => {
        const list = students.data ?? [];
        const idx = list.findIndex(st => st.answer_id === selected.answer_id);
        return createPortal(
          <StudentDetailModal
            student={selected}
            examId={exam.id}
            examType={exam.exam_type}
            rankingYear={rankingYear}
            onClose={() => setSelected(null)}
            onPrev={idx > 0 ? () => setSelected(list[idx - 1]) : undefined}
            onNext={idx >= 0 && idx < list.length - 1 ? () => setSelected(list[idx + 1]) : undefined}
            indexLabel={idx >= 0 ? `${idx + 1} / ${list.length}` : undefined}
          />,
          document.body,
        );
      })()}
    </div>
  );
}
