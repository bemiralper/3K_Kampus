'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Armchair, ArrowUpRight, Library, Lock } from 'lucide-react';
import { fetchStudentResources, type StudentResource } from '@/lib/kutuphane-api';
import { COACH_KUTUPHANE_BASE, kutuphaneHref } from '@/lib/kutuphane-routes';

function fmtDate(d?: string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

interface KutuphaneTabProps {
  studentId: number;
  studentName?: string;
}

export default function KutuphaneTab({ studentId, studentName }: KutuphaneTabProps) {
  const [resource, setResource] = useState<StudentResource | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setUnavailable(false);
    try {
      const res = await fetchStudentResources();
      if (res.success && res.data?.students) {
        const match = res.data.students.find((s) => Number(s.ogrenci_id) === Number(studentId)) ?? null;
        setResource(match);
        if (!match) setUnavailable(true);
      } else {
        setUnavailable(true);
        setResource(null);
      }
    } catch {
      setUnavailable(true);
      setResource(null);
    } finally {
      setLoading(false);
    }
  }, [studentId, studentName]);

  useEffect(() => {
    load();
  }, [load]);

  const izinlerHref = `${kutuphaneHref(COACH_KUTUPHANE_BASE, 'izinler')}?ogrenci_id=${studentId}${
    studentName ? `&ad=${encodeURIComponent(studentName)}` : ''
  }`;
  const atamalarHref = `${kutuphaneHref(COACH_KUTUPHANE_BASE, 'atamalar')}?ogrenci=${studentId}`;

  if (loading) {
    return (
      <div className="s360i-lib-grid">
        <div className="coach-skeleton" style={{ height: 100, borderRadius: 14 }} />
        <div className="coach-skeleton" style={{ height: 100, borderRadius: 14 }} />
      </div>
    );
  }

  if (unavailable || !resource) {
    return (
      <div className="s360i-empty">
        <span className="s360i-empty-icon">
          <Library size={22} />
        </span>
        <h4>Kütüphane kaydı bulunamadı</h4>
        <p>Bu öğrenci için henüz masa veya dolap ataması yapılmamış.</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
          <Link href={atamalarHref} className="s360i-inline-btn is-primary">
            Atamaları aç
            <ArrowUpRight size={13} />
          </Link>
          <Link href={izinlerHref} className="s360i-inline-btn">
            İzinler
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="s360i-panel">
      <div className="s360i-lib-grid">
        <article className="s360i-lib-card">
          <span className="s360i-lib-icon">
            <Armchair size={18} />
          </span>
          <div>
            <h4>Masa</h4>
            {resource.masa ? (
              <>
                <strong>
                  {resource.masa.salon_adi} · Masa {resource.masa.masa_no}
                </strong>
                <span>
                  Başlangıç: {fmtDate(resource.masa.baslangic_tarihi)} · {resource.masa.atama_tipi}
                </span>
              </>
            ) : (
              <span>Masa ataması yok</span>
            )}
          </div>
        </article>

        <article className="s360i-lib-card">
          <span className="s360i-lib-icon">
            <Lock size={18} />
          </span>
          <div>
            <h4>Dolap</h4>
            {resource.dolap ? (
              <>
                <strong>Dolap {resource.dolap.dolap_no}</strong>
                <span>
                  Başlangıç: {fmtDate(resource.dolap.baslangic_tarihi)}
                  {resource.dolap.anahtar_verildi ? ' · Anahtar verildi' : ''}
                </span>
              </>
            ) : (
              <span>Dolap ataması yok</span>
            )}
          </div>
        </article>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Link href={atamalarHref} className="s360i-inline-btn is-primary">
          Atamaları yönet
          <ArrowUpRight size={13} />
        </Link>
        <Link href={izinlerHref} className="s360i-inline-btn">
          Kütüphane izinleri
        </Link>
      </div>
    </div>
  );
}
