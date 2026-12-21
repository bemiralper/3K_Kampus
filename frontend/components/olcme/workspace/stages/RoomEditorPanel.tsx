'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Layers,
  Lock,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { examApi } from '../../api';
import type { DenemeSalon, ExamRoomItem, SeatingMode } from '../../types';
import { seatNumbers } from '../../roster/seating';
import PassiveSeatsField from '../../roster/PassiveSeatsField';
import DenemeSalonCatalog from '../../roster/DenemeSalonCatalog';
import w from '../theme.module.css';
import s from './roomEditor.module.css';

type EditorTab = 'exam' | 'catalog';

export default function RoomEditorPanel({
  roomDraft,
  onChangeDraft,
  salonlar,
  onChangeSalonlar,
  participantCount,
  roomStats,
  sessionName,
  sessionId,
  hasOtherSessions,
  seatingMode,
  busy,
  onSave,
  onClose,
  onError,
  onNotice,
}: {
  roomDraft: ExamRoomItem[];
  onChangeDraft: (updater: (prev: ExamRoomItem[]) => ExamRoomItem[]) => void;
  salonlar: DenemeSalon[];
  onChangeSalonlar: (next: DenemeSalon[]) => void;
  participantCount: number;
  roomStats: Map<number, { count: number; locked: number }>;
  sessionName?: string;
  sessionId: number | null;
  hasOtherSessions: boolean;
  seatingMode: SeatingMode;
  busy: boolean;
  onSave: () => void;
  onClose: () => void;
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
}) {
  const [tab, setTab] = useState<EditorTab>('exam');
  const [openPassive, setOpenPassive] = useState<Record<string, boolean>>({});
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null);
  const [savingTpl, setSavingTpl] = useState<number | null>(null);

  const totalUsable = useMemo(
    () => roomDraft.reduce((acc, rm) => acc + seatNumbers(rm).length, 0),
    [roomDraft],
  );
  const diff = totalUsable - participantCount;

  const addedNames = useMemo(
    () => new Set(roomDraft.map(rm => rm.name.trim().toLocaleLowerCase('tr')).filter(Boolean)),
    [roomDraft],
  );

  const addTemplate = (salon: DenemeSalon) => {
    const key = salon.name.trim().toLocaleLowerCase('tr');
    if (addedNames.has(key)) {
      onError(`${salon.name} zaten bu oturuma eklenmiş.`);
      return;
    }
    onChangeDraft(prev => [
      ...prev,
      {
        name: salon.name,
        capacity: salon.capacity,
        seating_mode: seatingMode,
        inactive_seats: [...(salon.inactive_seats || [])],
        exam_session_id: sessionId,
      },
    ]);
    onNotice(`${salon.name} eklendi — değişiklikleri uygulamak için Kaydet'e basın.`);
  };

  const saveAsTemplate = async (rm: ExamRoomItem, idx: number) => {
    const nextName = rm.name.trim();
    if (!nextName) {
      onError('Şablon olarak kaydetmek için önce salon adı yazın.');
      return;
    }
    setSavingTpl(idx);
    try {
      const saved = await examApi.saveDenemeSalon(nextName, Math.max(1, Number(rm.capacity) || 1), rm.inactive_seats || []);
      onChangeSalonlar(
        [...salonlar.filter(x => x.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name, 'tr')),
      );
      onNotice(`${nextName} kayıtlı şablonlara eklendi.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Şablon kaydedilemedi.');
    } finally {
      setSavingTpl(null);
    }
  };

  return (
    <div className={s.panel} role="region" aria-label="Sınav salonlarını düzenle">
      <div className={s.head}>
        <div className={s.headLeft}>
          <span className={s.title}>Sınav salonlarını düzenle</span>
          {sessionName && <span className={s.sessionBadge}>{sessionName}</span>}
          <span className={`${s.capPill} ${diff >= 0 ? s.capPillOk : s.capPillWarn}`}>
            {diff >= 0 ? <Check size={12} /> : <AlertTriangle size={12} />}
            Kullanılabilir: {totalUsable} / {participantCount}
            {diff < 0 ? ` (${Math.abs(diff)} eksik)` : diff > 0 ? ` (+${diff} boş)` : ' (tam)'}
          </span>
        </div>

        <div className={s.headActions}>
          {tab === 'exam' && (
            <>
              <button
                type="button"
                className={`${w.btn} ${w.btnSm}`}
                onClick={() =>
                  onChangeDraft(prev => [
                    ...prev,
                    { name: '', capacity: 30, seating_mode: seatingMode, inactive_seats: [], exam_session_id: sessionId },
                  ])
                }
              >
                <Plus size={13} />
                Salon ekle
              </button>
              <button
                type="button"
                className={`${w.btnPrimary} ${w.btnSm}`}
                disabled={busy}
                onClick={onSave}
              >
                <Save size={13} />
                {busy ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </>
          )}
          <button type="button" className={w.btnGhostIcon} onClick={onClose} aria-label="Kapat">
            <X size={15} />
          </button>
        </div>
      </div>

      <div className={s.tabsBar}>
        <div className={s.tabSeg} role="tablist" aria-label="Salon düzenleyici sekmeleri">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'exam'}
            className={`${s.tabBtn} ${tab === 'exam' ? s.tabBtnOn : ''}`}
            onClick={() => setTab('exam')}
          >
            <Layers size={13} />
            Bu sınavın salonları
            <span className={s.tabCount}>{roomDraft.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'catalog'}
            className={`${s.tabBtn} ${tab === 'catalog' ? s.tabBtnOn : ''}`}
            onClick={() => setTab('catalog')}
          >
            <BookmarkPlus size={13} />
            Kayıtlı şablonlar
            <span className={s.tabCount}>{salonlar.length}</span>
          </button>
        </div>

        {hasOtherSessions && tab === 'exam' && (
          <span className={s.safeNote}>Diğer oturumların salonları korunur.</span>
        )}
      </div>

      <div className={s.body}>
        {tab === 'exam' ? (
          <>
            {roomDraft.length === 0 ? (
              <div className={s.emptyState}>
                Bu oturumda henüz salon yok. Yukarıdan <strong>Salon ekle</strong> veya aşağıdan kayıtlı bir şablon seçin.
              </div>
            ) : (
              roomDraft.map((rm, idx) => {
                const key = String(rm.id ?? `new-${idx}`);
                const isOpen = Boolean(openPassive[key]);
                const usable = seatNumbers(rm).length;
                const passive = Math.max(0, (Number(rm.capacity) || 0) - usable);
                const stats = rm.id ? roomStats.get(rm.id) : undefined;
                const isConfirming = confirmRemove === idx;
                const alreadyTpl = addedNames.has(rm.name.trim().toLocaleLowerCase('tr'))
                  && salonlar.some(x => x.name.trim().toLocaleLowerCase('tr') === rm.name.trim().toLocaleLowerCase('tr'));

                return (
                  <div key={key} className={s.roomCard}>
                    <div className={s.roomTop}>
                      <div className={w.field}>
                        <label className={w.label}>Salon adı</label>
                        <input
                          className={w.input}
                          value={rm.name}
                          placeholder="Örn: 3K Vizyon"
                          onChange={e =>
                            onChangeDraft(prev => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                          }
                        />
                      </div>
                      <div className={w.field}>
                        <label className={w.label}>Kapasite</label>
                        <input
                          type="number"
                          min={1}
                          className={w.input}
                          value={rm.capacity}
                          onChange={e =>
                            onChangeDraft(prev =>
                              prev.map((x, i) => (i === idx ? { ...x, capacity: Math.max(1, Number(e.target.value) || 1) } : x)),
                            )
                          }
                        />
                      </div>
                      <div className={s.roomActions}>
                        <button
                          type="button"
                          className={`${w.btn} ${w.btnSm}`}
                          disabled={savingTpl === idx}
                          title={alreadyTpl ? 'Şablonu bu ayarlarla güncelle' : 'Kayıtlı şablonlara ekle'}
                          onClick={() => void saveAsTemplate(rm, idx)}
                        >
                          <BookmarkPlus size={13} />
                          {savingTpl === idx ? '…' : alreadyTpl ? 'Şablonu güncelle' : 'Şablona kaydet'}
                        </button>
                        <button
                          type="button"
                          className={w.btnGhostIcon}
                          aria-label={`${rm.name || 'Salonu'} çıkar`}
                          onClick={() => {
                            if (stats && stats.count > 0) setConfirmRemove(idx);
                            else onChangeDraft(prev => prev.filter((_, i) => i !== idx));
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {isConfirming && stats && (
                      <div className={s.removeWarn} role="alert">
                        <span>
                          Bu salonda <strong>{stats.count} öğrenci</strong> oturuyor
                          {stats.locked > 0 ? ` (${stats.locked} kilitli)` : ''}. Çıkarırsanız salonsuz kalacaklar.
                        </span>
                        <div className={w.confirmBar}>
                          <button
                            type="button"
                            className={w.confirmYes}
                            onClick={() => {
                              setConfirmRemove(null);
                              onChangeDraft(prev => prev.filter((_, i) => i !== idx));
                            }}
                          >
                            Çıkar
                          </button>
                          <button type="button" className={w.confirmNo} onClick={() => setConfirmRemove(null)}>
                            İptal
                          </button>
                        </div>
                      </div>
                    )}

                    <div className={s.roomMetaBar}>
                      <div className={s.roomMetaLeft}>
                        <span className={`${s.metaPill} ${s.metaPillBlue}`}>{usable} kullanılabilir</span>
                        {passive > 0 && <span className={s.metaPill}>{passive} pasif</span>}
                        {stats && stats.count > 0 && (
                          <span className={s.metaPill}>{stats.count} öğrenci oturuyor</span>
                        )}
                        {stats && stats.locked > 0 && (
                          <span className={`${s.metaPill} ${s.metaPillWarn}`}>
                            <Lock size={9.5} />
                            {stats.locked} kilitli
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className={s.passiveToggle}
                        onClick={() => setOpenPassive(prev => ({ ...prev, [key]: !prev[key] }))}
                      >
                        Pasif sıraları düzenle
                        {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      </button>
                    </div>

                    {isOpen && (
                      <div className={s.passiveWrap}>
                        <PassiveSeatsField
                          room={rm}
                          onChange={next =>
                            onChangeDraft(prev => prev.map((x, i) => (i === idx ? { ...x, inactive_seats: next } : x)))
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {salonlar.length > 0 && (
              <div className={s.quickTemplates}>
                <span className={s.tplLabel}>Şablondan hızlı ekle</span>
                <div className={s.tplList}>
                  {salonlar.map(salon => {
                    const isAdded = addedNames.has(salon.name.trim().toLocaleLowerCase('tr'));
                    return (
                      <button
                        key={salon.id}
                        type="button"
                        className={s.tplChip}
                        disabled={isAdded}
                        onClick={() => addTemplate(salon)}
                      >
                        {isAdded ? <Check size={12} /> : <Plus size={12} />}
                        {salon.name} ({salon.capacity})
                        {isAdded ? ' · Eklendi' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : (
          <DenemeSalonCatalog
            salonlar={salonlar}
            addedNames={addedNames}
            onAddToExam={addTemplate}
            onChange={onChangeSalonlar}
            onError={onError}
            onNotice={onNotice}
          />
        )}
      </div>
    </div>
  );
}
