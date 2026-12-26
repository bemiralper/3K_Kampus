'use client';

import React, { useMemo, useState } from 'react';
import { BarChart3, BookOpen, Check, ClipboardList, FileText, FolderOpen, Pin, PlayCircle, Target, Trash2, Users } from 'lucide-react';
import type { Student, SelectedContent, CartLessonGroup, ContentTaskHistory } from '../types';
import { isAutoCompletionNote } from '@/components/odev/odevCompletionHelpers';
import { parseNotesList, serializeNotesList } from '../notesList';
import { isEmptyNoteHtml } from '@/lib/note-html';
import NoteRichEditor from '@/components/odev/NoteRichEditor';
import NoteHtml from '@/components/odev/NoteHtml';
import { K3ModeBadge } from '@/components/odev/K3ModePicker';
import { k3TopicKey, type TopicK3Map } from '@/lib/k3-mode';
import '../odev-ver.css';

interface ReviewStepProps {
  student: Student;
  selectedStudents?: Student[];
  cart: SelectedContent[];
  contentNotes: Record<number, string>;
  title: string;
  notes: string;
  dueDate: string;
  priority: string;
  coachName: string;
  saving: boolean;
  taskHistory?: ContentTaskHistory;
  onTitleChange: (v: string) => void;
  onNotesChange: (v: string) => void;
  onDueDateChange: (v: string) => void;
  onPriorityChange: (v: string) => void;
  onRemove: (id: number) => void;
  onRemoveMany?: (ids: number[]) => void;
  onNoteChange: (id: number, note: string) => void;
  onSave: (status: 'PUBLISHED' | 'DRAFT', options?: { openWhatsApp?: boolean; keepPrintOpen?: boolean }) => void;
  onPrint: () => void;
  getPhotoUrl: (path?: string | null) => string | undefined;
  topicK3?: TopicK3Map;
  editingDraft?: boolean;
  /** Öğrencinin aynı anda açık/kontrol bekleyen diğer ödevleri (çakışma uyarısı). */
  openAssignments?: { id: number; studentName: string; title: string }[];
}

const NOTE_TEMPLATES = [
  'Yanlışları analiz et',
  'Süre tutarak çöz',
  'Yapamadıklarını işaretle',
  'Konu tekrarıyla başla',
];

const QUICK_DUE_OFFSETS = [5, 7, 10, 14];

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function GeneralNotesEditor({ notes, onChange }: { notes: string; onChange: (v: string) => void }) {
  const items = parseNotesList(notes);
  const [draft, setDraft] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const commit = (next: string[]) => onChange(serializeNotesList(next));

  const addNote = () => {
    if (isEmptyNoteHtml(draft)) return;
    commit([...items, draft]);
    setDraft('');
  };

  const startEdit = (index: number) => {
    setEditingIndex(index);
    setEditDraft(items[index]);
  };

  const saveEdit = () => {
    if (editingIndex === null) return;
    const next = [...items];
    if (isEmptyNoteHtml(editDraft)) next.splice(editingIndex, 1);
    else next[editingIndex] = editDraft;
    commit(next);
    setEditingIndex(null);
    setEditDraft('');
  };

  const cancelEdit = () => {
    setEditingIndex(null);
    setEditDraft('');
  };

  return (
    <div style={{ gridColumn: '1 / -1' }}>
      <label style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--text-muted)', marginBottom: 6 }}>
        Genel Not (opsiyonel)
      </label>
      {items.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
          {items.map((text, index) => (
            <div
              key={`${index}-${text.slice(0, 12)}`}
              style={{
                display: 'flex', alignItems: 'flex-start', gap: 8,
                padding: '8px 10px', borderRadius: 8,
                border: editingIndex === index ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                background: 'var(--card-bg)',
              }}
            >
              <span style={{
                minWidth: 22, height: 22, borderRadius: 999, background: 'rgba(0,97,166,0.1)',
                color: 'var(--primary)', fontSize: 11, fontWeight: 800,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}>
                {index + 1}
              </span>
              {editingIndex === index ? (
                <div style={{ flex: 1 }}>
                  <NoteRichEditor
                    value={editDraft}
                    onChange={setEditDraft}
                    autoFocus
                    compact
                    minHeight={52}
                    placeholder="Notu düzenleyin…"
                    onEscape={cancelEdit}
                  />
                </div>
              ) : (
                <div style={{ flex: 1, fontSize: 13, color: 'var(--text-color)', lineHeight: 1.45 }}>
                  <NoteHtml html={text} />
                </div>
              )}
              <div style={{ display: 'flex', gap: 4 }}>
                {editingIndex === index ? (
                  <>
                    <button
                      type="button"
                      onClick={saveEdit}
                      style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--primary)', fontWeight: 700 }}
                      title="Kaydet"
                    >
                      ✓
                    </button>
                    <button
                      type="button"
                      onClick={cancelEdit}
                      style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text-muted)' }}
                      title="Vazgeç"
                    >
                      ✕
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => startEdit(index)}
                      style={{ border: 'none', background: 'transparent', cursor: 'pointer', opacity: 0.7 }}
                      title="Düzenle"
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => {
                        const next = [...items];
                        [next[index - 1], next[index]] = [next[index], next[index - 1]];
                        commit(next);
                      }}
                      style={{ border: 'none', background: 'transparent', cursor: index === 0 ? 'default' : 'pointer', opacity: index === 0 ? 0.3 : 0.7 }}
                      title="Yukarı"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={index === items.length - 1}
                      onClick={() => {
                        const next = [...items];
                        [next[index + 1], next[index]] = [next[index], next[index + 1]];
                        commit(next);
                      }}
                      style={{ border: 'none', background: 'transparent', cursor: index === items.length - 1 ? 'default' : 'pointer', opacity: index === items.length - 1 ? 0.3 : 0.7 }}
                      title="Aşağı"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => commit(items.filter((_, i) => i !== index))}
                      style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--danger)' }}
                      title="Sil"
                    >
                      ✕
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="odev-note-add-row">
        <div style={{ flex: 1, minWidth: 0 }}>
          <NoteRichEditor
            value={draft}
            onChange={setDraft}
            placeholder="Yeni not ekle…"
            compact
            minHeight={56}
          />
        </div>
        <button
          type="button"
          onClick={addNote}
          disabled={isEmptyNoteHtml(draft)}
          style={{
            height: 36, padding: '0 14px', borderRadius: 8,
            border: isEmptyNoteHtml(draft) ? '1px solid var(--border-color)' : 'none',
            background: isEmptyNoteHtml(draft) ? 'var(--body-bg)' : 'var(--primary)',
            color: isEmptyNoteHtml(draft) ? 'var(--text-muted)' : '#fff',
            fontSize: 13, fontWeight: 700,
            cursor: isEmptyNoteHtml(draft) ? 'default' : 'pointer',
            flexShrink: 0,
          }}
        >
          Ekle
        </button>
      </div>
      <div className="ov-note-templates" role="group" aria-label="Hızlı not şablonları">
        {NOTE_TEMPLATES.map((tpl) => {
          const exists = items.some((it) => it.replace(/<[^>]+>/g, '').trim() === tpl);
          return (
            <button
              key={tpl}
              type="button"
              disabled={exists}
              className={`ov-quick-chip${exists ? ' is-used' : ''}`}
              onClick={() => {
                if (exists) return;
                onChange(serializeNotesList([...items, tpl]));
              }}
            >
              {exists ? `✓ ${tpl}` : `+ ${tpl}`}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const PRIORITY_OPTIONS = [
  { value: 'LOW', label: 'Düşük', dot: '#22c55e', color: '#16a34a', bg: 'rgba(34, 197, 94, 0.14)' },
  { value: 'MEDIUM', label: 'Orta', dot: '#f59e0b', color: '#d97706', bg: 'rgba(245, 158, 11, 0.14)' },
  { value: 'HIGH', label: 'Yüksek', dot: '#f97316', color: '#ea580c', bg: 'rgba(249, 115, 22, 0.14)' },
  { value: 'URGENT', label: 'Acil', dot: '#ef4444', color: '#dc2626', bg: 'rgba(239, 68, 68, 0.14)' },
];

export default function ReviewStep({
  student, selectedStudents = [], cart, contentNotes, title, notes, dueDate, priority, coachName,
  saving, taskHistory = {}, onTitleChange, onNotesChange, onDueDateChange, onPriorityChange, onRemove,
  onRemoveMany, onNoteChange,   onSave, onPrint, getPhotoUrl,
  topicK3 = {},
  editingDraft = false,
  openAssignments = [],
}: ReviewStepProps) {
  const [editingContentNoteId, setEditingContentNoteId] = useState<number | null>(null);
  const [failedPhotoIds, setFailedPhotoIds] = useState<Record<number, boolean>>({});
  /* ─── Cart grouped by lesson ─── */
  const cartGroups: CartLessonGroup[] = useMemo(() => {
    const map = new Map<number, CartLessonGroup>();
    cart.forEach(item => {
      if (!map.has(item.lessonId)) {
        map.set(item.lessonId, {
          lessonId: item.lessonId, lessonName: item.lessonName,
          topics: [], totalQuestions: 0, totalPages: 0,
        });
      }
      const grp = map.get(item.lessonId)!;
      grp.totalQuestions += item.questionCount || 0;
      grp.totalPages += item.pageCount || 0;
      let topicGrp = grp.topics.find(t => t.topicId === item.topicId);
      if (!topicGrp) {
        topicGrp = { topicId: item.topicId, topicName: item.topicName, items: [] };
        grp.topics.push(topicGrp);
      }
      topicGrp.items.push({ content: item, note: contentNotes[item.id] || '' });
    });
    return Array.from(map.values());
  }, [cart, contentNotes]);

  const totalQ = cart.reduce((s, c) => s + (c.questionCount || 0), 0);
  const totalP = cart.reduce((s, c) => s + (c.pageCount || 0), 0);
  const validationError =
    cart.length === 0
      ? 'Ödevde en az bir içerik olmalı.'
      : !title.trim()
        ? 'Ödev başlığı gerekli.'
        : !dueDate
          ? 'Kontrol günü seçilmeli.'
          : null;
  const canSubmit = !saving && !validationError;

  const [openLessons, setOpenLessons] = useState<Set<number>>(new Set());
  const [openTopics, setOpenTopics] = useState<Set<string>>(new Set());

  const removeMany = (ids: number[]) => {
    if (onRemoveMany) onRemoveMany(ids);
    else ids.forEach((id) => onRemove(id));
  };

  const toggleLesson = (lessonId: number) => {
    setOpenLessons(prev => {
      const next = new Set(prev);
      if (next.has(lessonId)) next.delete(lessonId);
      else next.add(lessonId);
      return next;
    });
  };

  const toggleAll = () => {
    if (openLessons.size === cartGroups.length) {
      setOpenLessons(new Set());
    } else {
      setOpenLessons(new Set(cartGroups.map(g => g.lessonId)));
    }
  };

  const getContentIcon = (type: string) => {
    if (type === 'TEST_SET') return <FileText size={14} strokeWidth={2} style={{ color: 'var(--primary)', flexShrink: 0 }} aria-hidden />;
    if (type === 'PAGE_RANGE') return <FileText size={14} strokeWidth={2} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden />;
    if (type === 'VIDEO') return <PlayCircle size={14} strokeWidth={2} style={{ color: 'var(--primary)', flexShrink: 0 }} aria-hidden />;
    if (type === 'QUOTA') return <Target size={14} strokeWidth={2} style={{ color: 'var(--primary)', flexShrink: 0 }} aria-hidden />;
    return <BookOpen size={14} strokeWidth={2} style={{ color: 'var(--primary)', flexShrink: 0 }} aria-hidden />;
  };

  const quotaMark = (item: SelectedContent) => {
    if (item.quotaKind === 'PROBLEM') {
      return { icon: '🔢', label: 'Problem', color: '#b45309', bg: 'rgba(180,83,9,0.08)', border: '#fbbf24' };
    }
    if (item.quotaKind === 'PARAGRAF') {
      return { icon: '📄', label: 'Paragraf', color: '#0369a1', bg: 'rgba(3,105,161,0.08)', border: '#38bdf8' };
    }
    return null;
  };

  return (
    <div>
      {/* Step Header (hidden in coach mode — unified top bar already shows step 3) */}
      <div className="step-header ov-step3-header">
        <div className="step-icon purple">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
          </svg>
        </div>
        <div>
          <h3>Önizleme & Gönder</h3>
          <p>Ödev detaylarını kontrol edin ve gönderin</p>
        </div>
      </div>

      <div className="odev-review-grid">
        {/* ─── LEFT: Form + Preview ─── */}
        <div>
          {/* Assignment Info Card */}
          <div style={{
            background: 'var(--card-bg)',
            borderRadius: 12,
            border: '1px solid var(--border-color)',
            padding: 20,
            marginBottom: 16,
          }}>
            <h4 style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-color)', marginBottom: 16 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <FileText size={14} strokeWidth={2.2} style={{ color: 'var(--primary)' }} aria-hidden />
                <span>Ödev Bilgileri</span>
              </span>
            </h4>

            <div className="odev-review-form-row">
              {/* Title */}
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--text-muted)', marginBottom: 4 }}>
                  Ödev Başlığı
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={e => onTitleChange(e.target.value)}
                  placeholder="Otomatik oluşturuldu..."
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    border: '1px solid var(--border-color)',
                    borderRadius: 8,
                    fontSize: 14,
                    color: 'var(--text-color)',
                    fontWeight: 600,
                    fontFamily: 'inherit',
                  }}
                />
              </div>

              {/* Coach */}
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--text-muted)', marginBottom: 4 }}>
                  Koç
                </label>
                <input
                  type="text"
                  value={coachName}
                  disabled
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    border: '1px solid var(--border-color)',
                    borderRadius: 8,
                    fontSize: 13,
                    background: 'var(--body-bg)',
                    color: 'var(--text-muted)',
                    fontFamily: 'inherit',
                  }}
                />
              </div>

              {/* Kontrol günü — varsayılan: bugünden +7 (aynı hafta günü) */}
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--text-muted)', marginBottom: 4 }}>
                  Kontrol Günü
                </label>
                <input
                  type="date"
                  value={dueDate}
                  min={(() => {
                    const n = new Date();
                    const y = n.getFullYear();
                    const m = String(n.getMonth() + 1).padStart(2, '0');
                    const d = String(n.getDate()).padStart(2, '0');
                    return `${y}-${m}-${d}`;
                  })()}
                  onChange={e => onDueDateChange(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    border: '1px solid var(--border-color)',
                    borderRadius: 8,
                    fontSize: 13,
                    color: 'var(--text-color)',
                    fontFamily: 'inherit',
                  }}
                />
                <div className="ov-quick-dates" role="group" aria-label="Hızlı kontrol günü">
                  {QUICK_DUE_OFFSETS.map((days) => {
                    const target = addDaysIso(days);
                    const active = dueDate === target;
                    return (
                      <button
                        key={days}
                        type="button"
                        className={`ov-quick-chip${active ? ' is-active' : ''}`}
                        onClick={() => onDueDateChange(target)}
                      >
                        +{days} gün
                      </button>
                    );
                  })}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 5, lineHeight: 1.35 }}>
                  Varsayılan: haftaya aynı gün. Çalışma programı ertesi gün başlar.
                </div>
              </div>

              {/* Priority */}
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--text-muted)', marginBottom: 4 }}>
                  Öncelik Seviyesi
                </label>
                <div className="ov-prio-group" role="group" aria-label="Öncelik seviyesi">
                  {PRIORITY_OPTIONS.map(opt => {
                    const active = priority === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        className={`ov-prio-btn${active ? ' is-active' : ''}`}
                        onClick={() => onPriorityChange(opt.value)}
                        style={
                          active
                            ? { borderColor: opt.dot, background: opt.bg, color: opt.color }
                            : undefined
                        }
                      >
                        <span className="ov-prio-dot" style={{ background: opt.dot }} aria-hidden />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <GeneralNotesEditor notes={notes} onChange={onNotesChange} />
            </div>
          </div>

          {/* Content Preview grouped by lesson */}
          <div style={{
            background: 'var(--card-bg)',
            borderRadius: 12,
            border: '1px solid var(--border-color)',
            overflow: 'hidden',
          }}>
            <div style={{
              padding: '14px 20px',
              borderBottom: '1px solid var(--border-color)',
              background: 'var(--body-bg)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-color)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <ClipboardList size={14} strokeWidth={2.2} style={{ color: 'var(--primary)' }} aria-hidden />
                  <span>Ödev İçerikleri</span>
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {totalQ > 0 && (
                  <span className="badge-modern success" style={{ fontSize: 11 }}>
                    {totalQ} soru
                  </span>
                )}
                {totalP > 0 && (
                  <span className="badge-modern primary" style={{ fontSize: 11 }}>
                    {totalP} sayfa
                  </span>
                )}
                <span className="badge-modern info" style={{ fontSize: 11 }}>
                  {cart.length} içerik
                </span>
                <button
                  onClick={toggleAll}
                  style={{
                    border: '1px solid var(--border-color)',
                    background: 'var(--card-bg)',
                    borderRadius: 6,
                    padding: '4px 10px',
                    fontSize: 11,
                    color: 'var(--primary)',
                    cursor: 'pointer',
                    fontWeight: 500,
                    marginLeft: 4,
                  }}
                >
                  {openLessons.size === cartGroups.length ? 'Tümünü Kapat' : 'Tümünü Aç'}
                </button>
              </div>
            </div>

            <div style={{ padding: 16 }}>
              {cartGroups.map(lesson => {
                const isOpen = openLessons.has(lesson.lessonId);
                return (
                  <div key={lesson.lessonId} style={{ marginBottom: 8 }}>
                    {/* Accordion header */}
                    <div style={{ display: 'flex', alignItems: 'stretch', gap: 6 }}>
                    <button
                      onClick={() => toggleLesson(lesson.lessonId)}
                      style={{
                        width: '100%',
                        fontSize: 13, fontWeight: 600, color: 'var(--primary)',
                        padding: '10px 12px',
                        background: isOpen ? 'rgba(0,97,166,0.1)' : 'rgba(0,97,166,0.04)',
                        borderRadius: isOpen ? '8px 8px 0 0' : 8,
                        border: '1px solid',
                        borderColor: isOpen ? 'rgba(0,97,166,0.2)' : 'transparent',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        cursor: 'pointer',
                        transition: 'all 0.2s ease',
                        fontFamily: 'inherit',
                        textAlign: 'left',
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{
                          display: 'inline-flex', transition: 'transform 0.2s ease',
                          transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                          fontSize: 12,
                        }}>▶</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <BookOpen size={14} strokeWidth={2.2} style={{ color: 'var(--primary)' }} aria-hidden />
                          <span>{lesson.lessonName}</span>
                        </span>
                        <span style={{
                          fontSize: 10, fontWeight: 400, color: 'var(--text-muted)',
                          background: 'var(--card-bg)', padding: '1px 8px',
                          borderRadius: 10,
                        }}>
                          {lesson.topics.reduce((s, t) => s + t.items.length, 0)} içerik
                        </span>
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 400 }}>
                        {lesson.totalQuestions > 0 && `${lesson.totalQuestions} soru`}
                        {lesson.totalQuestions > 0 && lesson.totalPages > 0 && ' · '}
                        {lesson.totalPages > 0 && `${lesson.totalPages} sayfa`}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ov-cart-trash"
                      title="Bu dersi çıkar"
                      aria-label="Dersi çıkar"
                      onClick={() => removeMany(lesson.topics.flatMap((t) => t.items.map((i) => i.content.id)))}
                    >
                      <Trash2 size={14} strokeWidth={2.1} aria-hidden />
                    </button>
                    </div>

                    {/* Accordion body */}
                    {isOpen && (
                      <div style={{
                        border: '1px solid rgba(0,97,166,0.15)',
                        borderTop: 'none',
                        borderRadius: '0 0 8px 8px',
                        padding: '8px 4px 4px',
                        background: 'var(--card-bg)',
                      }}>
                        {lesson.topics.map(topic => {
                          const topicKey = `${lesson.lessonId}:${topic.topicId}`;
                          const topicOpen = openTopics.has(topicKey);
                          const mark0 = quotaMark(topic.items[0]?.content);
                          const topicQuestions = topic.items.reduce((s, i) => s + (i.content.questionCount || 0), 0);
                          return (
                          <div key={topic.topicId} style={{ paddingLeft: 12, marginBottom: 8 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                              <button
                                type="button"
                                onClick={() => setOpenTopics((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(topicKey)) next.delete(topicKey);
                                  else next.add(topicKey);
                                  return next;
                                })}
                                style={{
                                  flex: 1, display: 'flex', alignItems: 'center', gap: 6,
                                  border: 'none', background: 'transparent', cursor: 'pointer',
                                  textAlign: 'left', padding: 0, fontSize: 12, fontWeight: 600,
                                  color: mark0?.color || 'var(--text-color)',
                                }}
                              >
                                <span style={{
                                  fontSize: 9, transform: topicOpen ? 'rotate(90deg)' : 'rotate(0)',
                                  transition: 'transform 0.2s',
                                }}>▶</span>
                                {mark0 ? `${mark0.icon} ` : ''}{topic.topicName}
                                {topicQuestions > 0 && (
                                  <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>
                                    {topicQuestions} soru
                                  </span>
                                )}
                                <K3ModeBadge
                                  mode={
                                    topicK3[k3TopicKey(topic.items[0]?.content.bookId || 0, topic.topicId)]?.mode
                                    || topic.items[0]?.content.k3Mode
                                  }
                                  targetMinutes={
                                    topicK3[k3TopicKey(topic.items[0]?.content.bookId || 0, topic.topicId)]?.targetMinutes
                                    ?? topic.items[0]?.content.k3TargetMinutes
                                  }
                                />
                              </button>
                              <button
                                type="button"
                                className="ov-cart-trash"
                                title="Bu konuyu çıkar"
                                aria-label="Konuyu çıkar"
                                onClick={() => removeMany(topic.items.map((i) => i.content.id))}
                              >
                                <Trash2 size={13} strokeWidth={2.1} aria-hidden />
                              </button>
                            </div>
                            {topicOpen && topic.items.map(({ content: item, note }) => {
                              const hist = taskHistory[item.contentId];
                              const isCompletion = hist && (hist.completion_status === 'PARTIAL' || hist.completion_status === 'NOT_DONE');
                              const mark = quotaMark(item);
                              const showAutoNote = isCompletion && isAutoCompletionNote(note);
                              const isEditingNote = editingContentNoteId === item.id;
                              return (
                              <div key={item.id} style={{
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: 10,
                                padding: '6px 8px',
                                borderRadius: 6,
                                marginBottom: 2,
                                background: mark ? mark.bg : isCompletion ? 'rgba(37,99,235,0.06)' : 'rgba(0,0,0,0.02)',
                                borderLeft: mark ? `3px solid ${mark.border}` : isCompletion ? '3px solid #3b82f6' : '3px solid transparent',
                              }}>
                                <span style={{ fontSize: 14 }}>{mark?.icon || getContentIcon(item.contentType)}</span>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{
                                    fontSize: 12, color: 'var(--text-color)',
                                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                                  }}>
                                    {item.contentName}
                                  </div>
                                  {isEditingNote ? (
                                    <div style={{ marginTop: 6 }}>
                                      <NoteRichEditor
                                        value={note}
                                        onChange={(html) => onNoteChange(item.id, html)}
                                        autoFocus
                                        compact
                                        minHeight={48}
                                        placeholder="Bu içerik için öğrenciye not…"
                                        onEscape={() => setEditingContentNoteId(null)}
                                      />
                                    </div>
                                  ) : note && !showAutoNote ? (
                                    <button
                                      type="button"
                                      onClick={() => setEditingContentNoteId(item.id)}
                                      style={{
                                        display: 'block', width: '100%', textAlign: 'left',
                                        border: 'none', background: 'transparent', cursor: 'pointer',
                                        fontSize: 11, color: 'var(--primary)',
                                        marginTop: 2, padding: 0,
                                      }}
                                      title="Notu düzenle"
                                    >
                                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                        <Pin size={11} strokeWidth={2.2} aria-hidden />
                                        <NoteHtml html={note} />
                                      </span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setEditingContentNoteId(item.id)}
                                      style={{
                                        border: 'none', background: 'transparent', cursor: 'pointer',
                                        fontSize: 11, color: 'var(--primary)', fontWeight: 500,
                                        marginTop: 2, padding: 0,
                                      }}
                                    >
                                      ✎ Not {isEmptyNoteHtml(note) ? 'ekle' : 'düzenle'}
                                    </button>
                                  )}
                                </div>
                                <div style={{ fontSize: 10, color: mark?.color || 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                                  {mark ? `${mark.label} · ` : ''}
                                  {item.questionCount ? `${item.questionCount}s` : ''}
                                  {item.pageCount ? `${item.questionCount ? '/' : ''}${item.pageCount}p` : ''}
                                </div>
                                <button
                                  onClick={() => onRemove(item.id)}
                                  style={{
                                    border: 'none', background: 'transparent', cursor: 'pointer',
                                    color: 'var(--danger)', fontSize: 13, opacity: 0.5,
                                  }}
                                  title="Kaldır"
                                >✕</button>
                              </div>
                              );
                            })}
                          </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* ─── RIGHT: Student Info + Actions ─── */}
        <div>
          {/* Student Card */}
          <div style={{
            background: 'var(--card-bg)',
            borderRadius: 12,
            border: '1px solid var(--border-color)',
            padding: 20,
            marginBottom: 16,
            textAlign: 'center',
          }}>
            {selectedStudents.length > 1 ? (
              /* Çoklu öğrenci gösterimi */
              <>
                <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 44, height: 44, borderRadius: 13, background: 'rgba(148,163,184,0.14)', color: 'var(--text-muted)', marginBottom: 8 }}>
                  <Users size={20} strokeWidth={2} aria-hidden />
                </div>
                <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-color)', marginBottom: 8 }}>
                  {selectedStudents.length} Öğrenci Seçili
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, textAlign: 'left' }}>
                  {selectedStudents.map(s => {
                    const photo = getPhotoUrl(s.profil_foto);
                    const showPhoto = !!photo && !failedPhotoIds[s.id];
                    return (
                    <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', background: 'var(--body-bg)', borderRadius: 8, fontSize: 13 }}>
                      {showPhoto ? (
                        <img
                          src={photo!}
                          alt={`${s.ad}`}
                          onError={() => setFailedPhotoIds((p) => ({ ...p, [s.id]: true }))}
                          style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover' }}
                        />
                      ) : (
                        <div style={{ width: 28, height: 28, borderRadius: '50%', background: '#0262a7', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, flexShrink: 0 }}>
                          {`${(s.ad || '').charAt(0)}${(s.soyad || '').charAt(0)}`}
                        </div>
                      )}
                      <span style={{ fontWeight: 500, color: 'var(--text-color)' }}>{s.ad} {s.soyad}</span>
                      {s.sinif_ad && <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 'auto' }}>{s.sinif_ad}</span>}
                    </div>
                    );
                  })}
                </div>
              </>
            ) : (
              /* Tekli öğrenci gösterimi — kompakt yatay kart */
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' }}>
                {getPhotoUrl(student.profil_foto) && !failedPhotoIds[student.id] ? (
                  <img
                    src={getPhotoUrl(student.profil_foto)!}
                    alt={`${student.ad} ${student.soyad}`}
                    onError={() => setFailedPhotoIds((p) => ({ ...p, [student.id]: true }))}
                    style={{
                      width: 46, height: 46, borderRadius: '50%',
                      objectFit: 'cover', border: '2px solid var(--border-color)',
                      flexShrink: 0,
                    }}
                  />
                ) : (
                  <div className="avatar-circle blue" style={{
                    width: 46, height: 46, fontSize: 15, flexShrink: 0,
                  }}>
                    {`${(student.ad || '').charAt(0)}${(student.soyad || '').charAt(0)}`}
                  </div>
                )}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-color)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {student.ad} {student.soyad}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    {student.sinif_ad || (student as Student & { kutuphane?: string | null }).kutuphane || 'Öğrenci'}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Summary Stats */}
          <div style={{
            background: 'var(--card-bg)',
            borderRadius: 12,
            border: '1px solid var(--border-color)',
            padding: 16,
            marginBottom: 16,
          }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-color)', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
              <BarChart3 size={14} strokeWidth={2.2} style={{ color: 'var(--primary)' }} aria-hidden />
              <span>Özet</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: totalP > 0 ? '1fr 1fr' : 'repeat(3, 1fr)', gap: 8, marginBottom: 14 }}>
              <div style={{ padding: 10, background: 'var(--body-bg)', borderRadius: 8, textAlign: 'center' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--primary)' }}>{cart.length}</div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>İçerik</div>
              </div>
              <div style={{ padding: 10, background: 'var(--body-bg)', borderRadius: 8, textAlign: 'center' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--success)' }}>{totalQ}</div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Soru</div>
              </div>
              {totalP > 0 && (
                <div style={{ padding: 10, background: 'var(--body-bg)', borderRadius: 8, textAlign: 'center' }}>
                  <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--primary)' }}>{totalP}</div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Sayfa</div>
                </div>
              )}
              <div style={{ padding: 10, background: 'var(--body-bg)', borderRadius: 8, textAlign: 'center' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--primary)' }}>{cartGroups.length}</div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Ders</div>
              </div>
            </div>

            {/* Ders - Konu Özeti */}
            <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <ClipboardList size={14} strokeWidth={2.2} style={{ color: 'var(--primary)' }} aria-hidden />
                  <span>Verilen Ödevler</span>
                </span>
              </div>
              {cartGroups.map(lesson => {
                return (
                  <div key={lesson.lessonId} style={{ marginBottom: 10 }}>
                    <div style={{
                      fontSize: 12, fontWeight: 600, color: 'var(--primary)',
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      marginBottom: 4,
                    }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <BookOpen size={13} strokeWidth={2.2} style={{ color: 'var(--primary)' }} aria-hidden />
                        <span>{lesson.lessonName}</span>
                      </span>
                      <span style={{
                        fontSize: 9, fontWeight: 500, color: 'var(--text-muted)',
                        background: 'var(--body-bg)', padding: '2px 8px', borderRadius: 8,
                      }}>
                        {lesson.totalQuestions > 0 ? `${lesson.totalQuestions} soru` : ''}
                        {lesson.totalQuestions > 0 && lesson.totalPages > 0 ? ' · ' : ''}
                        {lesson.totalPages > 0 ? `${lesson.totalPages} sayfa` : ''}
                      </span>
                    </div>
                    {lesson.topics.map(topic => {
                      const topicQ = topic.items.reduce((s, i) => s + (i.content.questionCount || 0), 0);
                      const topicP = topic.items.reduce((s, i) => s + (i.content.pageCount || 0), 0);
                      return (
                        <div key={topic.topicId} style={{
                          paddingLeft: 10, marginBottom: 3,
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        }}>
                          <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-color)', display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                            <FolderOpen size={12} strokeWidth={2} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{topic.topicName}</span>
                            <K3ModeBadge
                              mode={
                                topicK3[k3TopicKey(topic.items[0]?.content.bookId || 0, topic.topicId)]?.mode
                                || topic.items[0]?.content.k3Mode
                              }
                              targetMinutes={
                                topicK3[k3TopicKey(topic.items[0]?.content.bookId || 0, topic.topicId)]?.targetMinutes
                                ?? topic.items[0]?.content.k3TargetMinutes
                              }
                            />
                          </span>
                          <span style={{ fontSize: 10.5, color: 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                            {topicQ > 0 ? `${topicQ} soru` : ''}
                            {topicQ > 0 && topicP > 0 ? ' · ' : ''}
                            {topicP > 0 ? `${topicP} sayfa` : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {openAssignments.length > 0 && (
              <div className="ov-conflict-notice" role="status">
                <strong>Açık ödev uyarısı:</strong>{' '}
                {openAssignments.length === 1
                  ? `${openAssignments[0].studentName} · ${openAssignments[0].title} henüz kontrol edilmedi.`
                  : `${openAssignments.length} açık ödev kontrol bekliyor.`}
              </div>
            )}
            {validationError && (
              <div
                role="alert"
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  fontSize: 12,
                  fontWeight: 600,
                  color: '#b45309',
                  background: 'rgba(245, 158, 11, 0.12)',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  textAlign: 'center',
                }}
              >
                {validationError}
              </div>
            )}
            <button
              type="button"
              onClick={() => onSave('PUBLISHED', { openWhatsApp: true })}
              disabled={!canSubmit}
              className="btn-modern btn-primary ov-send-btn"
              style={{ width: '100%', justifyContent: 'center', padding: '14px 20px', opacity: canSubmit ? 1 : 0.55 }}
              title="Ödevi kaydeder, ardından veli ve öğrenciye WhatsApp PDF gönderim ekranını açar"
            >
              {saving ? (
                <><div className="spinner-small" /> Kaydediliyor...</>
              ) : (
                <>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="22" y1="2" x2="11" y2="13" />
                    <polygon points="22 2 15 22 11 13 2 9 22 2" />
                  </svg>
                  Gönder (WhatsApp PDF)
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onSave('PUBLISHED', { openWhatsApp: false })}
              disabled={!canSubmit}
              className="btn-modern btn-secondary"
              style={{ width: '100%', justifyContent: 'center', opacity: canSubmit ? 1 : 0.55 }}
              title="WhatsApp ekranını açmadan ödevi doğrudan öğrenciye atar"
            >
              <Check size={16} strokeWidth={2.3} aria-hidden />
              Sadece Ata (WhatsApp&apos;sız)
            </button>

            <button
              onClick={() => onSave('DRAFT')}
              disabled={!canSubmit}
              className="btn-modern btn-secondary"
              style={{ width: '100%', justifyContent: 'center', opacity: canSubmit ? 1 : 0.55 }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                <polyline points="17 21 17 13 7 13 7 21" />
              </svg>
              {editingDraft ? 'Taslağı Güncelle' : 'Taslak Kaydet'}
            </button>

            <button
              onClick={onPrint}
              className="btn-modern btn-secondary"
              style={{ width: '100%', justifyContent: 'center' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="6 9 6 2 18 2 18 9" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="8" />
              </svg>
              Yazdır / Önizle
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
