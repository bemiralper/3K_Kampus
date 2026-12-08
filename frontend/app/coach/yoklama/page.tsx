import CoachClassYoklamaClient from "@/components/coach/yoklama/CoachClassYoklamaClient";

type AttendanceSearch = { date?: string | string[]; classroom?: string | string[] };

export default function CoachYoklamaPage({ searchParams }: { searchParams?: AttendanceSearch }) {
  const date = searchParams?.date;
  const classroom = searchParams?.classroom;
  const initialDate = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? date : undefined;
  const initialClassroomId = typeof classroom === "string" && /^[1-9]\d*$/.test(classroom)
    ? Number(classroom) : undefined;
  return (
    <CoachClassYoklamaClient
      key={`${initialDate ?? ""}:${initialClassroomId ?? ""}`}
      initialDate={initialDate}
      initialClassroomId={initialClassroomId}
    />
  );
}
