import { redirect } from 'next/navigation';
import { attendanceRedirectPath, type AttendanceSearch } from '@/components/attendance/attendance-search';

export default function CoachAttendanceCenterRedirect({ searchParams }: { searchParams?: AttendanceSearch }) {
  redirect(attendanceRedirectPath('/coach/yoklama', searchParams));
}
