/** Takvim günü bugünden önceyse gecikmiş sayılır. Vade gününün kendisi gecikmiş değildir. */
export function isCalendarDateBeforeToday(
  value: string | null | undefined,
  now = new Date(),
): boolean {
  return calendarDaysBeforeToday(value, now) > 0;
}

/** Verilen YYYY-MM-DD takvim gününün bugünden kaç gün önce olduğunu (yerel takvim günüyle) döner; gelecek/bugün için 0. */
export function calendarDaysBeforeToday(
  value: string | null | undefined,
  now = new Date(),
): number {
  if (!value) return 0;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return 0;
  const dueUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.floor((todayUtc - dueUtc) / 86400000);
  return diff > 0 ? diff : 0;
}
