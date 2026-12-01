/** Takvim günü bugünden önceyse gecikmiş sayılır. Vade gününün kendisi gecikmiş değildir. */
export function isCalendarDateBeforeToday(
  value: string | null | undefined,
  now = new Date(),
): boolean {
  if (!value) return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return false;
  const due = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return due < today;
}
