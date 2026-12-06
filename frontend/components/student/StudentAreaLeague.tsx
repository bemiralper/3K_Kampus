'use client';

import { useCallback, useEffect, useState } from 'react';
import { Trophy } from 'lucide-react';
import { studentPortalApi, type AreaLeagueEntry, type AreaLeagueResponse } from '@/lib/student-portal-api';

const pointLabels = [
  ['exam', 'Sınav performansı'],
  ['growth', 'Deneme ve net gelişimi'],
  ['homework', 'Ödev'],
  ['plan', 'Çalışma planı'],
] as const;
const pageSize = 25;

function LeagueRows({ entries }: { entries: AreaLeagueEntry[] }) {
  return (
    <table className="sp-area-league-table">
      <thead>
        <tr><th scope="col">Sıra</th><th scope="col">Öğrenci</th><th scope="col">Puan</th></tr>
      </thead>
      <tbody>
        {entries.map((entry) => (
          <tr key={entry.label} data-current={entry.is_me ? '1' : undefined}>
            <td>{entry.rank}</td>
            <td>{entry.label}</td>
            <td>{entry.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function StudentAreaLeague() {
  const [league, setLeague] = useState<AreaLeagueResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [visibleCount, setVisibleCount] = useState(pageSize);

  const loadLeague = useCallback(async () => {
    setLoadError('');
    try {
      setLeague(await studentPortalApi.areaLeague());
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Alan ligi yüklenemedi.');
    }
  }, []);

  useEffect(() => {
    void loadLeague();
  }, [loadLeague]);

  async function changeVisibility(visible: boolean) {
    setSaving(true);
    setSaveError('');
    try {
      setLeague(await studentPortalApi.updateAreaLeagueVisibility(visible));
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Lig görünürlüğü kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  }

  if (loadError) {
    return (
      <section className="sp-card">
        <p role="alert">{loadError}</p>
        <button type="button" className="sp-btn sp-btn-secondary" onClick={loadLeague}>Tekrar dene</button>
      </section>
    );
  }
  if (!league) return <div className="sp-skeleton sp-area-league-loading" role="status" aria-label="Alan ligi yükleniyor" />;
  if (!league.track_label) {
    return (
      <section className="sp-card">
        <h2>Alan Ligim</h2>
        <p>Sıralama, öğrenci kaydına SAY, EA, SÖZ veya DİL alanı tanımlandığında açılır.</p>
      </section>
    );
  }

  const points = Object.values(league.my_points).reduce((sum, value) => sum + value, 0);
  const maxPoints = Object.values(league.point_limits).reduce((sum, value) => sum + value, 0);
  const top = league.entries.slice(0, 3);
  const nearby = league.nearby.filter((entry) => !top.some((leader) => leader.label === entry.label));

  return (
    <div className="sp-stack sp-area-league">
      <section className="sp-card sp-yks-header">
        <div className="sp-card-header">
          <div>
            <span className="sp-eyebrow">{league.month_label} · Kurum içi</span>
            <h2>{league.track_label} Ligi</h2>
          </div>
          <span className="sp-chip sp-chip-accent">{league.days_left} gün kaldı</span>
        </div>
        <div className="sp-league-self-summary" aria-live="polite">
          <div><span>Lig puanın</span><strong>{points} / {maxPoints.toLocaleString('tr-TR')}</strong></div>
          <div><span>Sıran</span><strong>{league.my_rank ?? '—'} / {league.entries.length}</strong></div>
          <div><span>Bir üst sırayı geçmek için</span><strong>{league.points_to_next_rank == null ? '—' : `${league.points_to_next_rank} puan`}</strong></div>
        </div>
        <div>
          <label className="sp-area-league-visibility">
            <input
              type="checkbox"
              checked={league.opt_in}
              disabled={saving}
              onChange={(event) => void changeVisibility(event.target.checked)}
            />
            Ortak sıralamada rumuzum görünsün
          </label>
          {!league.opt_in && <p>Görünürlüğün kapalı. Kendi puan dökümünü takip edebilirsin.</p>}
          {saveError && <p role="alert" className="sp-inline-error">{saveError}</p>}
        </div>
      </section>

      <section className="sp-card">
        <div className="sp-card-header">
          <h2><Trophy size={18} aria-hidden="true" /> Sıralama</h2>
          {league.entries.length > 0 && (
            <button type="button" className="sp-btn sp-btn-secondary sp-btn-sm" aria-pressed={showAll}
              onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Özet sıralama' : 'Tüm sıralama'}
            </button>
          )}
        </div>
        {!league.entries.length ? (
          <p>Bu ay puan kazanan ve sıralamada görünen öğrenci henüz yok.</p>
        ) : showAll ? (
          <>
            <LeagueRows entries={league.entries.slice(0, visibleCount)} />
            {visibleCount < league.entries.length && (
              <button type="button" className="sp-btn sp-btn-secondary sp-btn-sm"
                onClick={() => setVisibleCount((count) => count + pageSize)}>Daha fazla göster</button>
            )}
          </>
        ) : (
          <>
            <h3>İlk üç</h3>
            <LeagueRows entries={top} />
            {nearby.length > 0 && (
              <>
                <h3>Sırana yakın</h3>
                <LeagueRows entries={nearby} />
              </>
            )}
          </>
        )}
      </section>

      <section className="sp-card">
        <h2>Puan dökümüm</h2>
        <div className="sp-area-league-breakdown">
          {pointLabels.map(([key, label]) => (
            <div key={key}>
              <div><span>{label}</span><strong>{league.my_points[key]} / {league.point_limits[key]}</strong></div>
              <progress value={league.my_points[key]} max={league.point_limits[key]} aria-label={label} />
            </div>
          ))}
        </div>
        <details>
          <summary>Puan nasıl hesaplanır?</summary>
          <ul>
            <li>Sınav performansı, bu ay ulaştığın en yüksek TYT ve alan neti kademelerine göre hesaplanır. DİL liginde bu hesap TYT üzerinden yapılır.</li>
            <li>İlk dört karşılaştırılabilir deneme puan getirir. Gelişim puanı, ilk üç denemeye göre bu ayki üç denemenin ortalaması yükseldiğinde kazanılır.</li>
            <li>Ödev puanı, teslim tarihi bu aya düşen ödevlerin tamamlanma ve zamanında bitirilme oranına dayanır.</li>
            <li>Çalışma planı puanı, bu ay kapanan planlardaki görev ve kişisel soru hedefi tamamlama oranına dayanır.</li>
          </ul>
        </details>
      </section>
    </div>
  );
}
