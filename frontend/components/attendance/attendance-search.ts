export type AttendanceSearch = { date?: string | string[]; classroom?: string | string[] };

export function parseAttendanceSearch(searchParams?: AttendanceSearch) {
  const date = searchParams?.date;
  const classroom = searchParams?.classroom;
  return {
    initialDate: typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
    initialClassroomId: typeof classroom === 'string' && /^[1-9]\d*$/.test(classroom) ? Number(classroom) : undefined,
  };
}

export function attendanceRedirectPath(base: string, searchParams?: AttendanceSearch) {
  const { initialDate, initialClassroomId } = parseAttendanceSearch(searchParams);
  const query = new URLSearchParams();
  if (initialDate) query.set('date', initialDate);
  if (initialClassroomId) query.set('classroom', String(initialClassroomId));
  const text = query.toString();
  return text ? `${base}?${text}` : base;
}
