'use client';

import { useEffect, useMemo, useState } from 'react';
import { Alert, Drawer, Empty, Spin } from 'antd';
import { CloseOutlined, UserOutlined, WarningOutlined } from '@ant-design/icons';
import { fetchTeacherScheduleGrid, type ClassScheduleGrid } from '@/lib/academic-api';
import { DayColumnsBoard } from '@/components/akademik/goruntuleme/ScheduleViewer';
import { resolveLessonDisplay } from './lessonDisplay';

type Props = {
  open: boolean;
  teacherId: number | null;
  teacherName: string;
  termId: number | null;
  hideLessonNumbers: boolean;
  onClose: () => void;
};

export default function TeacherMiniScheduleDrawer({
  open,
  teacherId,
  teacherName,
  termId,
  hideLessonNumbers,
  onClose,
}: Props) {
  const [grid, setGrid] = useState<ClassScheduleGrid | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setGrid(null);
      setError(null);
      return;
    }
    if (!teacherId || !termId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchTeacherScheduleGrid({ teacher_id: teacherId, term_id: termId })
      .then((data) => {
        if (!cancelled) setGrid(data);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Öğretmen programı yüklenemedi.');
          setGrid(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, teacherId, termId]);

  const sortedDays = useMemo(
    () => [...(grid?.days || [])].sort((a, b) => a.order - b.order),
    [grid?.days],
  );
  const totalFilled = useMemo(
    () => (grid?.cells || []).filter((c) => c.status === 'FILLED').length,
    [grid?.cells],
  );
  const privateCount = useMemo(
    () => (grid?.cells || []).filter((c) => c.kind === 'private').length,
    [grid?.cells],
  );
  const warningCount = useMemo(
    () =>
      (grid?.cells || []).filter(
        (c) => c.status === 'FILLED' && Boolean(c.schedule_warnings?.length),
      ).length,
    [grid?.cells],
  );

  return (
    <Drawer
      rootClassName="pk-portal pk-board-drawer"
      title={null}
      closable={false}
      open={open}
      onClose={onClose}
      width="min(1040px, 100vw)"
      styles={{
        wrapper: { maxWidth: '100vw' },
        body: { padding: 0, overflowX: 'hidden' },
      }}
      destroyOnHidden
    >
      <div className="pk-bd-shell">
        <header className="pk-bd-header">
          <div className="pk-bd-header-left">
            <div className="pk-bd-header-icon" aria-hidden="true">
              <UserOutlined />
            </div>
            <div className="pk-bd-header-text">
              <h2 className="pk-bd-title">{teacherName || 'Öğretmen'}</h2>
              <div className="pk-bd-summary">
                <span className="pk-bd-stat">{totalFilled} ders / hafta</span>
                {privateCount > 0 && (
                  <span className="pk-bd-stat">{privateCount} özel ders</span>
                )}
                {warningCount > 0 && (
                  <span className="pk-bd-stat is-warn">
                    <WarningOutlined /> {warningCount} uyarı
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="pk-bd-header-actions">
            <button
              type="button"
              className="pk-bd-close"
              style={{ position: 'relative', zIndex: 2 }}
              aria-label="Öğretmen programını kapat"
              onClick={() => onClose()}
            >
              <CloseOutlined />
            </button>
          </div>
        </header>

        <div className="pk-bd-body">
          {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} />}
          {loading ? (
            <div className="pk-bd-loading">
              <Spin size="large" />
            </div>
          ) : !grid || !sortedDays.length || !(grid.cells || []).some((c) => c.lesson || c.status === 'EXAM' || c.status === 'HOLIDAY') ? (
            <div className="pk-bd-card">
              <Empty description="Bu öğretmenin aktif dönemde kayıtlı dersi bulunmuyor." />
            </div>
          ) : (
            <div className="pk-bd-card" style={{ padding: 0, overflow: 'hidden' }}>
              <DayColumnsBoard
                days={sortedDays}
                cells={grid.cells || []}
                slots={grid.slots || []}
                showClassroom
                showTeacher={false}
                colorBy="classroom"
                showGenericGaps={false}
                showWarnings
                formatLessonName={(cell) =>
                  resolveLessonDisplay(
                    cell.lesson?.name || 'Ders',
                    cell.lesson?.name,
                    hideLessonNumbers,
                  )
                }
              />
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
}
