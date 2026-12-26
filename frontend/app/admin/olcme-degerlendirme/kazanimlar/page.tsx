'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardList,
  Download,
  FolderOpen,
  GripVertical,
  Link2,
  ListChecks,
  Pencil,
  Plus,
  Save,
  Target,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { curriculumApi } from '../../../../components/olcme/api';
import type { SubjectItem, TopicItem, OutcomeItem, SubOutcomeItem } from '../../../../components/olcme/types';
import { filterTopicsByQuery, codeQueryHits } from '../../../../components/olcme/outcome-search';
import { trIncludes } from '@/lib/text-format';
import styles from './kazanimlar.module.css';
import TanimlarTabs from '@/components/olcme/TanimlarTabs';
import { TanimConfirmModal } from '@/components/olcme/tanimlar/TanimlarModal';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';

/* ── Yardımcı ─────────────────────────────────────────────────────────────── */
const EXAM_TYPE_OPTIONS = [
  { value: '', label: 'Tüm Dersler' },
  { value: 'YKS_TYT', label: 'TYT' },
  { value: 'YKS_AYT', label: 'AYT' },
  { value: 'LGS', label: 'LGS' },
];

const PROGRAMS = [
  { id: 'program_2018', label: '2018 Programı' },
  { id: 'maarif', label: 'Maarif Modeli' },
] as const;

/* ═══════════════════════════════════════════════════════════════════════════ */

export default function KazanimlarPage() {
  /* ── State ── */
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [selectedSubject, setSelectedSubject] = useState<SubjectItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [examTypeFilter, setExamTypeFilter] = useState('');
  const [program, setProgram] = useState<(typeof PROGRAMS)[number]['id']>('program_2018');
  const [excelBusy, setExcelBusy] = useState(false);
  const [pickedCodes, setPickedCodes] = useState<string[] | null>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const excelDetailsRef = useRef<HTMLDetailsElement>(null);
  const layoutTopRef = useRef<HTMLDivElement>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [treeSearch, setTreeSearch] = useState('');

  // Ağaç açma/kapama durumları
  const [openTopics, setOpenTopics] = useState<Set<number>>(new Set());
  const [openOutcomes, setOpenOutcomes] = useState<Set<number>>(new Set());

  // Modal/Form state'leri
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkResult, setBulkResult] = useState<{ message: string; stats: { topics: number; outcomes: number; sub_outcomes: number } } | null>(null);

  // Yeni ders
  const [showNewSubject, setShowNewSubject] = useState(false);
  const [newSubjectForm, setNewSubjectForm] = useState({ code: '', name: '', display_name: '', exam_type_filter: 'ALL' });

  // Düzenleme
  const [editingTopic, setEditingTopic] = useState<{ id: number; code: string; name: string } | null>(null);
  const [editingOutcome, setEditingOutcome] = useState<{ id: number; topicId: number; code: string; text: string } | null>(null);
  const [editingSubOutcome, setEditingSubOutcome] = useState<{ id: number; outcomeId: number; topicId: number; code: string; text: string } | null>(null);

  // Yeni ekleme
  const [addingTopicTo, setAddingTopicTo] = useState<number | null>(null); // subject_id
  const [newTopicForm, setNewTopicForm] = useState({ code: '', name: '' });
  const [addingOutcomeTo, setAddingOutcomeTo] = useState<number | null>(null); // topic_id
  const [newOutcomeForm, setNewOutcomeForm] = useState({ code: '', text: '' });
  const [addingSubOutcomeTo, setAddingSubOutcomeTo] = useState<number | null>(null); // outcome_id
  const [newSubOutcomeForm, setNewSubOutcomeForm] = useState({ code: '', text: '' });

  // İşlem mesajı
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const detailReqRef = useRef(0);
  const [mutating, setMutating] = useState(false);

  // Drag & Drop state
  const [dragTopicId, setDragTopicId] = useState<number | null>(null);
  const [dragOverTopicId, setDragOverTopicId] = useState<number | null>(null);

  // Onay modalı state'i (window.confirm yerine)
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    run: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  /* ── Fetch ── */
  const fetchSubjects = useCallback(async () => {
    setLoading(true);
    try {
      const data = await curriculumApi.listSubjects(examTypeFilter || undefined, undefined, program);
      setSubjects(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Bir hata oluştu');
    } finally {
      setLoading(false);
    }
  }, [examTypeFilter, program]);

  const fetchSubjectDetail = useCallback(async (id: number) => {
    const reqId = ++detailReqRef.current;
    setDetailLoading(true);
    try {
      const data = await curriculumApi.getSubject(id, program);
      if (reqId !== detailReqRef.current) return;
      setSelectedSubject(data);
      // İlk açılışta ağacı kapalı tut (yüzlerce kazanım DOM'a dökülmesin).
      // Sonradan yenilemede kullanıcının açık bıraktığı konular korunur.
      setOpenTopics(prev => {
        const available = new Set((data.topics || []).map((t: TopicItem) => t.id));
        const kept = new Set([...prev].filter(id => available.has(id)));
        return kept;
      });
    } catch (e: unknown) {
      if (reqId !== detailReqRef.current) return;
      showToast(e instanceof Error ? e.message : 'Detay yüklenemedi', 'error');
    } finally {
      if (reqId === detailReqRef.current) setDetailLoading(false);
    }
  }, [program]);

  useEffect(() => { fetchSubjects(); }, [fetchSubjects]);
  useEffect(() => { setPickedCodes(null); }, [program, examTypeFilter]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (excelDetailsRef.current?.open) {
          excelDetailsRef.current.open = false;
          return;
        }
        if (showBulkModal && !bulkLoading) setShowBulkModal(false);
        else if (showNewSubject) setShowNewSubject(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (
        excelDetailsRef.current?.open
        && e.target instanceof Node
        && !excelDetailsRef.current.contains(e.target)
      ) {
        excelDetailsRef.current.open = false;
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, [showNewSubject, showBulkModal, bulkLoading]);

  const excelCodes = useMemo(() => {
    const listed = subjects.map(subject => subject.code);
    if (!pickedCodes) return listed;
    return pickedCodes.filter(code => listed.includes(code));
  }, [pickedCodes, subjects]);
  const allExcelSubjects = subjects.length > 0 && excelCodes.length === subjects.length;
  const excelScopeLabel = allExcelSubjects
    ? 'Tüm dersler'
    : excelCodes.length === 1
      ? (subjects.find(subject => subject.code === excelCodes[0])?.display_name
        || subjects.find(subject => subject.code === excelCodes[0])?.name
        || '1 ders')
      : `${excelCodes.length} ders`;
  useEffect(() => {
    if (selectedSubject?.id) fetchSubjectDetail(selectedSubject.id);
    // Sekme değişince açık dersin ağacı yenilensin. Seçim tıklaması ayrıca yükler.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [program]);

  /* ── Toast ── */
  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
  }, []);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToast({ msg, type });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4000);
  };

  /* ── Ders Oluştur ── */
  const handleCreateSubject = async () => {
    if (!newSubjectForm.code || !newSubjectForm.name || mutating) return;
    setMutating(true);
    try {
      await curriculumApi.createSubject(newSubjectForm);
      showToast('Ders başarıyla oluşturuldu');
      setShowNewSubject(false);
      setNewSubjectForm({ code: '', name: '', display_name: '', exam_type_filter: 'ALL' });
      fetchSubjects();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Ders oluşturulamadı', 'error');
    } finally {
      setMutating(false);
    }
  };

  /* ── Ders Sil ── */
  const handleDeleteSubject = (id: number, name: string) => {
    setConfirmAction({
      title: 'Dersi sil',
      description: `“${name}” dersi ve tüm kazanımları silinecek. Bu işlem geri alınamaz.`,
      confirmLabel: 'Sil',
      danger: true,
      run: async () => {
        try {
          await curriculumApi.deleteSubject(id);
          showToast('Ders silindi');
          if (selectedSubject?.id === id) {
            setSelectedSubject(null);
            setMobileDetailOpen(false);
          }
          fetchSubjects();
        } catch (e: unknown) {
          showToast(e instanceof Error ? e.message : 'Silinemedi', 'error');
        }
      },
    });
  };

  /* ── Konu CRUD ── */
  const handleAddTopic = async () => {
    if (!selectedSubject || !newTopicForm.name || mutating) return;
    setMutating(true);
    try {
      // code boşsa backend otomatik atayacak
      await curriculumApi.createTopic(selectedSubject.id, {
        code: newTopicForm.code || undefined,
        name: newTopicForm.name,
        program,
      });
      showToast('Konu eklendi');
      setAddingTopicTo(null);
      setNewTopicForm({ code: '', name: '' });
      fetchSubjectDetail(selectedSubject.id);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Konu eklenemedi', 'error');
    } finally {
      setMutating(false);
    }
  };

  const handleUpdateTopic = async () => {
    if (!selectedSubject || !editingTopic) return;
    try {
      await curriculumApi.updateTopic(selectedSubject.id, editingTopic.id, {
        code: editingTopic.code,
        name: editingTopic.name,
      });
      showToast('Konu güncellendi');
      setEditingTopic(null);
      fetchSubjectDetail(selectedSubject.id);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Güncellenemedi', 'error');
    }
  };

  const handleDeleteTopic = (topicId: number) => {
    if (!selectedSubject) return;
    const subjectId = selectedSubject.id;
    setConfirmAction({
      title: 'Konuyu sil',
      description: 'Bu konu ve bağlı tüm kazanımlar silinecek.',
      confirmLabel: 'Sil',
      danger: true,
      run: async () => {
        try {
          await curriculumApi.deleteTopic(subjectId, topicId);
          showToast('Konu silindi');
          fetchSubjectDetail(subjectId);
        } catch (e: unknown) {
          showToast(e instanceof Error ? e.message : 'Silinemedi', 'error');
        }
      },
    });
  };

  /* ── Kazanım CRUD ── */
  const handleAddOutcome = async (topicId: number) => {
    if (!selectedSubject || !newOutcomeForm.text) return;
    try {
      // code boşsa backend otomatik atayacak
      await curriculumApi.createOutcome(selectedSubject.id, topicId, {
        code: newOutcomeForm.code || undefined,
        text: newOutcomeForm.text,
      });
      showToast('Kazanım eklendi');
      setAddingOutcomeTo(null);
      setNewOutcomeForm({ code: '', text: '' });
      fetchSubjectDetail(selectedSubject.id);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Kazanım eklenemedi', 'error');
    }
  };

  const handleUpdateOutcome = async () => {
    if (!selectedSubject || !editingOutcome) return;
    try {
      await curriculumApi.updateOutcome(
        selectedSubject.id, editingOutcome.topicId, editingOutcome.id,
        { code: editingOutcome.code, text: editingOutcome.text },
      );
      showToast('Kazanım güncellendi');
      setEditingOutcome(null);
      fetchSubjectDetail(selectedSubject.id);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Güncellenemedi', 'error');
    }
  };

  const handleDeleteOutcome = (topicId: number, outcomeId: number) => {
    if (!selectedSubject) return;
    const subjectId = selectedSubject.id;
    setConfirmAction({
      title: 'Kazanımı sil',
      description: 'Bu kazanım ve bağlı alt kazanımlar silinecek.',
      confirmLabel: 'Sil',
      danger: true,
      run: async () => {
        try {
          await curriculumApi.deleteOutcome(subjectId, topicId, outcomeId);
          showToast('Kazanım silindi');
          fetchSubjectDetail(subjectId);
        } catch (e: unknown) {
          showToast(e instanceof Error ? e.message : 'Silinemedi', 'error');
        }
      },
    });
  };

  /* ── Alt Kazanım CRUD ── */
  const handleAddSubOutcome = async (topicId: number, outcomeId: number) => {
    if (!selectedSubject || !newSubOutcomeForm.text) return;
    try {
      // code boşsa backend otomatik atayacak
      await curriculumApi.createSubOutcome(selectedSubject.id, topicId, outcomeId, {
        code: newSubOutcomeForm.code || undefined,
        text: newSubOutcomeForm.text,
      });
      showToast('Alt kazanım eklendi');
      setAddingSubOutcomeTo(null);
      setNewSubOutcomeForm({ code: '', text: '' });
      fetchSubjectDetail(selectedSubject.id);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Alt kazanım eklenemedi', 'error');
    }
  };

  const handleUpdateSubOutcome = async () => {
    if (!selectedSubject || !editingSubOutcome) return;
    try {
      await curriculumApi.updateSubOutcome(
        selectedSubject.id, editingSubOutcome.topicId,
        editingSubOutcome.outcomeId, editingSubOutcome.id,
        { code: editingSubOutcome.code, text: editingSubOutcome.text },
      );
      showToast('Alt kazanım güncellendi');
      setEditingSubOutcome(null);
      fetchSubjectDetail(selectedSubject.id);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Güncellenemedi', 'error');
    }
  };

  const handleDeleteSubOutcome = (topicId: number, outcomeId: number, subId: number) => {
    if (!selectedSubject) return;
    const subjectId = selectedSubject.id;
    setConfirmAction({
      title: 'Alt kazanımı sil',
      description: 'Bu alt kazanım kalıcı olarak silinecek.',
      confirmLabel: 'Sil',
      danger: true,
      run: async () => {
        try {
          await curriculumApi.deleteSubOutcome(subjectId, topicId, outcomeId, subId);
          showToast('Alt kazanım silindi');
          fetchSubjectDetail(subjectId);
        } catch (e: unknown) {
          showToast(e instanceof Error ? e.message : 'Silinemedi', 'error');
        }
      },
    });
  };

  /* ── Toplu İçe Aktarım (metin) ── */
  const handleBulkTextImport = async () => {
    if (!selectedSubject || !bulkText.trim()) return;
    setBulkLoading(true);
    try {
      const result = await curriculumApi.bulkTextImport({
        subject_id: selectedSubject.id,
        text: bulkText,
        program,
      });
      setBulkResult(result);
      showToast(result.message);
      fetchSubjectDetail(selectedSubject.id);
      fetchSubjects();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'İçe aktarım hatası', 'error');
    } finally {
      setBulkLoading(false);
    }
  };

  /* ── Toggle ── */
  const toggleTopic = (id: number) => {
    setOpenTopics(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleOutcome = (id: number) => {
    setOpenOutcomes(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const expandAll = () => {
    if (!selectedSubject?.topics) return;
    setOpenTopics(new Set(selectedSubject.topics.map(t => t.id)));
    const allOutcomeIds = selectedSubject.topics.flatMap(t =>
      (t.outcomes || []).map(o => o.id)
    );
    setOpenOutcomes(new Set(allOutcomeIds));
  };

  const collapseAll = () => {
    setOpenTopics(new Set());
    setOpenOutcomes(new Set());
  };

  /* ── Drag & Drop — Konu Sıralama ── */
  const handleDragStart = (topicId: number) => {
    setDragTopicId(topicId);
  };

  const handleDragOver = (e: React.DragEvent, topicId: number) => {
    e.preventDefault();
    if (topicId !== dragTopicId) {
      setDragOverTopicId(topicId);
    }
  };

  const handleDragLeave = () => {
    setDragOverTopicId(null);
  };

  const handleDrop = async (targetTopicId: number) => {
    if (!selectedSubject || !dragTopicId || dragTopicId === targetTopicId) {
      setDragTopicId(null);
      setDragOverTopicId(null);
      return;
    }

    const topics = [...(selectedSubject.topics || [])];
    const fromIdx = topics.findIndex(t => t.id === dragTopicId);
    const toIdx = topics.findIndex(t => t.id === targetTopicId);
    if (fromIdx === -1 || toIdx === -1) {
      setDragTopicId(null);
      setDragOverTopicId(null);
      return;
    }

    // Sırayı değiştir
    const [moved] = topics.splice(fromIdx, 1);
    topics.splice(toIdx, 0, moved);

    // Optimistic UI update
    setSelectedSubject(prev => prev ? { ...prev, topics } : prev);
    setDragTopicId(null);
    setDragOverTopicId(null);

    // Backend'e gönder
    try {
      const newTopicIds = topics.map(t => t.id);
      const updated = await curriculumApi.reorderTopics(selectedSubject.id, newTopicIds);
      setSelectedSubject(updated);
      showToast('Konu sırası güncellendi');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : 'Sıralama hatası', 'error');
      // Hata olursa eski veriyi yeniden yükle
      fetchSubjectDetail(selectedSubject.id);
    }
  };

  const handleDragEnd = () => {
    setDragTopicId(null);
    setDragOverTopicId(null);
  };

  const treeQuery = treeSearch.trim();
  const visibleTopics = useMemo(() => {
    const topics = selectedSubject?.topics || [];
    return filterTopicsByQuery(topics, treeQuery);
  }, [selectedSubject, treeQuery]);

  useEffect(() => {
    if (!treeQuery || !selectedSubject?.topics) return;
    const nextTopics = new Set<number>();
    const nextOutcomes = new Set<number>();
    for (const topic of filterTopicsByQuery(selectedSubject.topics, treeQuery)) {
      nextTopics.add(topic.id);
      for (const o of topic.outcomes || []) {
        const outcomeHit =
          codeQueryHits(o.code, treeQuery) ||
          trIncludes(o.text, treeQuery) ||
          (o.sub_outcomes || []).some(sub =>
            codeQueryHits(sub.code, treeQuery) || trIncludes(sub.text, treeQuery),
          );
        if (outcomeHit) nextOutcomes.add(o.id);
      }
    }
    setOpenTopics(nextTopics);
    setOpenOutcomes(nextOutcomes);
  }, [treeQuery, selectedSubject]);

  /* ═══════════════════════════════════════════════════════════════════════════ */
  /*  RENDER                                                                    */
  /* ═══════════════════════════════════════════════════════════════════════════ */

  return (
    <div className={styles.container}>
      <TanimlarTabs />
      {/* Toast */}
      {toast && (
        <div className={`${styles.toast} ${styles[toast.type]}`} role={toast.type === 'error' ? 'alert' : 'status'}>
          {toast.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <h1 className={styles.title}>
            <span className={styles.titleIcon} aria-hidden="true">
              <BookOpen size={20} />
            </span>
            Konu & Kazanımlar
          </h1>
          <p className={styles.subtitle}>Ders, konu ve kazanımlar</p>
          <div className={styles.programs} role="tablist" aria-label="Müfredat programı">
            {PROGRAMS.map(item => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={program === item.id}
                className={program === item.id ? styles.programOn : styles.program}
                onClick={() => setProgram(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.headerActions}>
          <details ref={excelDetailsRef} className={styles.excelPick}>
            <summary className={styles.btnOutline}>Excel: {excelScopeLabel}</summary>
            <div className={styles.excelPickPanel}>
              <label className={styles.excelPickRow}>
                <input
                  type="checkbox"
                  checked={allExcelSubjects}
                  onChange={() => setPickedCodes(allExcelSubjects ? [] : null)}
                />
                Tüm dersler
              </label>
              {subjects.map(subject => {
                const checked = excelCodes.includes(subject.code);
                return (
                  <label key={subject.id} className={styles.excelPickRow}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = checked
                          ? excelCodes.filter(code => code !== subject.code)
                          : [...excelCodes, subject.code];
                        setPickedCodes(next.length === subjects.length ? null : next);
                      }}
                    />
                    {subject.display_name || subject.name}
                  </label>
                );
              })}
            </div>
          </details>
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            hidden
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              const label = PROGRAMS.find(item => item.id === program)?.label || 'seçili program';
              const scope = allExcelSubjects
                ? 'tüm dersler'
                : subjects
                  .filter(subject => excelCodes.includes(subject.code))
                  .map(subject => subject.display_name || subject.name)
                  .join(', ');
              const currentProgram = program;
              const currentCodes = [...excelCodes];
              const currentSubjectId = selectedSubject?.id;
              setConfirmAction({
                title: 'Excel ile güncelle',
                description: `${label} — ${scope} bu dosyayla güncellenecek. Yalnız seçilen derslerin bu programdaki konuları değişir; dosyada olup seçilmeyen dersler aynı kalır.`,
                confirmLabel: 'Güncelle',
                danger: false,
                run: async () => {
                  setExcelBusy(true);
                  try {
                    const result = await curriculumApi.importCatalog(file, 'replace', false, currentProgram, currentCodes);
                    showToast(result.message || 'Excel yüklendi');
                    await fetchSubjects();
                    if (currentSubjectId) await fetchSubjectDetail(currentSubjectId);
                  } catch (e: unknown) {
                    showToast(e instanceof Error ? e.message : 'Excel yüklenemedi', 'error');
                  } finally {
                    setExcelBusy(false);
                  }
                },
              });
            }}
          />
          <button
            type="button"
            className={styles.btnOutline}
            disabled={excelBusy || excelCodes.length === 0}
            onClick={() => excelInputRef.current?.click()}
          >
            <Upload size={14} />
            {excelBusy ? 'İşleniyor…' : 'Excel yükle'}
          </button>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={excelBusy || excelCodes.length === 0}
            onClick={async () => {
              setExcelBusy(true);
              try {
                await curriculumApi.downloadOutcomesExcel(program, excelCodes);
              } catch (e: unknown) {
                showToast(e instanceof Error ? e.message : 'Excel indirilemedi', 'error');
              } finally {
                setExcelBusy(false);
              }
            }}
          >
            <Download size={14} />
            Excel indir
          </button>
          <div className={styles.examFilterWrap}>
            <AuraSelect
              size="sm"
              value={examTypeFilter}
              ariaLabel="Sınav türü filtresi"
              options={EXAM_TYPE_OPTIONS.map(o => ({ value: o.value, label: o.label }))}
              onChange={setExamTypeFilter}
            />
          </div>
          <button type="button" className={styles.btnPrimary} onClick={() => setShowNewSubject(true)}>
            <Plus size={15} /> Yeni Ders
          </button>
        </div>
      </div>

      <div ref={layoutTopRef} className={`${styles.layout}${mobileDetailOpen && selectedSubject ? ` ${styles.layoutDetailOpen}` : ''}`}>
        {/* SOL PANEL — Ders Listesi */}
        <div className={styles.sidebar}>
          <div className={styles.sidebarHeader}>
            <h2>Dersler</h2>
            <span className={styles.badge}>{subjects.length}</span>
          </div>
          {loading ? (
            <div className={styles.loading}>Yükleniyor...</div>
          ) : error ? (
            <div className={styles.errorBox}>{error}</div>
          ) : subjects.length === 0 ? (
            <div className={styles.empty}>Henüz ders tanımlanmamış</div>
          ) : (
            <div className={styles.subjectList}>
              {subjects.map(s => (
                <div
                  key={s.id}
                  className={`${styles.subjectCard} ${selectedSubject?.id === s.id ? styles.active : ''}`}
                  onClick={() => {
                    fetchSubjectDetail(s.id);
                    setMobileDetailOpen(true);
                    if (typeof window !== 'undefined' && window.innerWidth <= 1024) {
                      window.requestAnimationFrame(() => {
                        layoutTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      });
                    }
                  }}
                >
                  <div className={styles.subjectCardHeader}>
                    <span className={styles.subjectCode}>{s.code}</span>
                    <button
                      type="button"
                      className={styles.btnDanger}
                      onClick={e => { e.stopPropagation(); handleDeleteSubject(s.id, s.name); }}
                      title="Sil"
                      aria-label={`${s.name} dersini sil`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <div className={styles.subjectName}>{s.display_name || s.name}</div>
                  <div className={styles.subjectMeta}>
                    <span className={styles.badge}>{s.topic_count} konu</span>
                    <span className={styles.badge}>{s.outcome_count} kazanım</span>
                  </div>
                  {(s.linked_sections?.length ?? 0) > 0 && (
                    <div className={styles.linkedSections}>
                      <Link2 size={12} aria-hidden="true" />
                      <span>{[...new Set(s.linked_sections?.map(ls => ls.section_name))].join(', ')}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* SAĞ PANEL — Detay & Ağaç Görünümü */}
        <div className={styles.mainPanel}>
          {!selectedSubject ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon} aria-hidden="true">
                <BookOpen size={26} />
              </div>
              <h2>Bir ders seçin</h2>
              <p>Sol panelden bir ders seçerek kazanım ağacını görüntüleyebilirsiniz.</p>
            </div>
          ) : detailLoading ? (
            <div className={styles.loading}>Kazanımlar yükleniyor...</div>
          ) : (
            <>
              {/* Ders Başlığı */}
              <div className={styles.detailHeader}>
                <div className={styles.detailHeaderLeft}>
                  <button
                    type="button"
                    className={styles.mobileBackBtn}
                    onClick={() => {
                      setMobileDetailOpen(false);
                      window.requestAnimationFrame(() => {
                        layoutTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      });
                    }}
                  >
                    <ArrowLeft size={14} />
                    Dersler
                  </button>
                  <h2 className={styles.detailTitle}>
                    {selectedSubject.display_name || selectedSubject.name}
                  </h2>
                  <div className={styles.detailStats}>
                    <span className={styles.statBadge}>
                      <FolderOpen size={13} aria-hidden="true" /> {selectedSubject.topic_count} konu
                    </span>
                    <span className={styles.statBadge}>
                      <Target size={13} aria-hidden="true" /> {selectedSubject.total_outcomes} kazanım
                    </span>
                    <span className={styles.statBadge}>
                      <ListChecks size={13} aria-hidden="true" /> {selectedSubject.total_sub_outcomes} alt kazanım
                    </span>
                  </div>
                </div>
                <div className={styles.detailActions}>
                  <input
                    className={styles.searchInput}
                    type="search"
                    placeholder="Konu veya kazanım ara…"
                    value={treeSearch}
                    onChange={e => setTreeSearch(e.target.value)}
                  />
                  <button type="button" className={styles.btnOutline} onClick={expandAll} title="Tümünü Aç">
                    <ChevronsUpDown size={14} /> Aç
                  </button>
                  <button type="button" className={styles.btnOutline} onClick={collapseAll} title="Tümünü Kapat">
                    <ChevronsDownUp size={14} /> Kapat
                  </button>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() => { setShowBulkModal(true); setBulkText(''); setBulkResult(null); }}
                  >
                    <ClipboardList size={14} /> Toplu Ekle
                  </button>
                  <button
                    type="button"
                    className={styles.btnOutline}
                    onClick={() => setAddingTopicTo(selectedSubject.id)}
                  >
                    <Plus size={14} /> Konu Ekle
                  </button>
                </div>
              </div>

              {/* Yeni Konu Ekleme Formu */}
              {addingTopicTo === selectedSubject.id && (
                <div className={styles.inlineForm}>
                  <input
                    className={styles.formInput}
                    placeholder="Otomatik numara (veya özel kod)"
                    value={newTopicForm.code}
                    onChange={e => setNewTopicForm(p => ({ ...p, code: e.target.value }))}
                  />
                  <input
                    className={styles.formInput}
                    placeholder="Konu adı"
                    value={newTopicForm.name}
                    onChange={e => setNewTopicForm(p => ({ ...p, name: e.target.value }))}
                    style={{ flex: 2 }}
                  />
                  <button type="button" className={styles.btnPrimary} onClick={handleAddTopic} disabled={mutating}>
                    {mutating ? 'Ekleniyor…' : 'Ekle'}
                  </button>
                  <button className={styles.btnOutline} onClick={() => setAddingTopicTo(null)}>İptal</button>
                </div>
              )}

              {/* Konu → Kazanım → Alt Kazanım Ağacı */}
              <div className={styles.tree}>
                {visibleTopics.map(topic => (
                  <div
                    key={topic.id}
                    className={`${styles.topicNode}${dragTopicId === topic.id ? ` ${styles.dragging}` : ''}${dragOverTopicId === topic.id ? ` ${styles.dragOver}` : ''}`}
                    draggable
                    onDragStart={() => handleDragStart(topic.id)}
                    onDragOver={(e) => handleDragOver(e, topic.id)}
                    onDragLeave={handleDragLeave}
                    onDrop={() => handleDrop(topic.id)}
                    onDragEnd={handleDragEnd}
                  >
                    {/* Konu Başlığı */}
                    <div className={styles.topicHeader} onClick={() => toggleTopic(topic.id)}>
                      <span
                        className={styles.dragHandle}
                        onMouseDown={e => e.stopPropagation()}
                        title="Sürükle"
                      >
                        <GripVertical size={14} />
                      </span>
                      <span className={styles.toggleIcon}>
                        {openTopics.has(topic.id) ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </span>
                      {editingTopic?.id === topic.id ? (
                        <div className={styles.inlineEdit} onClick={e => e.stopPropagation()}>
                          <input
                            className={styles.formInputSm}
                            value={editingTopic.code}
                            onChange={e => setEditingTopic(p => p ? { ...p, code: e.target.value } : p)}
                            placeholder="Kod"
                          />
                          <input
                            className={styles.formInputSm}
                            value={editingTopic.name}
                            onChange={e => setEditingTopic(p => p ? { ...p, name: e.target.value } : p)}
                            placeholder="Ad"
                            style={{ flex: 2 }}
                          />
                          <button type="button" className={styles.btnSmPrimary} onClick={handleUpdateTopic} aria-label="Kaydet">
                            <Save size={13} />
                          </button>
                          <button type="button" className={styles.btnSmOutline} onClick={() => setEditingTopic(null)} aria-label="İptal">
                            <X size={13} />
                          </button>
                        </div>
                      ) : (
                        <>
                          <span className={styles.topicCode}>{topic.code}</span>
                          <span className={styles.topicName}>{topic.name}</span>
                          <span className={styles.topicCount}>({topic.outcome_count || topic.outcomes?.length || 0} kazanım)</span>
                          <div className={styles.nodeActions} onClick={e => e.stopPropagation()}>
                            <button
                              type="button"
                              className={styles.btnSmOutline}
                              onClick={() => setEditingTopic({ id: topic.id, code: topic.code || '', name: topic.name })}
                              title="Düzenle"
                              aria-label="Konuyu düzenle"
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              className={styles.btnSmOutline}
                              onClick={() => {
                                setOpenTopics(prev => new Set(prev).add(topic.id));
                                setAddingOutcomeTo(topic.id);
                                setNewOutcomeForm({ code: '', text: '' });
                              }}
                              title="Kazanım Ekle"
                              aria-label="Kazanım ekle"
                            >
                              <Plus size={13} />
                            </button>
                            <button
                              type="button"
                              className={styles.btnSmDanger}
                              onClick={() => handleDeleteTopic(topic.id)}
                              title="Sil"
                              aria-label="Konuyu sil"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Konu Açıksa → Kazanımlar */}
                    {openTopics.has(topic.id) && (
                      <div className={styles.outcomeList}>
                        {/* Yeni Kazanım Ekleme */}
                        {addingOutcomeTo === topic.id && (
                          <div className={styles.inlineForm}>
                            <input
                              className={styles.formInput}
                              placeholder="Otomatik numara (veya özel kod)"
                              value={newOutcomeForm.code}
                              onChange={e => setNewOutcomeForm(p => ({ ...p, code: e.target.value }))}
                            />
                            <input
                              className={styles.formInput}
                              placeholder="Kazanım metni"
                              value={newOutcomeForm.text}
                              onChange={e => setNewOutcomeForm(p => ({ ...p, text: e.target.value }))}
                              style={{ flex: 3 }}
                            />
                            <button className={styles.btnPrimary} onClick={() => handleAddOutcome(topic.id)}>Ekle</button>
                            <button className={styles.btnOutline} onClick={() => setAddingOutcomeTo(null)}>İptal</button>
                          </div>
                        )}

                        {(topic.outcomes || []).map(outcome => (
                          <div key={outcome.id} className={styles.outcomeNode}>
                            {/* Kazanım Başlığı */}
                            <div className={styles.outcomeHeader} onClick={() => toggleOutcome(outcome.id)}>
                              <span className={styles.toggleIconSm}>
                                {openOutcomes.has(outcome.id) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                              </span>
                              {editingOutcome?.id === outcome.id ? (
                                <div className={styles.inlineEdit} onClick={e => e.stopPropagation()}>
                                  <input
                                    className={styles.formInputSm}
                                    value={editingOutcome.code}
                                    onChange={e => setEditingOutcome(p => p ? { ...p, code: e.target.value } : p)}
                                    placeholder="Kod"
                                  />
                                  <input
                                    className={styles.formInputSm}
                                    value={editingOutcome.text}
                                    onChange={e => setEditingOutcome(p => p ? { ...p, text: e.target.value } : p)}
                                    placeholder="Metin"
                                    style={{ flex: 3 }}
                                  />
                                  <button type="button" className={styles.btnSmPrimary} onClick={handleUpdateOutcome} aria-label="Kaydet">
                                    <Save size={13} />
                                  </button>
                                  <button type="button" className={styles.btnSmOutline} onClick={() => setEditingOutcome(null)} aria-label="İptal">
                                    <X size={13} />
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <span className={styles.outcomeCode}>{outcome.code}</span>
                                  <span className={styles.outcomeText}>{outcome.text}</span>
                                  <span className={styles.subCount}>
                                    ({outcome.sub_outcome_count || outcome.sub_outcomes?.length || 0})
                                  </span>
                                  <div className={styles.nodeActions} onClick={e => e.stopPropagation()}>
                                    <button
                                      type="button"
                                      className={styles.btnSmOutline}
                                      onClick={() => setEditingOutcome({
                                        id: outcome.id, topicId: topic.id,
                                        code: outcome.code, text: outcome.text,
                                      })}
                                      title="Düzenle"
                                      aria-label="Kazanımı düzenle"
                                    >
                                      <Pencil size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      className={styles.btnSmOutline}
                                      onClick={() => {
                                        setOpenTopics(prev => new Set(prev).add(topic.id));
                                        setOpenOutcomes(prev => new Set(prev).add(outcome.id));
                                        setAddingSubOutcomeTo(outcome.id);
                                        setNewSubOutcomeForm({ code: '', text: '' });
                                      }}
                                      title="Alt Kazanım Ekle"
                                      aria-label="Alt kazanım ekle"
                                    >
                                      <Plus size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      className={styles.btnSmDanger}
                                      onClick={() => handleDeleteOutcome(topic.id, outcome.id)}
                                      title="Sil"
                                      aria-label="Kazanımı sil"
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>

                            {/* Kazanım Açıksa → Alt Kazanımlar */}
                            {openOutcomes.has(outcome.id) && (
                              <div className={styles.subOutcomeList}>
                                {/* Yeni Alt Kazanım */}
                                {addingSubOutcomeTo === outcome.id && (
                                  <div className={styles.inlineForm}>
                                    <input
                                      className={styles.formInput}
                                      placeholder="Otomatik numara (veya özel kod)"
                                      value={newSubOutcomeForm.code}
                                      onChange={e => setNewSubOutcomeForm(p => ({ ...p, code: e.target.value }))}
                                    />
                                    <input
                                      className={styles.formInput}
                                      placeholder="Alt kazanım metni"
                                      value={newSubOutcomeForm.text}
                                      onChange={e => setNewSubOutcomeForm(p => ({ ...p, text: e.target.value }))}
                                      style={{ flex: 3 }}
                                    />
                                    <button className={styles.btnPrimary} onClick={() => handleAddSubOutcome(topic.id, outcome.id)}>Ekle</button>
                                    <button className={styles.btnOutline} onClick={() => setAddingSubOutcomeTo(null)}>İptal</button>
                                  </div>
                                )}

                                {(outcome.sub_outcomes || []).map(sub => (
                                  <div key={sub.id} className={styles.subOutcomeNode}>
                                    {editingSubOutcome?.id === sub.id ? (
                                      <div className={styles.inlineEdit}>
                                        <input
                                          className={styles.formInputSm}
                                          value={editingSubOutcome.code}
                                          onChange={e => setEditingSubOutcome(p => p ? { ...p, code: e.target.value } : p)}
                                          placeholder="Kod"
                                        />
                                        <input
                                          className={styles.formInputSm}
                                          value={editingSubOutcome.text}
                                          onChange={e => setEditingSubOutcome(p => p ? { ...p, text: e.target.value } : p)}
                                          placeholder="Metin"
                                          style={{ flex: 3 }}
                                        />
                                        <button type="button" className={styles.btnSmPrimary} onClick={handleUpdateSubOutcome} aria-label="Kaydet">
                                          <Save size={13} />
                                        </button>
                                        <button type="button" className={styles.btnSmOutline} onClick={() => setEditingSubOutcome(null)} aria-label="İptal">
                                          <X size={13} />
                                        </button>
                                      </div>
                                    ) : (
                                      <>
                                        <span className={styles.subOutcomeCode}>{sub.code}</span>
                                        <span className={styles.subOutcomeText}>{sub.text}</span>
                                        <div className={styles.nodeActions}>
                                          <button
                                            type="button"
                                            className={styles.btnSmOutline}
                                            onClick={() => setEditingSubOutcome({
                                              id: sub.id, outcomeId: outcome.id, topicId: topic.id,
                                              code: sub.code, text: sub.text,
                                            })}
                                            title="Düzenle"
                                            aria-label="Alt kazanımı düzenle"
                                          >
                                            <Pencil size={12} />
                                          </button>
                                          <button
                                            type="button"
                                            className={styles.btnSmDanger}
                                            onClick={() => handleDeleteSubOutcome(topic.id, outcome.id, sub.id)}
                                            title="Sil"
                                            aria-label="Alt kazanımı sil"
                                          >
                                            <Trash2 size={13} />
                                          </button>
                                        </div>
                                      </>
                                    )}
                                  </div>
                                ))}

                                {(!outcome.sub_outcomes || outcome.sub_outcomes.length === 0) && (
                                  <div className={styles.emptySubOutcome}>
                                    Alt kazanım bulunmuyor
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        ))}

                        {(!topic.outcomes || topic.outcomes.length === 0) && (
                          <div className={styles.emptyOutcome}>
                            Kazanım bulunmuyor
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {treeQuery && visibleTopics.length === 0 && (selectedSubject.topics || []).length > 0 && (
                  <div className={styles.emptyTree}>
                    <p>Aramayla eşleşen konu veya kazanım yok.</p>
                  </div>
                )}

                {(!selectedSubject.topics || selectedSubject.topics.length === 0) && (
                  <div className={styles.emptyTree}>
                    {program === 'maarif' && selectedSubject.code === 'GEOMETRI' ? (
                      <p>Maarif modelinde geometri, matematik dersinin içindedir.</p>
                    ) : program === 'maarif' && selectedSubject.code === 'INGILIZCE' ? (
                      <p>Maarif İngilizce programı CEFR düzenindedir. Bu ağaca ayrı yüklenmedi.</p>
                    ) : (
                      <>
                        <p>Bu derste bu program için konu yok.</p>
                        <p>Toplu Ekle ile kazanım yapıştırabilirsiniz.</p>
                      </>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── Yeni Ders Modal ── */}
      {showNewSubject && (
        <div className={styles.modalOverlay} onClick={() => setShowNewSubject(false)}>
          <div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-subject-title"
            onClick={e => e.stopPropagation()}
          >
            <h3 id="new-subject-title" className={styles.modalTitle}>Yeni Ders Oluştur</h3>
            <div className={styles.formGroup}>
              <label>Ders Kodu *</label>
              <input
                className={styles.formInput}
                placeholder="Ör: MAT_TYT, FIZ_AYT"
                value={newSubjectForm.code}
                onChange={e => setNewSubjectForm(p => ({ ...p, code: e.target.value }))}
              />
            </div>
            <div className={styles.formGroup}>
              <label>Ders Adı *</label>
              <input
                className={styles.formInput}
                placeholder="Ör: Matematik"
                value={newSubjectForm.name}
                onChange={e => setNewSubjectForm(p => ({ ...p, name: e.target.value }))}
              />
            </div>
            <div className={styles.formGroup}>
              <label>Görünen Ad</label>
              <input
                className={styles.formInput}
                placeholder="Ör: Matematik (TYT)"
                value={newSubjectForm.display_name}
                onChange={e => setNewSubjectForm(p => ({ ...p, display_name: e.target.value }))}
              />
            </div>
            <div className={styles.formGroup}>
              <label htmlFor="new-subj-exam-type">Sınav Türü</label>
              <AuraSelect
                id="new-subj-exam-type"
                size="sm"
                value={newSubjectForm.exam_type_filter}
                options={[
                  { value: 'ALL', label: 'Tüm Sınav Türleri' },
                  { value: 'YKS_TYT', label: 'YKS – TYT' },
                  { value: 'YKS_AYT', label: 'YKS – AYT' },
                  { value: 'LGS', label: 'LGS' },
                ]}
                onChange={val => setNewSubjectForm(p => ({ ...p, exam_type_filter: val }))}
              />
            </div>
            <div className={styles.modalFooter}>
              <button className={styles.btnOutline} onClick={() => setShowNewSubject(false)}>İptal</button>
              <button type="button" className={styles.btnPrimary} onClick={handleCreateSubject} disabled={mutating}>
                {mutating ? 'Oluşturuluyor…' : 'Oluştur'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Toplu Ekleme Modal ── */}
      {showBulkModal && selectedSubject && (
        <div className={styles.modalOverlay} onClick={() => setShowBulkModal(false)}>
          <div
            className={`${styles.modal} ${styles.modalWide}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="bulk-import-title"
            onClick={e => e.stopPropagation()}
          >
            <h3 id="bulk-import-title" className={styles.modalTitle}>
              <ClipboardList size={18} aria-hidden="true" />
              Toplu Kazanım Ekle — {selectedSubject.display_name || selectedSubject.name}
            </h3>
            <p className={styles.modalHint}>
              Her satırda bir kod ve metin yapıştırın.
            </p>
            <div className={styles.formatExample}>
              <strong>Format:</strong><br />
              <code>9.1. KONU ADI</code> → Konu<br />
              <code>9.1.1. Kazanım metni...</code> → Kazanım<br />
              <code>9.1.1.1 Alt kazanım metni...</code> → Alt Kazanım<br />
              <code>9.21.1.1 Kazanım metni...</code> → Maarif kazanımı<br />
              <code>9.21.1.1.5 Açıklama metni...</code> → Maarif açıklaması
            </div>
            <textarea
              className={styles.bulkTextarea}
              placeholder="Kazanım metnini buraya yapıştırın..."
              rows={9}
              value={bulkText}
              onChange={e => setBulkText(e.target.value)}
            />
            {bulkResult && (
              <div className={styles.bulkResult}>
                <CheckCircle2 size={15} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />
                {bulkResult.message}
                <div className={styles.bulkStats}>
                  {bulkResult.stats.topics} konu &nbsp;|&nbsp;
                  {bulkResult.stats.outcomes} kazanım &nbsp;|&nbsp;
                  {bulkResult.stats.sub_outcomes} alt kazanım
                </div>
              </div>
            )}
            <div className={styles.modalFooter}>
              <button type="button" className={styles.btnOutline} onClick={() => setShowBulkModal(false)}>
                {bulkResult ? 'Kapat' : 'İptal'}
              </button>
              {!bulkResult && (
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={handleBulkTextImport}
                  disabled={bulkLoading || !bulkText.trim()}
                >
                  <Upload size={14} />
                  {bulkLoading ? 'Yükleniyor…' : 'İçe Aktar'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      <TanimConfirmModal
        open={confirmAction !== null}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        confirmLabel={confirmAction?.confirmLabel}
        danger={confirmAction?.danger ?? true}
        loading={confirmBusy}
        onConfirm={() => {
          if (!confirmAction) return;
          setConfirmBusy(true);
          confirmAction.run()
            .finally(() => {
              setConfirmBusy(false);
              setConfirmAction(null);
            });
        }}
        onCancel={() => { if (!confirmBusy) setConfirmAction(null); }}
      />
    </div>
  );
}
