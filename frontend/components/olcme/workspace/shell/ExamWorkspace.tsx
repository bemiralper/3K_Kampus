'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { examApi } from '../../api';
import { useOlcmePath } from '../../useOlcmePath';
import { useKurum } from '@/lib/contexts/KurumContext';
import type { ExamDetail, ExamStatusValue } from '../../types';
import ExamPublishBanner from '../../ExamPublishBanner';
import UnsavedChangesModal from '@/components/UnsavedChangesModal';
import UploadStudioStage from '../stages/upload/UploadStudioStage';
import AnalysisTab from '../../../../app/admin/olcme-degerlendirme/[examId]/AnalysisTab';
import { useExamReadiness, type StageKey } from '../hooks/useExamReadiness';
import ExamTopBar from './ExamTopBar';
import ExamMomentumBar from './ExamMomentumBar';
import SetupStage from '../stages/SetupStage';
import ParticipationStage from '../stages/ParticipationStage';
import AnswerStudioStage, { type StudioSub } from '../stages/AnswerStudioStage';
import w from '../theme.module.css';

const STAGE_KEYS: readonly StageKey[] = ['kurulum', 'katilim', 'anahtar', 'sonuc', 'analiz'];

/** Eski ?tab=... URL'lerini yeni 5 aşamalı ?stage=... düzenine sorunsuz eşler. */
function resolveRouteState(searchParams: URLSearchParams): { stage: StageKey; keySub: StudioSub } {
  const s = searchParams.get('stage');
  const rawSub = searchParams.get('sub');
  const sub: StudioSub = rawSub === 'kazanim' ? 'kazanim' : rawSub === 'pdf' ? 'pdf' : 'anahtar';
  if (s && STAGE_KEYS.includes(s as StageKey)) {
    return { stage: s as StageKey, keySub: sub };
  }
  const legacyTab = searchParams.get('tab');
  switch (legacyTab) {
    case 'katilimcilar':
      return { stage: 'katilim', keySub: 'anahtar' };
    case 'cevap-anahtari':
      return { stage: 'anahtar', keySub: 'anahtar' };
    case 'kazanimlar':
      return { stage: 'anahtar', keySub: 'kazanim' };
    case 'yukle':
      return { stage: 'sonuc', keySub: 'anahtar' };
    case 'analiz':
      return { stage: 'analiz', keySub: 'anahtar' };
    default:
      return { stage: 'kurulum', keySub: 'anahtar' };
  }
}

const errText = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

export default function ExamWorkspace({ examId }: { examId: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { href } = useOlcmePath();
  const { activeKurum, activeSube, activeEgitimYili } = useKurum();
  const tenantKey = `${activeKurum?.id ?? ''}:${activeSube?.id ?? ''}:${activeEgitimYili?.id ?? ''}`;

  const initial = resolveRouteState(new URLSearchParams(searchParams.toString()));
  const [stage, setStage] = useState<StageKey>(initial.stage);
  const [keySub, setKeySub] = useState<StudioSub>(initial.keySub);

  const [exam, setExam] = useState<ExamDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);

  useEffect(() => {
    const next = resolveRouteState(new URLSearchParams(searchParams.toString()));
    setStage(next.stage);
    setKeySub(next.keySub);
  }, [searchParams]);

  const navigate = useCallback(
    (nextStage: StageKey, nextSub?: StudioSub) => {
      setStage(nextStage);
      if (nextSub) setKeySub(nextSub);
      const sp = new URLSearchParams(searchParams.toString());
      sp.delete('tab');
      if (nextStage === 'kurulum') sp.delete('stage');
      else sp.set('stage', nextStage);
      const targetSub = nextSub ?? keySub;
      if (nextStage === 'anahtar' && targetSub !== 'anahtar') sp.set('sub', targetSub);
      else sp.delete('sub');
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [keySub, pathname, router, searchParams],
  );

  const fetchExam = useCallback(async () => {
    void tenantKey;
    setLoading(prev => (prev ? true : false));
    try {
      setExam(await examApi.detail(examId));
      setError('');
    } catch {
      setError('Sınav verisi yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [examId, tenantKey]);

  const refreshExam = useCallback(async () => {
    try {
      setExam(await examApi.detail(examId));
    } catch {
      setActionError('Sınav verisi yenilenemedi.');
    }
  }, [examId]);

  useEffect(() => {
    fetchExam();
  }, [fetchExam]);

  const handleStatusChange = async (next: ExamStatusValue) => {
    if (!exam) return;
    setStatusBusy(true);
    setActionError('');
    try {
      setExam(await examApi.updateStatus(exam.id, next));
    } catch (err) {
      setActionError(errText(err, 'Sınav durumu güncellenemedi.'));
    } finally {
      setStatusBusy(false);
    }
  };

  const handleToggleLock = async () => {
    if (!exam) return;
    setBusy(true);
    setActionError('');
    try {
      if (exam.is_locked) await examApi.unlock(examId);
      else await examApi.lock(examId);
      await refreshExam();
    } catch (err) {
      setActionError(errText(err, 'Kilit durumu değiştirilemedi.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    setBusy(true);
    setActionError('');
    try {
      const copy = await examApi.copy(examId);
      router.push(href(String(copy.id)));
    } catch (err) {
      setActionError(errText(err, 'Sınav kopyalanamadı.'));
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    setActionError('');
    try {
      await examApi.delete(examId);
      router.push(href());
    } catch (err) {
      setActionError(errText(err, 'Sınav kaldırılamadı.'));
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className={`section ${w.ws}`}>
        <div className={w.stateCard}>
          <Loader2 size={24} className="animate-spin" style={{ color: 'var(--ws-primary)' }} />
          <span>Sınav çalışma alanı yükleniyor…</span>
        </div>
      </div>
    );
  }

  if (error || !exam) {
    return (
      <div className={`section ${w.ws}`}>
        <div className={w.stateCard} role="alert">
          <AlertTriangle size={24} style={{ color: 'var(--ws-bad)' }} />
          <strong style={{ color: 'var(--ws-text)' }}>{error || 'Sınav bulunamadı.'}</strong>
          <button type="button" className={w.btnPrimary} onClick={() => router.push(href())}>
            Sınav Listesine Dön
          </button>
        </div>
      </div>
    );
  }

  return (
    <ExamWorkspaceReady
      exam={exam}
      stage={stage}
      keySub={keySub}
      busy={busy}
      statusBusy={statusBusy}
      actionError={actionError}
      onClearError={() => setActionError('')}
      onBack={() => router.push(href())}
      onNavigate={navigate}
      onRefresh={refreshExam}
      onExamUpdate={setExam}
      onStatusChange={handleStatusChange}
      onToggleLock={handleToggleLock}
      onCopy={handleCopy}
      onDelete={handleDelete}
    />
  );
}

function ExamWorkspaceReady({
  exam,
  stage,
  keySub,
  busy,
  statusBusy,
  actionError,
  onClearError,
  onBack,
  onNavigate,
  onRefresh,
  onExamUpdate,
  onStatusChange,
  onToggleLock,
  onCopy,
  onDelete,
}: {
  exam: ExamDetail;
  stage: StageKey;
  keySub: StudioSub;
  busy: boolean;
  statusBusy: boolean;
  actionError: string;
  onClearError: () => void;
  onBack: () => void;
  onNavigate: (stage: StageKey, sub?: StudioSub) => void;
  onRefresh: () => void;
  onExamUpdate: (e: ExamDetail) => void;
  onStatusChange: (status: ExamStatusValue) => void;
  onToggleLock: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const readiness = useExamReadiness(exam);
  const [studioDirty, setStudioDirty] = useState(false);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);

  const guardDirty = useCallback(
    (action: () => void, bypass = false) => {
      if (!bypass && stage === 'anahtar' && studioDirty) {
        setPendingAction(() => action);
        return;
      }
      action();
    },
    [stage, studioDirty],
  );

  return (
    <div className={`section ${w.ws}`}>
      <ExamTopBar
        exam={exam}
        busy={busy}
        statusBusy={statusBusy}
        onBack={() => guardDirty(onBack)}
        onSelectStage={target => guardDirty(() => onNavigate(target), target === stage)}
        onStatusChange={onStatusChange}
        onToggleLock={onToggleLock}
        onCopy={onCopy}
        onDelete={onDelete}
      />

      <ExamMomentumBar
        readiness={readiness}
        activeStage={stage}
        onSelectStage={next => guardDirty(() => onNavigate(next), next === stage)}
      />

      {actionError && (
        <div className={`${w.toast} mobile-above-nav`} role="alert">
          <AlertTriangle size={16} />
          <span style={{ flex: 1 }}>{actionError}</span>
          <button
            type="button"
            onClick={onClearError}
            aria-label="Kapat"
            style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', display: 'inline-flex' }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {stage === 'kurulum' && (
        <SetupStage
          exam={exam}
          onRefresh={onRefresh}
          onExamUpdate={onExamUpdate}
          onSelectStage={next => onNavigate(next)}
        />
      )}

      {stage === 'katilim' && (
        <ParticipationStage exam={exam} onExamChange={() => { onRefresh(); }} />
      )}

      {stage === 'anahtar' && (
        <AnswerStudioStage
          exam={exam}
          sub={keySub}
          onSubChange={next => onNavigate('anahtar', next)}
          onExamChange={() => { onRefresh(); }}
          onDirtyChange={setStudioDirty}
        />
      )}

      {stage === 'sonuc' && (
        <UploadStudioStage
          exam={exam}
          onExamChange={() => { onRefresh(); }}
          onGoToStage={target => onNavigate(target)}
        />
      )}

      {stage === 'analiz' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <ExamPublishBanner
            examId={exam.id}
            examName={exam.name}
            refreshKey={`${exam.result_publish_date || ''}|${exam.answer_key_publish_date || ''}|${exam.status}`}
            onExamDatesChanged={onRefresh}
          />

          <AnalysisTab exam={exam} onGoToStage={target => onNavigate(target)} />
        </div>
      )}
      <UnsavedChangesModal
        open={Boolean(pendingAction)}
        title="Kaydedilmemiş Değişiklikler"
        message="Cevap anahtarında kaydedilmemiş değişiklikleriniz var. Kaydetmeden ayrılmak istiyor musunuz?"
        confirmLabel="Kaydetmeden Ayrıl"
        cancelLabel="Burada Kal"
        onCancel={() => setPendingAction(null)}
        onConfirm={() => {
          const fn = pendingAction;
          setPendingAction(null);
          setStudioDirty(false);
          fn?.();
        }}
      />
    </div>
  );
}
