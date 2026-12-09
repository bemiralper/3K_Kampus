import AttendanceCenter from '@/components/attendance/AttendanceCenter';
import { parseAttendanceSearch, type AttendanceSearch } from '@/components/attendance/attendance-search';

export default function AdminAttendancePage({ searchParams }: { searchParams?: AttendanceSearch }) {
  const initial = parseAttendanceSearch(searchParams);
  return <AttendanceCenter key={`${initial.initialDate ?? ""}:${initial.initialClassroomId ?? ""}`} portal="admin" {...initial} />;
}
