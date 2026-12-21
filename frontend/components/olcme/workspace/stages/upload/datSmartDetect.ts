import type { FieldMapping, MappingTemplate } from '../../../types';

export interface FieldOpt {
  field: string;
  label: string;
  width?: number;
  group: 'genel' | 'ders';
}

export interface TemplateScore {
  template: MappingTemplate;
  score: number;
  reasons: string[];
  sectionMatched: number;
  sectionTotal: number;
  widthMismatches: string[];
}

function normLabel(s: string | null | undefined): string {
  return (s || '')
    .trim()
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function ratioMatching(values: string[], re: RegExp): number {
  if (!values.length) return 0;
  let ok = 0;
  for (const v of values) if (re.test(v)) ok++;
  return ok / values.length;
}

/** İlk veri satırlarından verilen [start, end) dilimini çıkarır. */
export function sampleFieldValue(lines: string[], m: FieldMapping, skipHeader: boolean): string {
  const dataLines = skipHeader && lines.length > 1 ? lines.slice(1) : lines;
  const first = dataLines.find(ln => ln.length >= m.end) || dataLines[0] || '';
  const slice = first.slice(m.start, m.end);
  if (!slice) return '';
  if (slice.length > 26) return `${slice.slice(0, 24)}…`;
  return slice;
}

/** Kayıtlı bir şablonu hem satır desenine hem de sınavın bölüm soru sayılarına göre puanlar. */
export function scoreTemplate(
  lines: string[],
  tpl: MappingTemplate,
  fieldOptions: FieldOpt[],
  skipHeader = false,
): TemplateScore | null {
  if (!tpl.mappings?.length) return null;
  const sample = (skipHeader && lines.length > 1 ? lines.slice(1) : lines).slice(0, 10).filter(Boolean);
  if (!sample.length) return null;

  const avgLen = sample.reduce((s, ln) => s + ln.length, 0) / sample.length;
  const maxEnd = Math.max(...tpl.mappings.map(m => m.end));
  if (maxEnd > avgLen + 4) return null;

  const optByField = new Map(fieldOptions.map(o => [o.field, o]));
  const optByLabel = new Map(
    fieldOptions.filter(o => o.group === 'ders').map(o => [normLabel(o.label), o]),
  );

  let checks = 0;
  let earned = 0;
  const reasons: string[] = [];
  const widthMismatches: string[] = [];
  let sectionMatched = 0;
  let sectionTotal = 0;

  const lenDiff = Math.abs(avgLen - maxEnd);
  checks += 1;
  if (lenDiff <= 6) {
    earned += 1;
    reasons.push('Satır uzunluğu uyumlu');
  } else if (lenDiff <= 25) {
    earned += 0.6;
  }

  for (const m of tpl.mappings) {
    const vals = sample.map(ln => ln.slice(m.start, m.end));
    if (m.field === 'tc_kimlik') {
      checks += 1.5;
      const r = ratioMatching(vals, /^\s*\d{11}\s*$/);
      earned += r * 1.5;
      if (r >= 0.7) reasons.push('TC alanı eşleşti');
    } else if (m.field === 'kitapcik_turu') {
      checks += 1.2;
      const r = ratioMatching(vals, /^[ABCDabcd ]$/);
      earned += r * 1.2;
      if (r >= 0.7) reasons.push('Kitapçık sütunu uyumlu');
    } else if (m.field === 'ad_soyad') {
      checks += 1.0;
      const r = ratioMatching(vals, /[A-Za-zÇĞİÖŞÜçğıöşü]{2,}/);
      earned += r * 1.0;
      if (r >= 0.7) reasons.push('Ad soyad uyumlu');
    } else if (m.field === 'ogrenci_no') {
      checks += 1.0;
      const r = ratioMatching(vals, /^[\s\dA-Za-z-]{1,18}$/);
      earned += r * 0.9;
    } else if (m.field === 'cevaplar') {
      checks += 2.0;
      const r = ratioMatching(vals, /^[A-Ea-e *.\-#0]{3,}$/);
      earned += r * 2.0;
      if (r >= 0.7 && !reasons.includes('Cevap bloğu doğrulandı')) {
        reasons.push('Cevap bloğu doğrulandı');
      }
    } else if (m.field.startsWith('ders_')) {
      sectionTotal += 1;
      checks += 2.0;
      const r = ratioMatching(vals, /^[A-Ea-e *.\-#0]{3,}$/);
      const opt = optByField.get(m.field) || optByLabel.get(normLabel(m.label));
      const got = m.end - m.start;
      if (opt?.width) {
        if (got === opt.width) {
          sectionMatched += 1;
          earned += r * 2.0;
          checks += 1.0;
          earned += 1.0;
        } else {
          // Kritik ceza: soru sayısı tutmayan şablon (örn. Matematik 31≠30) tam uyumlu şablonu geçemez!
          earned += r * 0.6;
          checks += 1.0;
          widthMismatches.push(`${opt.label} ${got}≠${opt.width}`);
        }
      } else {
        earned += r * 1.6;
      }
      if (r >= 0.7 && !reasons.includes('Cevap bloğu doğrulandı')) {
        reasons.push('Cevap bloğu doğrulandı');
      }
    }
  }

  if (sectionTotal > 0 && sectionMatched > 0 && widthMismatches.length === 0) {
    reasons.unshift(`${sectionMatched}/${sectionTotal} bölüm birebir uyumlu`);
  }

  const rawScore = checks > 0 ? Math.round((earned / checks) * 100) : 0;
  // Bölüm uyumsuzluğu varsa puan %89 ile sınırlanır (yanıltıcı %99 engellenir)
  const score = widthMismatches.length > 0 ? Math.min(89, rawScore) : Math.min(99, rawScore);
  return { template: tpl, score, reasons, sectionMatched, sectionTotal, widthMismatches };
}

/** Kayıtlı şablonları dosya satırlarına ve sınavın bölüm genişliklerine göre puanlayıp en iyi eşleşmeyi önerir. */
export function findBestTemplate(
  lines: string[],
  templates: MappingTemplate[],
  fieldOptions: FieldOpt[],
  skipHeader = false,
): TemplateScore | null {
  if (!lines.length || !templates.length) return null;
  let best: TemplateScore | null = null;
  for (const tpl of templates) {
    const scored = scoreTemplate(lines, tpl, fieldOptions, skipHeader);
    if (!scored || scored.score < 60) continue;
    if (!best) {
      best = scored;
      continue;
    }
    const better =
      (scored.widthMismatches.length < best.widthMismatches.length && scored.score >= best.score - 8)
      || (scored.widthMismatches.length === best.widthMismatches.length && scored.score > best.score)
      || (scored.widthMismatches.length === best.widthMismatches.length && scored.score === best.score && scored.sectionMatched > best.sectionMatched);
    if (better) best = scored;
  }
  return best;
}

/** Şablon yoksa TC (11 hane), kitapçık (A/B/C/D), ad soyad, öğrenci no ve cevap bloğunu otomatik önerir. */
export function autoDetectMappings(
  lines: string[],
  fieldOptions: FieldOpt[],
  skipHeader = false,
): FieldMapping[] {
  const sample = (skipHeader && lines.length > 1 ? lines.slice(1) : lines).slice(0, 12).filter(Boolean);
  if (!sample.length) return [];
  const minLen = Math.min(...sample.map(ln => ln.length));
  if (minLen < 12) return [];

  const found: FieldMapping[] = [];
  const used = new Array<boolean>(minLen).fill(false);
  const labelOf = (field: string) => fieldOptions.find(o => o.field === field)?.label || field;
  const markUsed = (s: number, e: number) => {
    for (let i = Math.max(0, s); i < Math.min(minLen, e); i++) used[i] = true;
  };
  const isFree = (s: number, e: number) => {
    for (let i = s; i < e; i++) if (used[i]) return false;
    return true;
  };

  // 1) 11 haneli TC Kimlik bloğu
  for (let i = 0; i <= minLen - 11; i++) {
    const vals = sample.map(ln => ln.slice(i, i + 11));
    if (ratioMatching(vals, /^\d{11}$/) >= 0.75) {
      found.push({ field: 'tc_kimlik', label: labelOf('tc_kimlik'), start: i, end: i + 11 });
      markUsed(i, i + 11);
      break;
    }
  }

  // 2) En uzun [A-E ] cevap bloğu (>=15 karakter)
  const isAnsCol = (col: number) => {
    let ok = 0;
    let letter = 0;
    for (const ln of sample) {
      const ch = (ln[col] || ' ').toUpperCase();
      if ('ABCDE *.0'.includes(ch)) ok++;
      if ('ABCDE'.includes(ch)) letter++;
    }
    return ok / sample.length >= 0.85 && letter / sample.length >= 0.15;
  };
  let bestStart = -1;
  let bestEnd = -1;
  let curStart = -1;
  for (let c = 0; c < minLen; c++) {
    if (!used[c] && isAnsCol(c)) {
      if (curStart < 0) curStart = c;
    } else if (curStart >= 0) {
      if (c - curStart > bestEnd - bestStart) { bestStart = curStart; bestEnd = c; }
      curStart = -1;
    }
  }
  if (curStart >= 0 && minLen - curStart > bestEnd - bestStart) {
    bestStart = curStart;
    bestEnd = minLen;
  }
  if (bestEnd - bestStart >= 15) {
    found.push({ field: 'cevaplar', label: labelOf('cevaplar'), start: bestStart, end: bestEnd });
    markUsed(bestStart, bestEnd);
  }

  // 3) Tek sütunlu Kitapçık Türü ('kitapcik_turu' — backend ile birebir aynı anahtar!)
  for (let c = 0; c < minLen; c++) {
    if (used[c]) continue;
    const vals = sample.map(ln => (ln[c] || '').toUpperCase());
    const distinct = new Set(vals.filter(v => 'ABCD'.includes(v)));
    // En az 2 boş olmayan satır ve bitişik cevap bloğundan hemen önce/sonra ise önceliklendir
    if (ratioMatching(vals, /^[ABCD]$/) >= 0.75 && distinct.size >= 1 && distinct.size <= 4) {
      // Ad soyad içindeki tek harfi yanlışlıkla kitapçık sanmamak için sol/sağ komşu harf oranını kontrol et
      const leftAlpha = c > 0 ? ratioMatching(sample.map(ln => ln[c - 1] || ''), /^[A-Za-zÇĞİÖŞÜçğıöşü]$/) : 0;
      const rightAlpha = c + 1 < minLen ? ratioMatching(sample.map(ln => ln[c + 1] || ''), /^[A-Za-zÇĞİÖŞÜçğıöşü]$/) : 0;
      if (leftAlpha > 0.5 && rightAlpha > 0.5) continue;
      found.push({ field: 'kitapcik_turu', label: labelOf('kitapcik_turu'), start: c, end: c + 1 });
      markUsed(c, c + 1);
      break;
    }
  }

  // 4) Ad Soyad (geniş Türkçe harf + boşluk bloğu)
  const isNameCol = (col: number) => {
    let ok = 0;
    let alpha = 0;
    for (const ln of sample) {
      const ch = ln[col] || ' ';
      if (/[A-Za-zÇĞİÖŞÜçğıöşü ]/.test(ch)) ok++;
      if (/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(ch)) alpha++;
    }
    return ok / sample.length >= 0.9 && alpha / sample.length >= 0.25;
  };
  let nBestS = -1;
  let nBestE = -1;
  let nCurS = -1;
  for (let c = 0; c < minLen; c++) {
    if (!used[c] && isNameCol(c)) {
      if (nCurS < 0) nCurS = c;
    } else if (nCurS >= 0) {
      if (c - nCurS > nBestE - nBestS) { nBestS = nCurS; nBestE = c; }
      nCurS = -1;
    }
  }
  if (nCurS >= 0 && minLen - nCurS > nBestE - nBestS) {
    nBestS = nCurS;
    nBestE = minLen;
  }
  if (nBestE - nBestS >= 10) {
    found.push({ field: 'ad_soyad', label: labelOf('ad_soyad'), start: nBestS, end: nBestE });
    markUsed(nBestS, nBestE);
  }

  // 5) Öğrenci no (kalan boş alanlarda 4–6 haneli rakam bloğu)
  for (let i = 0; i <= minLen - 5; i++) {
    if (!isFree(i, i + 5)) continue;
    const vals = sample.map(ln => ln.slice(i, i + 5));
    if (ratioMatching(vals, /^\d{5}$/) >= 0.75) {
      found.push({ field: 'ogrenci_no', label: labelOf('ogrenci_no'), start: i, end: i + 5 });
      markUsed(i, i + 5);
      break;
    }
  }

  return found.sort((a, b) => a.start - b.start);
}

/** Eski sınavdan kaydedilen ders_<eski_id> alanlarını mevcut sınavın bölüm ID'lerine eşler. */
export function remapTemplateMappings(
  mappings: FieldMapping[],
  fieldOptions: FieldOpt[],
): { mappings: FieldMapping[]; unmappedSections: string[] } {
  const byField = new Map(fieldOptions.map(o => [o.field, o]));
  const byLabel = new Map(
    fieldOptions.filter(o => o.group === 'ders').map(o => [normLabel(o.label), o]),
  );
  const unmappedSections: string[] = [];
  const next = mappings.map(m => {
    if (!m.field.startsWith('ders_')) return { ...m };
    const matched = byField.get(m.field) || byLabel.get(normLabel(m.label));
    if (matched) return { ...m, field: matched.field, label: matched.label };
    unmappedSections.push(m.label || m.field);
    return { ...m };
  });
  return { mappings: next, unmappedSections };
}

/** Seçilen cevap bloğunda A–E ve boş karakter dışı oranı hesaplar (kayma erken alarmı). */
export function analyzeAnswerFieldSample(
  lines: string[],
  m: FieldMapping,
  skipHeader = false,
): { invalidCount: number; totalChars: number; invalidRatio: number } {
  const sample = (skipHeader && lines.length > 1 ? lines.slice(1) : lines).slice(0, 12).filter(Boolean);
  let invalidCount = 0;
  let totalChars = 0;
  for (const ln of sample) {
    const slice = ln.slice(m.start, m.end).toUpperCase();
    for (const ch of slice) {
      totalChars += 1;
      if (!'ABCDE *.0-'.includes(ch)) invalidCount += 1;
    }
  }
  return {
    invalidCount,
    totalChars,
    invalidRatio: totalChars > 0 ? invalidCount / totalChars : 0,
  };
}
