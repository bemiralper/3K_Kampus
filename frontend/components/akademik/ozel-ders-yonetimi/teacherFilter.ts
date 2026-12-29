import type { OzelDersTeacher } from '@/lib/ozel-ders-api';

export type FilteredTeacherResult = {
  options: { value: string; label: string }[];
  matchCount: number;
  totalCount: number;
  hasCatalog: boolean;
  isFiltered: boolean;
};

/**
 * Seçili derse (branş/havuz eşleşmesine) göre öğretmen listesini daraltır.
 * Kurumda henüz branş/havuz tanımlı değilse tüm listeye zarif geri dönüş yapar.
 */
export function filterTeachersForDers(
  teachers: OzelDersTeacher[],
  dersId: number | string | null | undefined,
  opts?: {
    showAll?: boolean;
    currentTeacherId?: number | string | null;
    emptyLabel?: string;
  },
): FilteredTeacherResult {
  const numericDersId = Number(dersId || 0);
  const currentId = Number(opts?.currentTeacherId || 0);
  const hasCatalog = teachers.some(
    (t) => (t.ders_ids && t.ders_ids.length > 0) || Boolean(t.brans_ad),
  );

  let pool: OzelDersTeacher[];
  let matchCount = teachers.length;
  let isFiltered = false;

  if (!hasCatalog || opts?.showAll) {
    pool = teachers;
  } else if (numericDersId > 0) {
    const matched = teachers.filter((t) => t.ders_ids?.includes(numericDersId));
    matchCount = matched.length;
    isFiltered = true;
    if (currentId > 0 && !matched.some((t) => t.id === currentId)) {
      const cur = teachers.find((t) => t.id === currentId);
      pool = cur ? [...matched, cur] : matched;
    } else {
      pool = matched;
    }
  } else {
    const teachingStaff = teachers.filter(
      (t) => (t.ders_ids && t.ders_ids.length > 0) || Boolean(t.brans_ad),
    );
    matchCount = teachingStaff.length;
    pool = teachingStaff;
    isFiltered = true;
  }

  const mapped = pool.map((t) => ({
    value: String(t.id),
    label: t.brans_ad && (opts?.showAll || !numericDersId) ? `${t.name} · ${t.brans_ad}` : t.name,
  }));

  const options = opts?.emptyLabel
    ? [{ value: '', label: opts.emptyLabel }, ...mapped]
    : mapped;

  return {
    options,
    matchCount,
    totalCount: teachers.length,
    hasCatalog,
    isFiltered,
  };
}
