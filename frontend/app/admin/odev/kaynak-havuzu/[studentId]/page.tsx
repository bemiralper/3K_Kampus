"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Building2, PenLine, Plus, Send, ShoppingBag, Trash2 } from "lucide-react";
import { useKaynakPath } from "@/components/kaynak/KaynakPathProvider";
import PortalSelect from "@/components/ui/PortalSelect";
import {
  fetchStudentResourceDetail,
  patchStudentResourceAssignment,
  deleteStudentResourceAssignment,
  updatePurchaseListItemStatus,
  finishRoutineQuotaBook,
  type StudentResourceAssignment,
  type StudentResourceLesson,
  type StudentResourceDetail,
  type ActivePurchaseList,
} from "@/lib/resources-api";
import AddStudentResourceModal from "../AddStudentResourceModal";
import PurchaseListModal, { formatDifficulty, difficultyStyle } from "../PurchaseListModal";
import { BookCover } from "@/components/resources/BookCover";
import { BookContentCompleteBadge } from "@/components/resources/BookContentCompleteBadge";
import { useToast, ToastBanner } from "../Toast";
import "../kaynak-havuzu.css";

function getPhotoUrl(path?: string | null): string | undefined {
  if (!path) return undefined;
  if (path.startsWith("http")) return path;
  return path;
}

type Resource = StudentResourceAssignment;
type Lesson = StudentResourceLesson;
type StudentDetail = StudentResourceDetail;

export default function StudentResourceDetailPage() {
  const params = useParams();
  const studentId = params.studentId as string;
  const { havuzHref, isCoachMode } = useKaynakPath();
  const { toast, showToast } = useToast();

  // Data state
  const [data, setData] = useState<StudentDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Expanded lessons
  const [expandedLessons, setExpandedLessons] = useState<number[]>([]);

  // Edit modal
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingResource, setEditingResource] = useState<Resource | null>(null);
  const [editStatus, setEditStatus] = useState("");
  const [editOwnershipType, setEditOwnershipType] = useState("");
  const [editDueDate, setEditDueDate] = useState("");
  const [editProgress, setEditProgress] = useState(0);

  const [addResourceOpen, setAddResourceOpen] = useState(false);
  const [addLessonId, setAddLessonId] = useState<number | null>(null);

  // Purchase / institution list modals
  const [listModalType, setListModalType] = useState<"PURCHASE" | "INSTITUTION" | null>(null);
  const [statusUpdatingItemId, setStatusUpdatingItemId] = useState<number | null>(null);

  // Fetch student detail
  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await fetchStudentResourceDetail(studentId);
      if (result.success && result.data) {
        const lessons = Array.isArray(result.data.lessons) ? result.data.lessons : [];
        setData({ ...result.data, lessons });
        setExpandedLessons(
          lessons
            .map((l: Lesson) => l.lesson_id)
            .filter((id): id is number => typeof id === "number"),
        );
      } else {
        setData(null);
        setLoadError(
          typeof result.error === "string" && result.error.trim()
            ? result.error
            : "Öğrenci detayı yüklenemedi.",
        );
      }
    } catch (error) {
      console.error("Error fetching student detail:", error);
      setData(null);
      setLoadError("Öğrenci detayı yüklenemedi.");
    }
    setLoading(false);
  }, [studentId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Toggle lesson accordion
  const toggleLesson = (lessonId: number) => {
    setExpandedLessons(prev =>
      prev.includes(lessonId) ? prev.filter(id => id !== lessonId) : [...prev, lessonId]
    );
  };

  // Status badge styles
  const getStatusBadge = (status: string, isOverdue: boolean) => {
    if (isOverdue) return { bg: "#fee2e2", color: "#dc2626" };
    switch (status) {
      case "COMPLETED": return { bg: "#dcfce7", color: "#16a34a" };
      case "IN_PROGRESS": return { bg: "#dbeafe", color: "#2563eb" };
      case "CANCELLED": return { bg: "#f1f5f9", color: "#64748b" };
      default: return { bg: "#fef3c7", color: "#d97706" };
    }
  };

  // Ownership badge styles
  const getOwnershipBadge = (ownershipType: string) => {
    switch (ownershipType) {
      case "STUDENT_OWNED": return { bg: "#dcfce7", color: "#16a34a", icon: "", label: "Öğrencide Var" };
      case "TO_PURCHASE": return { bg: "#fef3c7", color: "#d97706", icon: "", label: "Satın Alınacak" };
      case "INSTITUTION_PROVIDED": return { bg: "#dbeafe", color: "#2563eb", icon: "", label: "Kurum Verecek" };
      default: return { bg: "#f1f5f9", color: "#64748b", icon: "❓", label: ownershipType };
    }
  };

  // Open edit modal
  const openEditModal = (resource: Resource) => {
    setEditingResource(resource);
    setEditStatus(resource.status);
    setEditOwnershipType(resource.ownership_type || "TO_PURCHASE");
    setEditDueDate(resource.due_date || "");
    setEditProgress(resource.progress_percent);
    setEditModalOpen(true);
  };

  // Save edit
  const handleSaveEdit = async () => {
    if (!editingResource) return;
    
    try {
      const result = await patchStudentResourceAssignment(editingResource.id, {
        status: editStatus,
        ownership_type: editOwnershipType,
        due_date: editDueDate || null,
        progress_percent: editProgress,
      });
      if (result.success) {
        setEditModalOpen(false);
        fetchData();
        showToast("Kaynak ataması güncellendi");
      } else {
        showToast(result.error || result.message || "Güncelleme hatası", "error");
      }
    } catch {
      showToast("Güncelleme hatası", "error");
    }
  };

  const handleFinishBook = async (resource: Resource) => {
    if (resource.status === "COMPLETED") return;
    try {
      const result = await finishRoutineQuotaBook({
        student_id: Number(studentId),
        assignment_id: resource.id,
        resource_book: resource.resource_book,
      });
      if (result.success) {
        showToast("Kitap bitti olarak işaretlendi");
        fetchData();
      } else {
        showToast(result.error || "İşlem başarısız", "error");
      }
    } catch {
      showToast("İşlem başarısız", "error");
    }
  };

  // Delete resource
  const handleDelete = async (resourceId: number) => {
    if (!confirm("Bu kaynağı silmek istediğinize emin misiniz?")) return;
    
    try {
      const result = await deleteStudentResourceAssignment(resourceId);
      if (result.success) {
        fetchData();
        showToast("Kaynak ataması kaldırıldı");
      } else {
        showToast(result.error || result.message || "Silme işlemi başarısız", "error");
      }
    } catch (error) {
      console.error("Delete error:", error);
      showToast("Silme işlemi başarısız", "error");
    }
  };

  const ownedResources = useMemo(() => (
    (data?.lessons || []).flatMap((lesson) =>
      lesson.resources
        .filter((resource) => resource.status !== "CANCELLED")
        .map((resource) => ({
          id: resource.resource_book,
          ad: resource.resource_name,
          kod: "",
          ders_id: lesson.lesson_id,
          ders_ad: lesson.lesson_name,
          book_type: resource.resource_type,
          book_type_renk: resource.resource_type_renk,
          yayinevi: resource.resource_yayinevi,
          yayin_yili: resource.resource_yayin_yili,
          zorluk_min: null,
          zorluk_max: null,
          zorluk_display: resource.difficulty_level_snapshot || null,
          toplam_sayfa: null,
          kapak_url: resource.kapak_url,
        }))
    )
  ), [data]);

  const openListPdf = (listId: number) => {
    window.open(`/api/student-resources/purchase-lists/${listId}/pdf/`, "_blank");
  };

  const handleListCreated = (listId: number) => {
    fetchData();
    openListPdf(listId);
  };

  const handleItemStatusChange = async (
    itemId: number,
    itemStatus: "RECEIVED" | "NOT_RECEIVED" | "CANCELLED",
  ) => {
    setStatusUpdatingItemId(itemId);
    try {
      const result = await updatePurchaseListItemStatus(itemId, itemStatus);
      if (result.success) {
        fetchData();
      } else {
        alert(typeof result.error === "string" ? result.error : "Durum güncellenemedi");
      }
    } catch {
      alert("Durum güncellenemedi");
    }
    setStatusUpdatingItemId(null);
  };

  if (loading) {
    return (
      <div className="kh-page">
        <div style={{ textAlign: "center", padding: "60px", color: "#64748b" }}>
          Yükleniyor...
        </div>
      </div>
    );
  }

  if (!data?.student) {
    return (
      <div className="kh-page">
        <div style={{ textAlign: "center", padding: "60px", color: "#64748b" }}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Öğrenci bulunamadı</p>
          {loadError && (
            <p style={{ margin: 0, fontSize: 14 }}>{loadError}</p>
          )}
          <Link
            href={havuzHref()}
            style={{ display: "inline-block", marginTop: 16, color: "#3b82f6" }}
          >
            ← Öğrenci listesine dön
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="kh-page">
      {/* Header */}
      <div style={{ marginBottom: "24px" }}>
        <Link href={havuzHref()} className="kh-hero-back">
          <ArrowLeft size={14} /> Öğrenci Listesi
        </Link>

        <div className="kh-hero-card">
          <div className="kh-hero-top">
            <div className="kh-hero-id">
              <div className="kh-hero-avatar">
                {data.student.profil_foto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={getPhotoUrl(data.student.profil_foto)} alt={data.student.full_name} />
                ) : (
                  <span>{(data.student.ad || "?").charAt(0)}{(data.student.soyad || "").charAt(0)}</span>
                )}
              </div>
              <div style={{ minWidth: 0 }}>
                <h1 className="kh-hero-name">{data.student.full_name}</h1>
                <p className="kh-hero-meta">
                  {data.summary.total_lessons} ders · {data.summary.total_resources} kaynak · Kaynak Havuzu
                </p>
              </div>
            </div>

            <div className="kh-hero-actions">
              <button
                type="button"
                className="kh-btn-ghost kh-hero-btn"
                onClick={() => setListModalType("PURCHASE")}
                title="Kırtasiye Listesi oluştur"
              >
                <ShoppingBag size={14} /> Kırtasiye
              </button>
              <button
                type="button"
                className="kh-btn-ghost kh-hero-btn"
                onClick={() => setListModalType("INSTITUTION")}
                title="Kurum Kaynak Listesi oluştur"
              >
                <Building2 size={14} /> Kurum
              </button>
              <button
                type="button"
                className="kh-btn-ghost kh-hero-btn"
                onClick={() => { setAddLessonId(null); setAddResourceOpen(true); }}
                title="Yeni kaynak ekle"
              >
                <Plus size={14} /> Kaynak Ekle
              </button>
              <Link
                href={
                  isCoachMode
                    ? `/coach/odev/ver?student=${studentId}&locked=1&return=${encodeURIComponent(`/coach/odev/kaynak-havuzu/${studentId}`)}`
                    : `/admin/odev/ver?student=${studentId}`
                }
                className="kh-btn-primary kh-hero-cta"
              >
                <Send size={13} /> Ödev Ver
              </Link>
            </div>
          </div>

          <div className="kh-hero-stats">
            <div className="kh-hero-stat">
              <span className="kh-hero-stat-val is-success">{data.summary.completed}</span>
              <span className="kh-hero-stat-lbl">Tamamlanan</span>
            </div>
            <div className="kh-hero-stat">
              <span className="kh-hero-stat-val is-warning">{data.summary.in_progress}</span>
              <span className="kh-hero-stat-lbl">Devam Eden</span>
            </div>
            <div className="kh-hero-stat">
              <span className={`kh-hero-stat-val${data.summary.overdue > 0 ? " is-danger" : ""}`}>{data.summary.overdue}</span>
              <span className="kh-hero-stat-lbl">Geciken</span>
            </div>
            <div className="kh-hero-stat">
              <span className="kh-hero-stat-val is-brand">%{data.summary.avg_progress}</span>
              <span className="kh-hero-stat-lbl">Ort. İlerleme</span>
            </div>

            <div className="kh-hero-progress">
              <div className="kh-hero-progress-meta">
                <span>Genel Tamamlanma</span>
                <strong>{data.summary.completed} / {data.summary.total_resources}</strong>
              </div>
              <div className="kh-progress-lg-track">
                <div
                  className="kh-progress-lg-fill"
                  style={{
                    width: `${data.summary.total_resources > 0 ? (data.summary.completed / data.summary.total_resources) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Active purchase lists with per-item status buttons */}
      {data.active_purchase_lists && data.active_purchase_lists.length > 0 && (
        <div style={{ marginBottom: "24px" }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: "#1e293b", marginBottom: 12 }}>
            Aktif Satın Alma Listeleri
          </h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {data.active_purchase_lists.map((list: ActivePurchaseList) => (
              <div
                key={list.id}
                style={{
                  background: "white",
                  borderRadius: 12,
                  boxShadow: "0 1px 3px rgba(0,0,0,0.1)",
                  overflow: "hidden",
                }}
              >
                <div style={{
                  padding: "14px 18px",
                  background: list.list_type === "PURCHASE" ? "#fffbeb" : "#eff6ff",
                  borderBottom: "1px solid #e2e8f0",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>
                      {list.title}
                    </div>
                    <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                      {list.list_type_display} · {list.items.length} bekleyen kalem
                    </div>
                  </div>
                  <button
                    onClick={() => openListPdf(list.id)}
                    style={{
                      padding: "8px 14px",
                      background: "#f1f5f9",
                      border: "none",
                      borderRadius: 8,
                      cursor: "pointer",
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    PDF
                  </button>
                </div>
                <div style={{ padding: "12px 18px" }}>
                  {list.items.map(item => (
                    <div
                      key={item.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                        padding: "10px 0",
                        borderBottom: "1px solid #f1f5f9",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                        <BookCover src={item.kapak_url} alt={item.resource_name} size="sm" />
                        <span style={{ fontWeight: 500, fontSize: 14 }}>{item.resource_name}</span>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        {(["RECEIVED", "NOT_RECEIVED", "CANCELLED"] as const).map(status => {
                          const labels = { RECEIVED: "Alındı", NOT_RECEIVED: "Alınmadı", CANCELLED: "İptal" };
                          const colors = {
                            RECEIVED: { bg: "#dcfce7", color: "#16a34a" },
                            NOT_RECEIVED: { bg: "#fee2e2", color: "#dc2626" },
                            CANCELLED: { bg: "#f1f5f9", color: "#64748b" },
                          };
                          const style = colors[status];
                          const busy = statusUpdatingItemId === item.id;
                          return (
                            <button
                              key={status}
                              disabled={busy}
                              onClick={() => handleItemStatusChange(item.id, status)}
                              style={{
                                padding: "6px 10px",
                                background: style.bg,
                                color: style.color,
                                border: "none",
                                borderRadius: 6,
                                cursor: busy ? "wait" : "pointer",
                                fontSize: 11,
                                fontWeight: 600,
                                opacity: busy ? 0.6 : 1,
                              }}
                            >
                              {labels[status]}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Assigned resources */}
      <h2 style={{ fontSize: 16, fontWeight: 700, color: "#1e293b", marginBottom: 12 }}>
        Atanan Kaynaklar
      </h2>
      {(data.lessons ?? []).length === 0 ? (
        <div style={{
          background: "white",
          padding: "60px",
          borderRadius: "12px",
          textAlign: "center",
          color: "#64748b"
        }}>
          <p style={{ marginBottom: "16px", fontSize: "16px" }}>Bu öğrenciye henüz kaynak atanmamış.</p>
          <button
            onClick={() => { setAddLessonId(null); setAddResourceOpen(true); }}
            style={{
              padding: "12px 24px",
              background: "#10b981",
              color: "white",
              border: "none",
              borderRadius: "8px",
              cursor: "pointer",
              fontWeight: 600
            }}
          >
            <Plus size={14} /> İlk Kaynağı Ekle
          </button>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {(data.lessons ?? []).map(lesson => (
            <div key={lesson.lesson_id ?? lesson.lesson_name} style={{ background: "white", borderRadius: "12px", boxShadow: "0 1px 3px rgba(0,0,0,0.1)", overflow: "hidden" }}>
              {/* Lesson Header */}
              <div
                className="kh-lesson-head"
                onClick={() => toggleLesson(lesson.lesson_id)}
                style={{
                  borderBottom: expandedLessons.includes(lesson.lesson_id) ? "1px solid var(--kh-line, #e2e8f0)" : "none"
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <span className="kh-lesson-name">{lesson.lesson_name}</span>
                  <span className="kh-lesson-count">
                    {lesson.completed}/{lesson.total}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                  {/* Mini progress */}
                  <div className="kh-mini-track">
                    <div className="kh-mini-fill" style={{
                      width: `${lesson.completion_percent}%`,
                      background: lesson.completion_percent === 100 ? "#10b981" : undefined,
                    }} />
                  </div>
                  <span className="kh-lesson-pct">{lesson.completion_percent}%</span>
                  <button
                    type="button"
                    className="kh-lesson-add-btn"
                    onClick={(e) => { e.stopPropagation(); setAddLessonId(lesson.lesson_id); setAddResourceOpen(true); }}
                  >
                    <Plus size={13} /> Ekle
                  </button>
                  <span style={{ fontSize: "13px", color: "#94a3b8" }}>
                    {expandedLessons.includes(lesson.lesson_id) ? "▼" : "▶"}
                  </span>
                </div>
              </div>

              {/* Resources */}
              {expandedLessons.includes(lesson.lesson_id) && (
                <div style={{ padding: "16px 20px" }} className="kh-table-wrap">
                  <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
                    <thead>
                      <tr style={{ borderBottom: "1px solid #e2e8f0" }}>
                        <th style={{ textAlign: "left", padding: "10px 8px", fontSize: "12px", color: "#64748b", fontWeight: 500 }}>Kaynak</th>
                        <th style={{ textAlign: "left", padding: "10px 8px", fontSize: "12px", color: "#64748b", fontWeight: 500 }}>Tür</th>
                        <th style={{ textAlign: "center", padding: "10px 8px", fontSize: "12px", color: "#64748b", fontWeight: 500 }}>Zorluk</th>
                        <th style={{ textAlign: "center", padding: "10px 8px", fontSize: "12px", color: "#64748b", fontWeight: 500 }}>Sahiplik</th>
                        <th style={{ textAlign: "center", padding: "10px 8px", fontSize: "12px", color: "#64748b", fontWeight: 500 }}>Durum</th>
                        <th style={{ textAlign: "center", padding: "10px 8px", fontSize: "12px", color: "#64748b", fontWeight: 500 }}>İlerleme</th>
                        <th style={{ textAlign: "center", padding: "10px 8px", fontSize: "12px", color: "#64748b", fontWeight: 500 }}>Son Tarih</th>
                        <th style={{ textAlign: "center", padding: "10px 8px", fontSize: "12px", color: "#64748b", fontWeight: 500 }}>İşlemler</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lesson.resources.map(resource => {
                        const statusStyle = getStatusBadge(resource.status, resource.is_overdue);
                        return (
                          <tr key={resource.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "12px 8px" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                <BookCover src={resource.kapak_url} alt={resource.resource_name} size="sm" />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 500 }}>{resource.resource_name}</div>
                                  {resource.resource_yayin_yili && (
                                    <div style={{ fontSize: "11px", color: "#94a3b8" }}>
                                      {resource.resource_yayinevi} • {resource.resource_yayin_yili}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td style={{ padding: "12px 8px" }}>
                              <span className="kh-pill is-brand">
                                {resource.resource_type}
                              </span>
                            </td>
                            <td style={{ padding: "12px 8px", textAlign: "center", fontSize: "13px" }}>
                              {resource.difficulty_level_snapshot || "-"}
                            </td>
                            <td style={{ padding: "12px 8px", textAlign: "center" }}>
                              {(() => {
                                const ownershipStyle = getOwnershipBadge(resource.ownership_type);
                                const ownCls =
                                  resource.ownership_type === "STUDENT_OWNED"
                                    ? "is-success"
                                    : resource.ownership_type === "TO_PURCHASE"
                                      ? "is-warning"
                                      : "is-brand";
                                return (
                                  <span className={`kh-pill ${ownCls}`}>
                                    {ownershipStyle.label}
                                  </span>
                                );
                              })()}
                            </td>
                            <td style={{ padding: "12px 8px", textAlign: "center" }}>
                              {(() => {
                                const stCls = resource.is_overdue
                                  ? "is-danger"
                                  : resource.status === "COMPLETED"
                                    ? "is-success"
                                    : resource.status === "IN_PROGRESS"
                                      ? "is-brand"
                                      : resource.status === "CANCELLED"
                                        ? "is-muted"
                                        : "is-warning";
                                return (
                                  <span className={`kh-pill ${stCls}`}>
                                    {resource.is_overdue ? "Gecikti" : resource.status_display}
                                  </span>
                                );
                              })()}
                            </td>
                            <td style={{ padding: "12px 8px", textAlign: "center" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "8px", justifyContent: "center" }}>
                                <div className="kh-mini-track" style={{ width: 64 }}>
                                  <div className="kh-mini-fill" style={{
                                    width: `${resource.progress_percent}%`,
                                    background: resource.progress_percent === 100 ? "#10b981" : undefined,
                                  }} />
                                </div>
                                <span style={{ fontSize: "12px", fontWeight: 500 }}>{resource.progress_percent}%</span>
                              </div>
                            </td>
                            <td style={{ padding: "12px 8px", textAlign: "center", fontSize: "12px", color: resource.is_overdue ? "#dc2626" : "#64748b" }}>
                              {resource.due_date ? new Date(resource.due_date).toLocaleDateString("tr-TR") : "-"}
                            </td>
                            <td style={{ padding: "12px 8px", textAlign: "center" }}>
                              <div style={{ display: "flex", gap: "6px", justifyContent: "center" }}>
                                {(resource.resource_type_kod === "PARAGRAF" || resource.resource_type_kod === "PROBLEM")
                                  && resource.status !== "COMPLETED" && (
                                  <button
                                    onClick={() => handleFinishBook(resource)}
                                    style={{ padding: "6px 8px", background: "#ecfdf5", border: "none", borderRadius: "4px", cursor: "pointer", fontSize: 11, fontWeight: 700 }}
                                    title="Kitabı bitir"
                                  >
                                    Bitir
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="kh-row-icon"
                                  onClick={() => openEditModal(resource)}
                                  title="Düzenle"
                                  aria-label="Düzenle"
                                >
                                  <PenLine size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="kh-row-icon is-danger"
                                  onClick={() => handleDelete(resource.id)}
                                  title="Sil"
                                  aria-label="Sil"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Edit Modal */}
      {editModalOpen && editingResource && (
        <div style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: "rgba(0,0,0,0.5)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 1000
        }}>
          <div className="kh-edit-card" role="dialog" aria-modal="true" aria-label="Kaynak Düzenle">
            <h3>Kaynak Düzenle</h3>
            <p style={{ margin: "0 0 20px", color: "#64748b", fontSize: "14px" }}>
              {editingResource.resource_name}
            </p>
            
            <div style={{ marginBottom: "16px" }}>
              <label style={{ display: "block", marginBottom: "6px", fontWeight: 500 }}>Durum</label>
              <PortalSelect
                fullWidth
                ariaLabel="Durum"
                value={editStatus}
                onChange={(val) => setEditStatus(val)}
                options={[
                  { value: 'ASSIGNED', label: 'Atandı' },
                  { value: 'IN_PROGRESS', label: 'Devam Ediyor' },
                  { value: 'COMPLETED', label: 'Tamamlandı' },
                  { value: 'CANCELLED', label: 'İptal' },
                ]}
              />
            </div>
            
            <div style={{ marginBottom: "16px" }}>
              <label style={{ display: "block", marginBottom: "6px", fontWeight: 500 }}>Sahiplik Durumu</label>
              <PortalSelect
                fullWidth
                ariaLabel="Sahiplik Durumu"
                value={editOwnershipType}
                onChange={(val) => setEditOwnershipType(val)}
                options={[
                  { value: 'STUDENT_OWNED', label: 'Öğrencide Var' },
                  { value: 'TO_PURCHASE', label: 'Satın Alınacak' },
                  { value: 'INSTITUTION_PROVIDED', label: 'Kurum Verecek' },
                ]}
              />
            </div>
            
            <div style={{ marginBottom: "16px" }}>
              <label style={{ display: "block", marginBottom: "6px", fontWeight: 500 }}>Son Tarih</label>
              <input
                type="date"
                value={editDueDate}
                onChange={(e) => setEditDueDate(e.target.value)}
                style={{ width: "100%", padding: "10px 12px", border: "1px solid #e2e8f0", borderRadius: "8px" }}
              />
            </div>
            
            <div style={{ marginBottom: "24px" }}>
              <label style={{ display: "block", marginBottom: "6px", fontWeight: 500 }}>İlerleme: {editProgress}%</label>
              <input
                type="range"
                min="0"
                max="100"
                value={editProgress}
                onChange={(e) => setEditProgress(parseInt(e.target.value))}
                style={{ width: "100%" }}
              />
            </div>
            
            <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="kh-btn-ghost"
                onClick={() => setEditModalOpen(false)}
              >
                İptal
              </button>
              <button
                type="button"
                className="kh-btn-primary"
                onClick={handleSaveEdit}
              >
                Kaydet
              </button>
            </div>
          </div>
        </div>
      )}

      <AddStudentResourceModal
        open={addResourceOpen}
        studentId={studentId}
        ownedResources={ownedResources}
        initialLessonId={addLessonId}
        onClose={() => setAddResourceOpen(false)}
        onAdded={(message, tone) => {
          showToast(message, tone);
          fetchData();
        }}
      />

      <PurchaseListModal
        open={listModalType !== null}
        listType={listModalType || "PURCHASE"}
        studentId={studentId}
        onClose={() => setListModalType(null)}
        onCreated={handleListCreated}
      />
      <ToastBanner toast={toast} />
    </div>
  );
}
