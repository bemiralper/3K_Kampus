import type { SinavTakvim } from '@/lib/website-api';

export type ConsistencyFix =
  | { kind: 'set_tur'; value: string; label: string }
  | { kind: 'set_kapsam'; value: 'turkiye_geneli' | 'yerel'; label: string }
  | { kind: 'replace_title'; value: string; label: string };

export type ConsistencyWarning = {
  id: string;
  severity: 'warn' | 'info';
  message: string;
  fixes?: ConsistencyFix[];
};

const TUR_LABELS: Record<string, string> = {
  TYT: 'TYT',
  AYT: 'AYT',
  LGS: 'LGS',
  S11: '11. Sınıf',
  S7: '7. Sınıf',
};

function normTr(value: string): string {
  return value.toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
}

function clockShort(value?: string | null): string {
  return value ? value.slice(0, 5) : '';
}

function detectTitleTur(baslik: string): string | null {
  const upper = baslik.toLocaleUpperCase('tr');
  const hasTyt = /\bTYT\b/.test(upper);
  const hasAyt = /\bAYT\b/.test(upper);
  const hasLgs = /\bLGS\b/.test(upper);
  const has11 = /\b11\.?\s*SINIF\b/.test(upper);
  const has7 = /\b7\.?\s*SINIF\b/.test(upper);

  const matched = [
    hasTyt ? 'TYT' : null,
    hasAyt ? 'AYT' : null,
    hasLgs ? 'LGS' : null,
    has11 ? 'S11' : null,
    has7 ? 'S7' : null,
  ].filter(Boolean) as string[];

  return matched.length === 1 ? matched[0] : null;
}

function replaceTurInTitle(baslik: string, fromTur: string, toTur: string): string | null {
  const toLabel = TUR_LABELS[toTur];
  if (!toLabel) return null;
  if (fromTur === 'TYT' || fromTur === 'AYT' || fromTur === 'LGS') {
    const rx = new RegExp(`\\b${fromTur}\\b`, 'gi');
    const replaced = baslik.replace(rx, toLabel);
    return replaced !== baslik ? replaced : null;
  }
  return null;
}

export function checkExamConsistency(params: {
  tur: string;
  kapsam: string;
  baslik: string;
  gunler: { id?: number; tarih: string; saat?: string | null; saat_bitis?: string | null }[];
  allExams: SinavTakvim[];
  editingExamId?: number | null;
  editingGrupId?: string | null;
  isCreate?: boolean;
  allowedTypes?: string[];
}): ConsistencyWarning[] {
  const {
    tur,
    kapsam,
    baslik,
    gunler,
    allExams,
    editingExamId,
    editingGrupId,
    isCreate = false,
    allowedTypes,
  } = params;

  const warnings: ConsistencyWarning[] = [];
  const trimmedTitle = baslik.trim();
  const normTitle = normTr(trimmedTitle);

  // 1) Başlık ↔ Tür uyuşmazlığı
  if (trimmedTitle) {
    const titleTur = detectTitleTur(trimmedTitle);
    if (titleTur && titleTur !== tur) {
      const fixes: ConsistencyFix[] = [];
      const fixedTitle = replaceTurInTitle(trimmedTitle, titleTur, tur);
      if (fixedTitle) {
        fixes.push({
          kind: 'replace_title',
          value: fixedTitle,
          label: `Başlığı "${TUR_LABELS[tur]}" yap`,
        });
      }
      if (!allowedTypes || allowedTypes.includes(titleTur)) {
        fixes.push({
          kind: 'set_tur',
          value: titleTur,
          label: `Türü ${TUR_LABELS[titleTur]} yap`,
        });
      }
      warnings.push({
        id: 'tur-title-mismatch',
        severity: 'warn',
        message: `Tür "${TUR_LABELS[tur] || tur}" seçili, ancak başlıkta "${TUR_LABELS[titleTur] || titleTur}" geçiyor.`,
        fixes,
      });
    }

    // 2) Başlık ↔ Kapsam uyuşmazlığı
    const impliesNational =
      normTitle.includes('türkiye geneli') ||
      normTitle.includes('turkiye geneli') ||
      /(^|\s)tg(\s|$)/.test(normTitle);
    const impliesLocal =
      normTitle.includes('kurum içi') ||
      normTitle.includes('kurum ici') ||
      normTitle.includes('yerel');

    if (impliesNational && kapsam !== 'turkiye_geneli') {
      warnings.push({
        id: 'kapsam-national-mismatch',
        severity: 'warn',
        message: 'Başlıkta Türkiye Geneli ifadesi var, ancak kapsam "Kurum İçi" seçili.',
        fixes: [
          {
            kind: 'set_kapsam',
            value: 'turkiye_geneli',
            label: 'Kapsamı Türkiye Geneli yap',
          },
        ],
      });
    } else if (impliesLocal && kapsam !== 'yerel') {
      warnings.push({
        id: 'kapsam-local-mismatch',
        severity: 'warn',
        message: 'Başlıkta Kurum İçi / yerel ifadesi var, ancak kapsam "Türkiye Geneli" seçili.',
        fixes: [
          {
            kind: 'set_kapsam',
            value: 'yerel',
            label: 'Kapsamı Kurum İçi yap',
          },
        ],
      });
    }
  }

  // 3) Aynı gün + saat çakışması (diğer sınavlarla)
  const ownIds = new Set<number>(gunler.map(g => g.id).filter((id): id is number => Boolean(id)));
  if (editingExamId && editingExamId > 0) ownIds.add(editingExamId);

  const conflicts: string[] = [];
  for (const gun of gunler) {
    if (!gun.tarih) continue;
    const gStart = clockShort(gun.saat);
    const clash = allExams.find(other => {
      if (ownIds.has(other.id)) return false;
      if (editingGrupId && other.grup_id === editingGrupId) return false;
      if (other.tarih !== gun.tarih) return false;
      if (other.tur !== tur) return false;
      const oStart = clockShort(other.saat);
      if (!gStart || !oStart) return true;
      return gStart === oStart;
    });
    if (clash) {
      conflicts.push(`${gun.tarih}${gStart ? ` ${gStart}` : ''} (${clash.baslik})`);
    }
  }
  if (conflicts.length > 0) {
    warnings.push({
      id: 'schedule-conflict',
      severity: 'warn',
      message: `Aynı türde çakışan sınav tespit edildi: ${conflicts.slice(0, 2).join(', ')}.`,
    });
  }

  // 4) Yeni kayıtta geçmiş tarih bilgilendirmesi
  if (isCreate) {
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const hasPast = gunler.some(g => g.tarih && g.tarih < todayIso);
    if (hasPast) {
      warnings.push({
        id: 'past-date',
        severity: 'info',
        message: 'Seçilen tarih bugünden önce. Anasayfa takviminde geçmiş tarih olarak görünecek.',
      });
    }
  }

  return warnings;
}

export function getExamRowWarnings(exam: SinavTakvim, allExams: SinavTakvim[]): ConsistencyWarning[] {
  return checkExamConsistency({
    tur: exam.tur,
    kapsam: exam.kapsam,
    baslik: exam.baslik,
    gunler: [{ id: exam.id, tarih: exam.tarih, saat: exam.saat, saat_bitis: exam.saat_bitis }],
    allExams,
    editingExamId: exam.id,
    editingGrupId: exam.grup_id,
    isCreate: false,
  }).filter(w => w.severity === 'warn');
}
