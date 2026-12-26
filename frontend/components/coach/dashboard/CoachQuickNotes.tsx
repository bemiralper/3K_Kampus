"use client";

import { useEffect, useState } from "react";
import { Check, Plus, StickyNote, Trash2 } from "lucide-react";

interface QuickNote {
  id: string;
  text: string;
  done: boolean;
}

const STORAGE_KEY = "coach-dashboard-quick-notes";

export default function CoachQuickNotes() {
  const [notes, setNotes] = useState<QuickNote[]>([]);
  const [draft, setDraft] = useState("");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setNotes(parsed);
      }
    } catch {
      /* ignore */
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
    } catch {
      /* ignore */
    }
  }, [notes, hydrated]);

  const addNote = () => {
    const clean = draft.trim();
    if (!clean) return;
    setNotes((prev) => [{ id: `${Date.now()}`, text: clean, done: false }, ...prev].slice(0, 12));
    setDraft("");
  };

  const toggleNote = (id: string) => {
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, done: !n.done } : n)));
  };

  const removeNote = (id: string) => {
    setNotes((prev) => prev.filter((n) => n.id !== id));
  };

  const openCount = notes.filter((n) => !n.done).length;

  return (
    <section className="ckp-bento-card" aria-label="Hızlı notlar">
      <div className="ckp-bento-head">
        <h3 className="ckp-bento-title">
          <StickyNote size={15} />
          <span>Hızlı Notlar</span>
        </h3>
        <span className="ckp-bento-badge">{openCount} açık</span>
      </div>

      <div className="ckp-note-form">
        <input
          type="text"
          value={draft}
          placeholder="Kendine not ekle…"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") addNote();
          }}
        />
        <button type="button" onClick={addNote} aria-label="Not ekle">
          <Plus size={15} />
        </button>
      </div>

      {notes.length === 0 ? (
        <div className="ckp-note-empty">
          Günlük hatırlatma veya hızlı öğrenci notu ekleyebilirsin.
        </div>
      ) : (
        <ul className="ckp-note-list">
          {notes.slice(0, 6).map((note) => (
            <li key={note.id} className={note.done ? "is-done" : undefined}>
              <button
                type="button"
                className="ckp-note-check"
                aria-label={note.done ? "Geri al" : "Tamamlandı"}
                onClick={() => toggleNote(note.id)}
              >
                {note.done && <Check size={11} strokeWidth={3} />}
              </button>
              <span onClick={() => toggleNote(note.id)}>{note.text}</span>
              <button
                type="button"
                className="ckp-note-del"
                aria-label="Sil"
                onClick={() => removeNote(note.id)}
              >
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
