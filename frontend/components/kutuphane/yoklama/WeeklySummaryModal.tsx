'use client';

import { CalendarRange, LayoutGrid, X } from 'lucide-react';
import type { WeeklySummary } from '@/lib/kutuphane-api';
import YoklamaModalPortal from './YoklamaModalPortal';
import { safeDate } from './yoklama-constants';

interface WeeklySummaryModalProps {
  open: boolean;
  loading: boolean;
  data: WeeklySummary | null;
  onJumpToDate?: (isoDate: string) => void;
  onOpenWeeklySheet: () => void;
  onClose: () => void;
}

export default function WeeklySummaryModal({
  open,
  loading,
  data,
  onJumpToDate,
  onOpenWeeklySheet,
  onClose,
}: WeeklySummaryModalProps) {
  if (!open) return null;

  const allSessions = data?.gunler.flatMap((g) => g.oturumlar) ?? [];
  const totalSessions = allSessions.length;
  const avgParticipation = totalSessions
    ? Math.round(allSessions.reduce((sum, s) => sum + (s.katilim_orani ?? 0), 0) / totalSessions)
    : 0;
  const totalAbsent = allSessions.reduce((sum, s) => sum + (s.yok_sayisi ?? 0), 0);

  return (
    <YoklamaModalPortal>
      <div className="sd-veil" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div
          className="yk-weekly-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="yk-weekly-title"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="yk-modal-head">
            <div>
              <h3 id="yk-weekly-title">
                <CalendarRange size={17} aria-hidden />
                Haftalık Yoklama Özeti
              </h3>
              {data && (
                <div className="yk-modal-sub">
                  {safeDate(data.baslangic).toLocaleDateString('tr-TR')} — {safeDate(data.bitis).toLocaleDateString('tr-TR')}
                </div>
              )}
            </div>
            <div className="yk-modal-controls">
              <button type="button" className="sd-btn" onClick={onOpenWeeklySheet}>
                <LayoutGrid size={14} aria-hidden /> Haftalık çizelgeye geç
              </button>
              <button type="button" className="yk-modal-close" aria-label="Pencereyi kapat" onClick={onClose}>
                <X size={16} aria-hidden />
              </button>
            </div>
          </div>
          <div className="yk-modal-body">
            {loading ? (
              <div className="sd-empty"><strong>Özet yükleniyor…</strong></div>
            ) : !data || data.gunler.length === 0 ? (
              <div className="sd-empty"><strong>Bu hafta yoklama verisi yok</strong></div>
            ) : (
              <>
                <div className="yk-week-kpis" aria-label="Haftalık özet metrikleri">
                  <div className="yk-week-kpi">
                    <span>Toplam oturum</span>
                    <strong>{totalSessions}</strong>
                  </div>
                  <div className="yk-week-kpi">
                    <span>Ort. katılım</span>
                    <strong>%{avgParticipation}</strong>
                  </div>
                  <div className="yk-week-kpi">
                    <span>Toplam yok</span>
                    <strong>{totalAbsent}</strong>
                  </div>
                </div>
                <div style={{ display: 'grid', gap: 12 }}>
                  {data.gunler.map((gun) => (
                    <div key={gun.tarih} className="yk-week-card">
                      {onJumpToDate ? (
                        <button
                          type="button"
                          className="yk-week-card-head yk-week-card-btn"
                          onClick={() => { onJumpToDate(gun.tarih); onClose(); }}
                        >
                          <span>{gun.gun_adi}</span>
                          <span>{safeDate(gun.tarih).toLocaleDateString('tr-TR')} · Güne git →</span>
                        </button>
                      ) : (
                        <div className="yk-week-card-head">
                          <span>{gun.gun_adi}</span>
                          <span>{safeDate(gun.tarih).toLocaleDateString('tr-TR')}</span>
                        </div>
                      )}
                      {gun.oturumlar.length === 0 ? (
                        <div className="yk-modal-sub" style={{ padding: '12px 14px' }}>Yoklama yok</div>
                      ) : (
                        <div className="yk-week-sessions">
                          {gun.oturumlar.map((s) => (
                            <div key={s.id} className="yk-week-sess is-open">
                              <div className="yk-week-sess-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                                <span>
                                  {s.oturum_adi}
                                  {s.ders_no ? ` · ${s.ders_no}. ders` : ''}
                                </span>
                                {(s.toplam_kayit ?? 0) > 0 && (
                                  <span
                                    className="sd-badge is-open"
                                    style={{
                                      fontSize: 10,
                                      padding: '2px 6px',
                                      backgroundColor: '#ecfdf3',
                                      color: '#067647',
                                    }}
                                  >
                                    Alındı
                                  </span>
                                )}
                              </div>
                              <div className="yk-week-sess-meta">
                                {s.toplam_kayit != null && `${s.toplam_kayit} öğrenci`}
                                {s.katilim_orani != null && ` · %${s.katilim_orani} katılım`}
                              </div>
                              {s.toplam_kayit ? (
                                <div className="yk-week-pills">
                                  {(s.var_sayisi ?? 0) > 0 && <span className="yk-stat-pill is-present">{s.var_sayisi} Var</span>}
                                  {(s.gec_sayisi ?? 0) > 0 && <span className="yk-stat-pill is-late">{s.gec_sayisi} Geç</span>}
                                  {(s.yok_sayisi ?? 0) > 0 && <span className="yk-stat-pill is-absent">{s.yok_sayisi} Yok</span>}
                                  {(s.izinli_sayisi ?? 0) > 0 && <span className="yk-stat-pill is-excused">{s.izinli_sayisi} İzinli</span>}
                                </div>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </YoklamaModalPortal>
  );
}
