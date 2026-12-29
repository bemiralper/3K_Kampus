'use client';

import { useEffect, useMemo, useState } from 'react';
import { Alert, Input, Modal, Switch, message } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  FilePdfOutlined,
  FileTextOutlined,
  LoadingOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import {
  downloadScheduleExportFile,
  exportSchedulePdf,
  fetchScheduleExportJson,
  type ScheduleExportFormat,
  type ScheduleExportLayout,
  type ScheduleExportScope,
  type ScheduleTeacherDisplay,
} from '@/lib/schedule-export';
import { getScheduleColorBy, type ScheduleColorBy } from '@/lib/schedule-color';
import { trIncludes } from '@/lib/text-format';
import type { ClassLessonPlanClassroom } from '@/lib/academic-api';
import './schedule-modals.css';

type Props = {
  open: boolean;
  onClose: () => void;
  termId: number | null;
  versionId: number | null;
  currentClassroomId: number | null;
  classrooms: ClassLessonPlanClassroom[];
};

const FORMAT_CARDS: {
  value: ScheduleExportFormat;
  label: string;
  hint: string;
  icon: React.ReactNode;
  cls: string;
}[] = [
  { value: 'xlsx', label: 'Excel', hint: 'Düzenlenebilir tablo', icon: <FileExcelOutlined />, cls: 'is-excel' },
  { value: 'pdf', label: 'PDF', hint: 'Baskı ve paylaşım', icon: <FilePdfOutlined />, cls: 'is-pdf' },
  { value: 'csv', label: 'CSV', hint: 'Ham veri aktarımı', icon: <FileTextOutlined />, cls: 'is-csv' },
];

export default function ScheduleExportModal({
  open,
  onClose,
  termId,
  versionId,
  currentClassroomId,
  classrooms,
}: Props) {
  const [scope, setScope] = useState<ScheduleExportScope>('current');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [classSearch, setClassSearch] = useState('');
  const [format, setFormat] = useState<ScheduleExportFormat>('xlsx');
  const [layout, setLayout] = useState<ScheduleExportLayout>('stacked');
  const [teacherDisplay, setTeacherDisplay] = useState<ScheduleTeacherDisplay>('full');
  const [colorBy, setColorBy] = useState<ScheduleColorBy>('ders');
  const [hideLessonNumbers, setHideLessonNumbers] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setScope(currentClassroomId ? 'current' : 'all');
    setSelectedIds(currentClassroomId ? [currentClassroomId] : []);
    setClassSearch('');
    setFormat('xlsx');
    setLayout('stacked');
    setTeacherDisplay('full');
    setColorBy(getScheduleColorBy());
    try {
      setHideLessonNumbers(window.localStorage.getItem('pk_hide_lesson_numbers') === '1');
    } catch {
      setHideLessonNumbers(false);
    }
  }, [open, currentClassroomId]);

  const currentClass = useMemo(
    () => classrooms.find((c) => c.id === currentClassroomId) || null,
    [classrooms, currentClassroomId],
  );

  const filteredClasses = useMemo(() => {
    const q = classSearch.trim();
    if (!q) return classrooms;
    return classrooms.filter((c) => trIncludes([c.ad, c.alan_ad].filter(Boolean).join(' '), q));
  }, [classSearch, classrooms]);

  const toggleClass = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const subtitle = useMemo(() => {
    if (scope === 'all') return `Tüm sınıflar (${classrooms.length})`;
    if (scope === 'selected') return `${selectedIds.length} sınıf seçili`;
    return currentClass?.ad || 'Sınıf seçilmedi';
  }, [classrooms.length, currentClass?.ad, scope, selectedIds.length]);

  const runExport = async () => {
    if (!termId) {
      message.warning('Önce bir dönem seçin.');
      return;
    }
    if (!versionId) {
      message.warning('Önce bir saat programı ve sınıf seçin.');
      return;
    }

    let classroom_ids: number[] | undefined;
    let all = false;
    if (scope === 'all') {
      all = true;
    } else if (scope === 'current') {
      if (!currentClassroomId) {
        message.warning('Önce bir sınıf seçin.');
        return;
      }
      classroom_ids = [currentClassroomId];
    } else {
      if (!selectedIds.length) {
        message.warning('En az bir sınıf seçin.');
        return;
      }
      classroom_ids = selectedIds;
    }

    setExporting(true);
    try {
      if (format === 'pdf') {
        try {
          await downloadScheduleExportFile({
            term_id: termId,
            version_id: versionId,
            classroom_ids,
            all,
            format: 'pdf',
            layout,
            teacher_display: teacherDisplay,
            color_by: colorBy,
            hide_lesson_numbers: hideLessonNumbers,
          });
        } catch {
          const payload = await fetchScheduleExportJson({
            term_id: termId,
            version_id: versionId,
            classroom_ids,
            all,
            teacher_display: teacherDisplay,
            hide_lesson_numbers: hideLessonNumbers,
          });
          await exportSchedulePdf(payload, {
            layout,
            colorBy,
          });
        }
      } else {
        await downloadScheduleExportFile({
          term_id: termId,
          version_id: versionId,
          classroom_ids,
          all,
          format,
          layout: format === 'xlsx' ? layout : undefined,
          teacher_display: teacherDisplay,
          color_by: format === 'xlsx' ? colorBy : undefined,
          hide_lesson_numbers: hideLessonNumbers,
        });
      }
      message.success('Program dosyası indirildi.');
      onClose();
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Dışa aktarma başarısız.', 5);
    } finally {
      setExporting(false);
    }
  };

  const formatLabel = format === 'xlsx' ? 'Excel' : format === 'pdf' ? 'PDF' : 'CSV';

  return (
    <Modal
      rootClassName="smod-modal"
      title={null}
      closable={false}
      footer={null}
      open={open}
      onCancel={() => !exporting && onClose()}
      destroyOnHidden
      centered
      width="min(560px, calc(100vw - 24px))"
    >
      <header className="smod-head">
        <div className="smod-head-left">
          <div className="smod-head-ico is-blue" aria-hidden>
            <DownloadOutlined />
          </div>
          <div className="smod-head-text">
            <h2>Programı İndir</h2>
            <p>{subtitle}</p>
          </div>
        </div>
        <button
          type="button"
          className="smod-close"
          aria-label="Kapat"
          disabled={exporting}
          onClick={onClose}
        >
          <CloseOutlined />
        </button>
      </header>

      <div className="smod-body">
        {!versionId && (
          <Alert
            type="warning"
            showIcon
            message="Aktif program bulunamadı"
            description="İndirmek için önce bir saat programı ve bağlı sınıf seçin."
          />
        )}

        <section className="smod-section">
          <span className="smod-label">Dosya Formatı</span>
          <div className="smod-format-grid" role="radiogroup" aria-label="Dosya formatı">
            {FORMAT_CARDS.map((card) => {
              const active = format === card.value;
              return (
                <button
                  key={card.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`smod-card-btn${active ? ' is-on' : ''}`}
                  onClick={() => setFormat(card.value)}
                >
                  <span className={`smod-card-ico ${card.cls}`} aria-hidden>
                    {card.icon}
                  </span>
                  <span className="smod-card-meta">
                    <strong>{card.label}</strong>
                    <span>{card.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="smod-section">
          <div className="smod-section-head">
            <span className="smod-label">Kapsam</span>
            {scope === 'selected' && (
              <span className="smod-badge">
                {selectedIds.length}/{classrooms.length}
              </span>
            )}
          </div>
          <div className="smod-seg" role="tablist" aria-label="Kapsam">
            {([
              ['current', 'Bu sınıf'],
              ['selected', 'Seçili'],
              ['all', `Tümü (${classrooms.length})`],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                role="tab"
                aria-selected={scope === val}
                className={scope === val ? 'is-on' : ''}
                onClick={() => setScope(val)}
              >
                {label}
              </button>
            ))}
          </div>

          {scope === 'selected' && (
            <div className="smod-class-box">
              <div className="smod-section-head">
                <Input
                  size="small"
                  allowClear
                  prefix={<SearchOutlined />}
                  placeholder="Sınıf ara…"
                  value={classSearch}
                  onChange={(e) => setClassSearch(e.target.value)}
                  style={{ flex: '1 1 160px' }}
                />
                <div className="smod-link-row">
                  <button
                    type="button"
                    className="smod-text-btn"
                    onClick={() => setSelectedIds(classrooms.map((c) => c.id))}
                  >
                    Tümü
                  </button>
                  <button
                    type="button"
                    className="smod-text-btn is-muted"
                    onClick={() => setSelectedIds([])}
                  >
                    Temizle
                  </button>
                </div>
              </div>
              <div className="smod-class-grid">
                {filteredClasses.map((c) => {
                  const active = selectedIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`smod-class-chip${active ? ' is-on' : ''}`}
                      aria-pressed={active}
                      onClick={() => toggleClass(c.id)}
                    >
                      <span className="smod-class-chip-text">
                        <strong>{c.ad}</strong>
                        {c.alan_ad && <small>{c.alan_ad}</small>}
                      </span>
                      <span className="smod-chip-check" aria-hidden>
                        <CheckOutlined />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <div className="smod-two-col">
          <section className="smod-section">
            <span className="smod-label">Öğretmen Adı</span>
            <div className="smod-seg" role="group" aria-label="Öğretmen gösterimi">
              {([
                ['full', 'Tam ad'],
                ['initials', 'A. Y.'],
                ['hidden', 'Gizle'],
              ] as const).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  aria-pressed={teacherDisplay === val}
                  className={teacherDisplay === val ? 'is-on' : ''}
                  onClick={() => setTeacherDisplay(val)}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>

          {format !== 'csv' && (
            <section className="smod-section">
              <span className="smod-label">Renklendirme</span>
              <div className="smod-seg" role="group" aria-label="Renklendirme">
                {([
                  ['ders', 'Ders'],
                  ['ogretmen', 'Öğretmen'],
                  ['none', 'Nötr'],
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    aria-pressed={colorBy === val}
                    className={colorBy === val ? 'is-on' : ''}
                    onClick={() => setColorBy(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>

        <section className="smod-section">
          <span className="smod-label">Sayfa Düzeni</span>
          {format === 'csv' ? (
            <p className="smod-note">
              CSV düz metin aktarımıdır; sınıflar UTF-8 (noktalı virgül ayırıcı) ile alt alta
              yazılır. Renkli çıktı için Excel veya PDF seçin.
            </p>
          ) : (
            <div className="smod-seg" role="group" aria-label="Sayfa düzeni">
              <button
                type="button"
                aria-pressed={layout === 'stacked'}
                className={layout === 'stacked' ? 'is-on' : ''}
                onClick={() => setLayout('stacked')}
              >
                Tek sayfada alt alta
              </button>
              <button
                type="button"
                aria-pressed={layout === 'per_class_sheet'}
                className={layout === 'per_class_sheet' ? 'is-on' : ''}
                onClick={() => setLayout('per_class_sheet')}
              >
                {format === 'xlsx' ? 'Her sınıfa ayrı sekme' : 'Her sınıfa ayrı sayfa'}
              </button>
            </div>
          )}
        </section>

        <div className="smod-switch-row">
          <div className="smod-switch-text">
            <strong>Ders numarası eklerini gizle</strong>
            <span>Biyoloji-1 → Biyoloji · Matematik-2 → Matematik</span>
          </div>
          <Switch
            checked={hideLessonNumbers}
            onChange={setHideLessonNumbers}
            aria-label="Çıktıda -1 / -2 eklerini gizle"
          />
        </div>
      </div>

      <footer className="smod-foot">
        <button
          type="button"
          className="smod-btn smod-btn-ghost"
          disabled={exporting}
          onClick={onClose}
        >
          Vazgeç
        </button>
        <button
          type="button"
          className="smod-btn smod-btn-primary"
          disabled={exporting || !versionId || (scope === 'selected' && selectedIds.length === 0)}
          onClick={() => void runExport()}
        >
          {exporting ? <LoadingOutlined /> : <DownloadOutlined />}
          <span>{exporting ? 'Hazırlanıyor…' : `${formatLabel} İndir`}</span>
        </button>
      </footer>
    </Modal>
  );
}
