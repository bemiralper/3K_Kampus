import { redirect } from 'next/navigation';
import { attendanceRedirectPath, type AttendanceSearch } from '@/components/attendance/attendance-search';

export default function AdminAttendanceSessionsRedirect({ searchParams }: { searchParams?: AttendanceSearch }) {
  redirect(attendanceRedirectPath('/admin/yoklama', searchParams));
}
