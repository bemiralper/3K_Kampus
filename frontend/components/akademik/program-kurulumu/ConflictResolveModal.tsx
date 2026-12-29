'use client';

import { Modal } from 'antd';
import {
  CloseOutlined,
  LoadingOutlined,
  LockOutlined,
  SwapOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { TeacherConflictItem } from '@/lib/academic-api';
import '@/components/akademik/ders-programi/schedule-modals.css';

export type PendingConflictResolution = {
  kind: 'place' | 'swap';
  lessonLabel: string;
  teacherId: number | null;
  teacherName: string;
  targetLabel: string;
  conflicts: TeacherConflictItem[];
  planId?: number;
  targetCellId: number;
  sourceCellId?: number;
};

type Props = {
  pending: PendingConflictResolution | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
  onViewTeacher: (teacher: { id: number; name: string }) => void;
};

export default function ConflictResolveModal({
  pending,
  submitting,
  onClose,
  onConfirm,
  onViewTeacher,
}: Props) {
  const conflicts = pending?.conflicts || [];
  const hasLockedConflict = conflicts.some((c) => c.is_locked);

  return (
    <Modal
      rootClassName="smod-modal"
      title={null}
      closable={false}
      footer={null}
      open={Boolean(pending)}
      onCancel={() => !submitting && onClose()}
      destroyOnHidden
      centered
      width="min(520px, calc(100vw - 24px))"
    >
      {pending && (
        <>
          <header className="smod-head">
            <div className="smod-head-left">
              <div className="smod-head-ico is-amber" aria-hidden>
                <SwapOutlined />
              </div>
              <div className="smod-head-text">
                <h2>Öğretmen Çakışması</h2>
                <p>
                  {pending.teacherName || 'Öğretmen'} · {pending.targetLabel}
                </p>
              </div>
            </div>
            <button
              type="button"
              className="smod-close"
              aria-label="Kapat"
              disabled={submitting}
              onClick={onClose}
            >
              <CloseOutlined />
            </button>
          </header>

          <div className="smod-body">
            <section className="smod-section">
              <span className="smod-label">
                Bu Saatteki Mevcut Ders{conflicts.length > 1 ? 'ler' : ''}
              </span>
              <div className="smod-conflict-list">
                {conflicts.map((c) => (
                  <div
                    key={c.cell_id}
                    className={`smod-conflict-card${c.is_locked ? ' is-locked' : ''}`}
                  >
                    <div className="smod-conflict-main">
                      <strong>{c.classroom_name}</strong>
                      <span>{c.lesson_name}</span>
                      {c.time_range && <small>{c.time_range}</small>}
                    </div>
                    <div className="smod-conflict-tags">
                      {c.calendar_name && (
                        <span className="smod-conflict-pill">{c.calendar_name}</span>
                      )}
                      {c.is_locked && (
                        <span className="smod-conflict-pill is-locked">
                          <LockOutlined /> Yayında (Kilitli)
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="smod-section">
              <span className="smod-label">Yerleştirilecek Ders</span>
              <div className="smod-summary-card is-target">
                <div className="smod-summary-top">
                  <strong>{pending.lessonLabel}</strong>
                  <span className="smod-stat-pill">{pending.targetLabel}</span>
                </div>
              </div>
            </section>

            {hasLockedConflict ? (
              <p className="smod-note is-warn">
                Çakışan ders yayında (kilitli) bir programda olduğu için otomatik kaldırılamaz.
                Önce ilgili saat programını <strong>Taslağa Alın</strong> veya farklı bir saat seçin.
              </p>
            ) : (
              <p className="smod-note">
                Onayladığınızda yukarıdaki ders diğer sınıfın havuzuna geri alınır ve yeni ders bu
                saate yerleştirilir. <strong>Geri Al</strong> ile tek tıkla geri çevirebilirsiniz.
              </p>
            )}
          </div>

          <footer className="smod-foot is-split">
            {pending.teacherId && (
              <button
                type="button"
                className="smod-btn smod-btn-ghost"
                disabled={submitting}
                onClick={() =>
                  pending.teacherId &&
                  onViewTeacher({
                    id: pending.teacherId,
                    name: pending.teacherName || 'Öğretmen',
                  })
                }
              >
                <UserOutlined />
                <span>Öğretmen Programı</span>
              </button>
            )}

            <div className="smod-foot-actions">
              <button
                type="button"
                className="smod-btn smod-btn-ghost"
                disabled={submitting}
                onClick={onClose}
              >
                {hasLockedConflict ? 'Kapat' : 'Vazgeç'}
              </button>
              {!hasLockedConflict && (
                <button
                  type="button"
                  className="smod-btn smod-btn-danger"
                  disabled={submitting}
                  onClick={onConfirm}
                >
                  {submitting ? <LoadingOutlined /> : <SwapOutlined />}
                  <span>
                    {submitting ? 'Uygulanıyor…' : 'Diğerini Kaldır ve Yerleştir'}
                  </span>
                </button>
              )}
            </div>
          </footer>
        </>
      )}
    </Modal>
  );
}
