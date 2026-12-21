'use client';

import { useEffect, useState } from 'react';
import { Check, Search, Trash2, UserCheck, X } from 'lucide-react';
import type { DATParseResultRow, MatchSuggestion, StudentSearchResult } from '../../../types';
import { WsAvatar, WsSegmented } from '../../controls/WsControls';
import w from '../../theme.module.css';
import u from './uploadStudio.module.css';

const fmtNet2 = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const CONF_LABEL: Record<'high' | 'medium' | 'low', string> = {
  high: 'Yüksek',
  medium: 'Orta',
  low: 'Düşük',
};

function scorePct(score?: number | null): number | null {
  if (typeof score !== 'number' || score <= 0) return null;
  return score > 1 ? Math.round(score) : Math.round(score * 100);
}

export default function MatchStudentModal({
  row,
  suggestions,
  suggestionsLoading,
  searchQuery,
  searchResults,
  searching,
  busy,
  error,
  onSearchChange,
  onMatch,
  onUnmatch,
  onClose,
}: {
  row: DATParseResultRow;
  suggestions: MatchSuggestion[];
  suggestionsLoading: boolean;
  searchQuery: string;
  searchResults: StudentSearchResult[];
  searching: boolean;
  busy: boolean;
  error: string;
  onSearchChange: (q: string) => void;
  onMatch: (studentId: number) => void;
  onUnmatch: () => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<'suggest' | 'search'>('suggest');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const net = Number(row.total_net);
  const displayName = row.student_name || 'Adsız kayıt';
  const metaParts = [
    `Satır ${row.row}`,
    row.student_id ? `No ${row.student_id}` : '',
    row.tc_kimlik ? `TC ${row.tc_kimlik}` : '',
  ].filter(Boolean);

  return (
    <div
      className={u.modalBackdrop}
      onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div className={u.modal} role="dialog" aria-modal="true" aria-label="Öğrenci eşleştir">
        <div className={u.modalHead}>
          <div className={u.modalTitleWrap}>
            <span className={u.modalIconTile}><UserCheck size={18} /></span>
            <div>
              <h3 className={u.modalTitle}>Öğrenci Eşleştirme</h3>
              <p className={u.modalSub}>{metaParts.join(' · ')}</p>
            </div>
          </div>
          <button type="button" className={w.btnGhostIcon} onClick={onClose} disabled={busy} aria-label="Kapat">
            <X size={15} />
          </button>
        </div>

        <div className={u.modalBody}>
          {/* Optik Kayıt Özeti */}
          <div className={u.optSummary}>
            <div className={u.optSummaryLeft}>
              <WsAvatar name={displayName} size={36} />
              <div style={{ minWidth: 0 }}>
                <div className={u.candName}>{displayName}</div>
                <div className={u.candMeta}>
                  {row.matched_student_id
                    ? <>Eşleşti: <strong style={{ color: 'var(--ws-good-text)' }}>{row.matched_student_name}</strong></>
                    : 'Henüz öğrenciyle eşleşmedi'}
                </div>
              </div>
            </div>
            <span className={`${u.optSummaryNet} ${net < 0 ? u.netNeg : ''}`}>
              {fmtNet2(net)} net
            </span>
          </div>

          {error && <div className={u.bannerErr} role="alert"><span>{error}</span></div>}

          <WsSegmented
            ariaLabel="Eşleştirme yöntemi"
            value={mode}
            options={[
              { value: 'suggest', label: `Öneriler${suggestions.length ? ` (${suggestions.length})` : ''}` },
              { value: 'search', label: 'Öğrenci ara' },
            ]}
            onChange={v => {
              setMode(v as 'suggest' | 'search');
              setSelectedId(null);
            }}
          />

          {mode === 'suggest' ? (
            <div className={u.candList}>
              {suggestionsLoading && <p className={u.confirmText}>Otomatik adaylar hesaplanıyor…</p>}
              {!suggestionsLoading && suggestions.length === 0 && (
                <p className={u.confirmText}>Otomatik aday bulunamadı. <strong>Öğrenci ara</strong> sekmesinden elle seçebilirsiniz.</p>
              )}
              {suggestions.map(stu => {
                const isCurrent = row.matched_student_id === stu.id;
                const active = selectedId === stu.id;
                return (
                  <button
                    key={stu.id}
                    type="button"
                    className={`${u.candCard} ${active ? u.candCardOn : ''}`}
                    onClick={() => setSelectedId(stu.id)}
                  >
                    <div className={u.candLeft}>
                      <WsAvatar name={stu.full_name} size={34} />
                      <div style={{ minWidth: 0 }}>
                        <div className={u.candNameRow}>
                          <span className={u.candName}>{stu.full_name}</span>
                          {isCurrent && <span className={u.pillOk}><Check size={10} /> Mevcut</span>}
                        </div>
                        <div className={u.candMeta}>
                          {[stu.okul_no && `No ${stu.okul_no}`, stu.sinif, stu.reason].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </div>
                    <span className={u.scorePill}>
                      %{stu.score} · {(CONF_LABEL[stu.confidence] ?? 'Düşük').toLocaleLowerCase('tr')}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className={u.candList}>
              <div className={u.searchWrap} style={{ maxWidth: 'none' }}>
                <Search size={14} className={u.searchIcon} />
                <input
                  type="search"
                  className={u.searchInput}
                  placeholder="Ad, soyad, öğrenci no veya TC yazın…"
                  value={searchQuery}
                  onChange={e => onSearchChange(e.target.value)}
                  autoFocus
                />
              </div>
              {searching && <p className={u.confirmText}>Aranıyor…</p>}
              {!searching && searchQuery.trim().length < 2 && (
                <p className={u.confirmText}>Aramak için en az 2 karakter yazın.</p>
              )}
              {!searching && searchQuery.trim().length >= 2 && searchResults.length === 0 && (
                <p className={u.confirmText}>Eşleşen öğrenci bulunamadı ya da adaylar başka kayıtla eşleşmiş.</p>
              )}
              {searchResults.map(stu => {
                const isCurrent = row.matched_student_id === stu.id;
                const active = selectedId === stu.id;
                const pct = scorePct(stu.score);
                return (
                  <button
                    key={stu.id}
                    type="button"
                    className={`${u.candCard} ${active ? u.candCardOn : ''}`}
                    onClick={() => setSelectedId(stu.id)}
                  >
                    <div className={u.candLeft}>
                      <WsAvatar name={stu.full_name} size={34} />
                      <div style={{ minWidth: 0 }}>
                        <div className={u.candNameRow}>
                          <span className={u.candName}>{stu.full_name}</span>
                          {isCurrent && <span className={u.pillOk}><Check size={10} /> Mevcut</span>}
                        </div>
                        <div className={u.candMeta}>
                          {[stu.okul_no && `No ${stu.okul_no}`, stu.sinif, stu.tc_kimlik_no && `TC ${stu.tc_kimlik_no}`, stu.reason]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                    </div>
                    {pct != null && <span className={u.scorePill}>%{pct}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className={`${u.modalFoot} ${row.matched_student_id ? u.modalFootBetween : ''}`}>
          {row.matched_student_id ? (
            <button
              type="button"
              className={`${w.btnDanger} ${w.btnSm}`}
              disabled={busy}
              onClick={onUnmatch}
            >
              <Trash2 size={13} />
              Eşleşmeyi kaldır
            </button>
          ) : null}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className={`${w.btn} ${w.btnSm}`} disabled={busy} onClick={onClose}>
              Vazgeç
            </button>
            <button
              type="button"
              className={`${w.btnPrimary} ${w.btnSm}`}
              disabled={!selectedId || busy || selectedId === row.matched_student_id}
              onClick={() => selectedId && onMatch(selectedId)}
            >
              {busy ? 'Kaydediliyor…' : 'Eşleştir'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
