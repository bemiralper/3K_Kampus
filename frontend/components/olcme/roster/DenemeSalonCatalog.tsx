'use client';

import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Plus, Save, Trash2 } from 'lucide-react';
import { examApi } from '../api';
import type { DenemeSalon } from '../types';
import { parseInactiveSeats } from './seating';
import PassiveSeatsField from './PassiveSeatsField';
import s from './deneme-salon-catalog.module.css';

function SalonRow({
  salon,
  alreadyAdded,
  onAddToExam,
  onSaved,
  onDeleted,
  onError,
  onNotice,
}: {
  salon: DenemeSalon;
  alreadyAdded: boolean;
  onAddToExam?: (salon: DenemeSalon) => void;
  onSaved: (row: DenemeSalon) => void;
  onDeleted: (id: number) => void;
  onError: (message: string) => void;
  onNotice?: (message: string) => void;
}) {
  const [name, setName] = useState(salon.name);
  const [capacity, setCapacity] = useState(String(salon.capacity));
  const [inactiveSeats, setInactiveSeats] = useState<number[]>(salon.inactive_seats || []);
  const [openPassive, setOpenPassive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);

  const capNum = Math.max(1, Number(capacity) || 1);
  const passiveCount = inactiveSeats.filter(n => n >= 1 && n <= capNum).length;
  const usableCount = Math.max(0, capNum - passiveCount);

  const dirty =
    name.trim() !== salon.name
    || capNum !== salon.capacity
    || JSON.stringify([...inactiveSeats].sort((a, b) => a - b))
      !== JSON.stringify([...(salon.inactive_seats || [])].sort((a, b) => a - b));

  const save = async () => {
    const nextName = name.trim();
    if (!nextName) {
      onError('Salon adı yazın.');
      return;
    }
    setBusy('save');
    try {
      const saved = await examApi.updateDenemeSalon(salon.id, nextName, capNum, inactiveSeats);
      setInactiveSeats(saved.inactive_seats || []);
      onSaved(saved);
      onNotice?.(`${nextName} şablonu güncellendi.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Salon güncellenemedi.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('delete');
    setConfirmDelete(false);
    try {
      await examApi.deleteDenemeSalon(salon.id);
      onDeleted(salon.id);
      onNotice?.(`${salon.name} şablonlardan silindi.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Salon silinemedi.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={s.card}>
      <div className={s.row}>
        <label className={s.field}>
          <span className={s.label}>Şablon adı</span>
          <input className={s.input} aria-label="Salon adı" value={name} onChange={e => setName(e.target.value)} />
        </label>
        <label className={s.field}>
          <span className={s.label}>Kapasite</span>
          <input
            className={s.input}
            aria-label="Kapasite"
            type="number"
            min={1}
            inputMode="numeric"
            value={capacity}
            onChange={e => setCapacity(e.target.value)}
          />
        </label>
        <div className={s.actions}>
          {onAddToExam && (
            <button
              type="button"
              className={`${s.btn} ${alreadyAdded ? '' : s.btnSoft}`}
              disabled={busy != null || alreadyAdded}
              onClick={() => onAddToExam({ ...salon, name: name.trim() || salon.name, capacity: capNum, inactive_seats: inactiveSeats })}
            >
              {alreadyAdded ? <Check size={13} /> : <Plus size={13} />}
              {alreadyAdded ? 'Eklendi' : 'Sınava ekle'}
            </button>
          )}
          <button
            type="button"
            className={`${s.btn} ${dirty ? s.btnPrimary : ''}`}
            disabled={busy != null}
            onClick={save}
          >
            <Save size={13} />
            {busy === 'save' ? '…' : 'Kaydet'}
          </button>
          {confirmDelete ? (
            <div className={s.confirmBar}>
              <button type="button" className={s.confirmYes} disabled={busy != null} onClick={remove}>
                Sil
              </button>
              <button type="button" className={s.confirmNo} onClick={() => setConfirmDelete(false)}>
                İptal
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={`${s.btn} ${s.btnIcon}`}
              aria-label={`${salon.name} şablonunu sil`}
              disabled={busy != null}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      <div className={s.metaBar}>
        <div className={s.metaLeft}>
          <span>{usableCount} kullanılabilir sıra</span>
          {passiveCount > 0 && <span>· {passiveCount} pasif</span>}
          {alreadyAdded && (
            <span className={s.badgeAdded}>
              <Check size={11} />
              Bu oturumda
            </span>
          )}
        </div>
        <button
          type="button"
          className={s.passiveToggle}
          onClick={() => setOpenPassive(v => !v)}
        >
          Pasif sıralar {openPassive ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      </div>

      {openPassive && (
        <div className={s.passivePanel}>
          <PassiveSeatsField
            room={{ capacity: capNum, inactive_seats: inactiveSeats }}
            onChange={setInactiveSeats}
          />
        </div>
      )}
    </div>
  );
}

function NewSalon({
  onCreated,
  onError,
  onNotice,
}: {
  onCreated: (row: DenemeSalon) => void;
  onError: (message: string) => void;
  onNotice?: (message: string) => void;
}) {
  const [name, setName] = useState('');
  const [capacity, setCapacity] = useState('30');
  const [passiveText, setPassiveText] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const nextName = name.trim();
    if (!nextName) {
      onError('Salon adı yazın.');
      return;
    }
    setBusy(true);
    try {
      const saved = await examApi.saveDenemeSalon(
        nextName,
        Math.max(1, Number(capacity) || 1),
        parseInactiveSeats(passiveText),
      );
      setName('');
      setCapacity('30');
      setPassiveText('');
      onCreated(saved);
      onNotice?.(`${nextName} şablonlara eklendi.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Salon kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${s.card} ${s.newCard}`}>
      <div className={s.row}>
        <label className={s.field}>
          <span className={s.label}>Yeni şablon adı</span>
          <input
            className={s.input}
            aria-label="Yeni salon adı"
            placeholder="Örn: Zemin Kat B"
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void save(); } }}
          />
        </label>
        <label className={s.field}>
          <span className={s.label}>Kapasite</span>
          <input
            className={s.input}
            aria-label="Yeni salon kapasitesi"
            type="number"
            min={1}
            inputMode="numeric"
            value={capacity}
            onChange={e => setCapacity(e.target.value)}
          />
        </label>
        <div className={s.actions}>
          <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy} onClick={save}>
            <Plus size={13} />
            {busy ? '…' : 'Şablon oluştur'}
          </button>
        </div>
      </div>
      <label className={s.field}>
        <span className={s.label}>Pasif sıralar (isteğe bağlı)</span>
        <input
          className={s.input}
          aria-label="Yeni salon pasif sıralar"
          value={passiveText}
          placeholder="Örn: 5, 12, 18-20"
          onChange={e => setPassiveText(e.target.value)}
        />
      </label>
    </div>
  );
}

export default function DenemeSalonCatalog({
  salonlar,
  addedNames,
  onAddToExam,
  onChange,
  onError,
  onNotice,
}: {
  salonlar: DenemeSalon[];
  addedNames?: Set<string>;
  onAddToExam?: (salon: DenemeSalon) => void;
  onChange: (next: DenemeSalon[]) => void;
  onError: (message: string) => void;
  onNotice?: (message: string) => void;
}) {
  const sortIn = (row: DenemeSalon) => onChange(
    [...salonlar.filter(x => x.id !== row.id), row].sort((a, b) => a.name.localeCompare(b.name, 'tr')),
  );
  return (
    <div className={s.catalog}>
      <p className={s.hint}>
        Şablonlar tüm sınavlarda tekrar kullanılabilir. Silme işlemi yalnızca bu listeyi etkiler; eski sınavlar korunur.
      </p>
      <NewSalon onCreated={sortIn} onError={onError} onNotice={onNotice} />
      {salonlar.map(salon => (
        <SalonRow
          key={salon.id}
          salon={salon}
          alreadyAdded={Boolean(addedNames?.has(salon.name.trim().toLocaleLowerCase('tr')))}
          onAddToExam={onAddToExam}
          onError={onError}
          onNotice={onNotice}
          onSaved={sortIn}
          onDeleted={id => onChange(salonlar.filter(x => x.id !== id))}
        />
      ))}
    </div>
  );
}
