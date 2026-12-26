import GorevListClient from '@/components/gorev/GorevListClient';
import '@/components/gorev/gorev.css';
import '@/components/gorev/gorev-coach.css';

export default function CoachGorevlerPage() {
  return (
    <div className="coach-gorevler-page">
      <GorevListClient basePath="/coach/gorevler" takvimHref="/coach/takvim" />
    </div>
  );
}
