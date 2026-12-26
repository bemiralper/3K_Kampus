'use client';

import { useMemo } from 'react';
import type { ExamDetail } from '../../types';
import { optionalQuestionCount } from '../../section-ranges';

export type StageKey = 'kurulum' | 'katilim' | 'anahtar' | 'sonuc' | 'analiz';
export type StageState = 'done' | 'active' | 'warn' | 'pending';

export interface StageItem {
  key: StageKey;
  order: number;
  title: string;
  meta: string;
  state: StageState;
}

export interface ExamReadiness {
  percent: number;
  label: string;
  message: string;
  ctaLabel: string;
  ctaStage: StageKey;
  stages: StageItem[];
  participants: number;
  sections: number;
  questions: number;
  optionalQuestions: number;
  outcomeCount: number;
  keyItemCount: number;
  answers: number;
  matched: number;
  unmatched: number;
}

/**
 * Sınav yaşam döngüsünü tek noktadan hesaplar:
 * 1. Kurulum -> 2. Katılım -> 3. Cevap & Kazanım -> 4. Sonuç -> 5. Analiz & Yayın
 */
export function useExamReadiness(exam: ExamDetail): ExamReadiness {
  return useMemo(() => {
    const participants = exam.participant_count ?? 0;
    const sections = exam.section_count ?? 0;
    const questions = exam.total_questions ?? 0;
    const optionalQuestions = optionalQuestionCount(exam.sections);
    const keyItemCount = exam.answer_key_item_count ?? (questions + optionalQuestions);
    const outcomeCount = exam.answer_key_outcome_count ?? 0;
    const outcomePct = keyItemCount > 0 ? Math.round((outcomeCount / keyItemCount) * 100) : 0;
    const qDisplay = optionalQuestions > 0 ? `${questions} (+${optionalQuestions} seç.)` : `${questions}`;
    const sessions = exam.exam_sessions?.length ?? exam.session_count ?? 0;
    const answers = exam.answer_count ?? 0;
    const matched = exam.matched_count ?? 0;
    const unmatched = exam.unmatched_count ?? 0;

    const setupOk = Boolean(exam.name?.trim()) && sections > 0 && questions > 0;
    const hasDates = (exam.exam_sessions ?? []).some(s => Boolean(s.session_date)) || Boolean(exam.exam_date);
    const participationOk = participants > 0;
    const answerKeyOk =
      exam.status === 'ANSWER_KEY_READY' ||
      exam.status === 'RESULTS_UPLOADED' ||
      exam.status === 'COMPLETED' ||
      answers > 0;
    const resultsOk = answers > 0 && unmatched === 0;
    const analysisReady = matched > 0 || exam.status === 'COMPLETED';

    let score = 0;
    if (setupOk) score += 20;
    if (participationOk) score += 20;
    if (answerKeyOk) score += 25;
    if (answers > 0) score += 20;
    if (answers > 0 && unmatched === 0) score += 15;
    else if (exam.status === 'COMPLETED') score = 100;

    const stages: StageItem[] = [
      {
        key: 'kurulum',
        order: 1,
        title: 'Kurulum',
        meta: hasDates ? `${sessions || 1} oturum · ${sections} bölüm` : `${sections} bölüm · Tarihsiz`,
        state: setupOk ? 'done' : 'pending',
      },
      {
        key: 'katilim',
        order: 2,
        title: 'Katılım',
        meta: participants > 0 ? `${participants} öğrenci` : 'Kitle seçilmedi',
        state: participationOk ? 'done' : 'pending',
      },
      {
        key: 'anahtar',
        order: 3,
        title: 'Anahtar & Kazanım',
        meta: answerKeyOk
          ? (keyItemCount > 0 && outcomeCount === 0
              ? `${qDisplay} · Kazanım yok`
              : `${qDisplay} · Kazanım %${outcomePct}`)
          : `${qDisplay} bekliyor`,
        state: answerKeyOk ? 'done' : 'pending',
      },
      {
        key: 'sonuc',
        order: 4,
        title: 'Sonuç İşleme',
        meta: unmatched > 0
          ? `${unmatched} eşleşmedi`
          : answers > 0
            ? `${matched}/${answers} eşleşti`
            : 'Henüz yüklenmedi',
        state: unmatched > 0 ? 'warn' : resultsOk ? 'done' : 'pending',
      },
      {
        key: 'analiz',
        order: 5,
        title: 'Analiz & Yayın',
        meta: analysisReady ? 'Sonuçlar hazır' : 'Sonuç bekleniyor',
        state: exam.status === 'COMPLETED' ? 'done' : analysisReady ? 'done' : 'pending',
      },
    ];

    let label = 'Hazırlanıyor';
    let message = 'Sınav kurulumu ve katılımcı listesi tamamlandıktan sonra cevap anahtarını girin.';
    let ctaLabel = 'Kurulumu aç';
    let ctaStage: StageKey = 'kurulum';

    if (unmatched > 0) {
      label = 'Dikkat';
      message = `${unmatched} öğrenci sonucu henüz eşleştirilmedi. Raporlardan önce eşleştirme yapın.`;
      ctaLabel = 'Sonuçları eşleştir';
      ctaStage = 'sonuc';
    } else if (!setupOk) {
      label = 'Kurulum eksik';
      message = 'Ders bölümleri ve soru dağılımı tanımlanmadan sınav hazır sayılamaz.';
      ctaLabel = 'Kurulumu tamamla';
      ctaStage = 'kurulum';
    } else if (!participationOk) {
      label = 'Katılımcı yok';
      message = 'Öğrenci kitlesi veya tekil katılımcı ekleyerek salon planına geçebilirsiniz.';
      ctaLabel = 'Katılımcı ekle';
      ctaStage = 'katilim';
    } else if (!answerKeyOk) {
      label = 'Anahtar bekleniyor';
      message = 'Cevap anahtarını ve kazanımları tanımlayarak optik okumaya hazır hale getirin.';
      ctaLabel = 'Cevap Anahtarı';
      ctaStage = 'anahtar';
    } else if (answers === 0) {
      label = 'Sonuç bekleniyor';
      message = 'Cevap anahtarı hazır. Optik DAT veya OMR yükleyerek sonuçları işleyin.';
      ctaLabel = 'Sonuç yükle';
      ctaStage = 'sonuc';
    } else {
      label = 'Analize hazır';
      message = keyItemCount > 0 && outcomeCount === 0
        ? `${matched} öğrencinin sonucu eşleşti. Not: Kazanım eşlemesi henüz yapılmadı (%0).`
        : `${matched} öğrencinin sonucu eşleşti. Detaylı analiz ve karne yayınına geçebilirsiniz.`;
      ctaLabel = 'Analizi aç';
      ctaStage = 'analiz';
    }

    return {
      percent: Math.min(100, Math.max(0, score)),
      label,
      message,
      ctaLabel,
      ctaStage,
      stages,
      participants,
      sections,
      questions,
      optionalQuestions,
      outcomeCount,
      keyItemCount,
      answers,
      matched,
      unmatched,
    };
  }, [exam]);
}
