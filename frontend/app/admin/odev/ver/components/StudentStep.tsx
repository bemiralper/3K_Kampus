'use client';

import React, { useState, useMemo } from 'react';
import { CheckCircle2, Search, User, Users, X } from 'lucide-react';
import type { Student } from '../types';
import '../odev-ver.css';
import PortalSelect from '@/components/ui/PortalSelect';

interface StudentStepProps {
  students: Student[];
  selectedStudent: Student | null;
  selectedStudents?: Student[];
  multiSelect?: boolean;
  onSelect: (s: Student) => void;
  onToggleMulti?: (s: Student) => void;
  onToggleMode?: () => void;
  getPhotoUrl: (path?: string | null) => string | undefined;
}

type StudentWithLibrary = Student & { kutuphane?: string | null };

function studentSubLabel(s: StudentWithLibrary): string | null {
  const sinif = s.sinif_ad?.trim();
  if (sinif) return sinif;
  const kutuphane = s.kutuphane?.trim();
  if (kutuphane) return kutuphane;
  return null;
}

export default function StudentStep({
  students,
  selectedStudent,
  selectedStudents = [],
  multiSelect = false,
  onSelect,
  onToggleMulti,
  onToggleMode,
  getPhotoUrl,
}: StudentStepProps) {
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [failedPhotoIds, setFailedPhotoIds] = useState<Record<number, boolean>>({});

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      const label = studentSubLabel(s as StudentWithLibrary);
      if (label) set.add(label);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'tr'));
  }, [students]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      const sub = studentSubLabel(s as StudentWithLibrary);
      if (classFilter !== 'ALL' && sub !== classFilter) return false;
      if (!q) return true;
      return (
        `${s.ad} ${s.soyad}`.toLowerCase().includes(q) ||
        (s.numara && s.numara.toLowerCase().includes(q)) ||
        (s.okul_no && s.okul_no.toLowerCase().includes(q)) ||
        (sub && sub.toLowerCase().includes(q))
      );
    });
  }, [students, search, classFilter]);

  const getInitials = (s: Student) =>
    `${(s.ad || '').charAt(0)}${(s.soyad || '').charAt(0)}`.toUpperCase();

  const colors = ['blue', 'green', 'purple', 'orange', 'pink', 'teal'];
  const getColor = (id: number) => colors[id % colors.length];

  return (
    <div className="ov-student-step">
      {/* Compact single-row toolbar: Search + Class + Count + Tekli/Çoklu */}
      <div className="ov-filter-bar">
        <div className="ov-search-wrap">
          <Search size={15} strokeWidth={2.2} className="ov-search-icon" aria-hidden />
          <input
            type="text"
            className="ov-search-input"
            placeholder="Öğrenci adı, no veya sınıf ara..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="ov-search-clear"
              aria-label="Aramayı temizle"
              onClick={() => setSearch('')}
            >
              <X size={13} strokeWidth={2.2} />
            </button>
          )}
        </div>
        {classOptions.length > 1 && (
          <PortalSelect
            size="sm"
            align="right"
            ariaLabel="Sınıf filtresi"
            value={classFilter}
            onChange={(val) => setClassFilter(val)}
            style={{ minWidth: 148 }}
            options={[
              { value: 'ALL', label: 'Tüm sınıflar' },
              ...classOptions.map((cls) => ({ value: cls, label: cls })),
            ]}
          />
        )}
        <span className="ov-count-pill">{filtered.length} öğrenci</span>
        {onToggleMode && (
          <div className="ov-mode-switch" role="group" aria-label="Seçim modu">
            <button
              type="button"
              className={`ov-mode-btn${!multiSelect ? ' is-active' : ''}`}
              onClick={() => multiSelect && onToggleMode()}
            >
              <User size={13} strokeWidth={2.2} />
              <span>Tekli</span>
            </button>
            <button
              type="button"
              className={`ov-mode-btn${multiSelect ? ' is-active' : ''}`}
              onClick={() => !multiSelect && onToggleMode()}
            >
              <Users size={13} strokeWidth={2.2} />
              <span>Çoklu</span>
              {multiSelect && selectedStudents.length > 0 && (
                <strong className="ov-mode-count">{selectedStudents.length}</strong>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Grid */}
      {filtered.length === 0 ? (
        <div className="ov-empty-state">
          <div className="ov-empty-icon">
            <Search size={22} strokeWidth={2} />
          </div>
          <h4>Öğrenci bulunamadı</h4>
          <p>Arama veya sınıf filtresini temizleyip tekrar deneyin.</p>
          {(search || classFilter !== 'ALL') && (
            <button
              type="button"
              className="ov-empty-reset"
              onClick={() => {
                setSearch('');
                setClassFilter('ALL');
              }}
            >
              Filtreleri temizle
            </button>
          )}
        </div>
      ) : (
        <div className="ov-student-grid">
          {filtered.map((s) => {
            const isSelected = multiSelect
              ? selectedStudents.some((ss) => ss.id === s.id)
              : selectedStudent?.id === s.id;
            const photoUrl = getPhotoUrl(s.profil_foto);
            const showPhoto = !!photoUrl && !failedPhotoIds[s.id];
            const subLabel = studentSubLabel(s as StudentWithLibrary);
            return (
              <button
                type="button"
                key={s.id}
                className={`ov-student-card${isSelected ? ' is-selected' : ''}`}
                onClick={() => (multiSelect && onToggleMulti ? onToggleMulti(s) : onSelect(s))}
              >
                {showPhoto ? (
                  <img
                    src={photoUrl}
                    alt={`${s.ad} ${s.soyad}`}
                    className="ov-student-avatar"
                    onError={() => setFailedPhotoIds((prev) => ({ ...prev, [s.id]: true }))}
                  />
                ) : (
                  <div className={`avatar-circle ov-student-avatar-fallback ${getColor(s.id)}`}>
                    {getInitials(s)}
                  </div>
                )}
                <div className="ov-student-info">
                  <div className="ov-student-name">
                    {s.ad} {s.soyad}
                  </div>
                  <div className="ov-student-meta">
                    {subLabel && <span>{subLabel}</span>}
                    {s.numara && <span className="ov-student-num">#{s.numara}</span>}
                  </div>
                </div>
                {isSelected && (
                  <CheckCircle2 size={18} strokeWidth={2.4} className="ov-student-check" aria-hidden />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
