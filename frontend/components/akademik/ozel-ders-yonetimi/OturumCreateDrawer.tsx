'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { AppDatePicker } from '@/components/ui';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import {
  createOturum,
  createTelafi,
  fetchOturumlar,
  fetchProgramlar,
  fetchTatiller,
  fetchTeacherDayOccupancy,
  resolveDersLabel,
  withWarningText,
  type BirebirOturum,
  type OzelDersMeta,
  type OzelDersTatil,
  type PaketDersi,
  type TeacherOccupancyBlock,
} from '@/lib/ozel-ders-api';
import { searchKutuphaneStudents, type KutuphaneStudentOption } from '@/lib/kutuphane-student-search';
import { Drawer, QuickTimePicker } from './ozelDersUi';
import { filterTeachersForDers } from './teacherFilter';

dayjs.locale('tr');

export type CreatePrefill = {
  session_date?: string;
  start_time?: string;
  end_time?: string;
  ogretmen_id?: string;
};

type Props = {
  open: boolean;
  prefill?: CreatePrefill | null;
  ready: boolean;
  egitimYiliId?: number | null;
  urlOgrenciId?: number | null;
  meta: OzelDersMeta | null;
  useKisaAd: boolean;
  onClose: () => void;
  onCreated: (message: string) => void;
  onError: (message: string) => void;
};

function makeForm(prefill?: CreatePrefill | null) {
  return {
    ders_turu: 'NORMAL' as 'NORMAL' | 'TELAFI',
    telafi_kaynak_id: '',
    session_date: prefill?.session_date || dayjs().format('YYYY-MM-DD'),
    start_time: prefill?.start_time || '18:00',
    end_time: prefill?.end_time || '19:00',
    ogrenci_id: '',
    ogrenci_ad: '',
    ders_id: '',
    ogretmen_id: prefill?.ogretmen_id || '',
    oda_id: '',
    oturum_turu: 'OZEL',
    notes: '',
    send_whatsapp: true,
  };
}

export default function OturumCreateDrawer({
  open,
  prefill,
  ready,
  egitimYiliId,
  urlOgrenciId,
  meta,
  useKisaAd,
  onClose,
  onCreated,
  onError,
}: Props) {
  const uid = useId();
  const [form, setForm] = useState(() => makeForm(prefill));
  const [saving, setSaving] = useState(false);
  const [studentQ, setStudentQ] = useState('');
  const [students, setStudents] = useState<KutuphaneStudentOption[]>([]);
  const [studentDersler, setStudentDersler] = useState<PaketDersi[]>([]);
  const [telafiCandidates, setTelafiCandidates] = useState<BirebirOturum[]>([]);
  const [holiday, setHoliday] = useState<OzelDersTatil | null>(null);
  const [teacherBusy, setTeacherBusy] = useState<TeacherOccupancyBlock[]>([]);
  const [teacherBusyLoading, setTeacherBusyLoading] = useState(false);
  const [showAllTeachers, setShowAllTeachers] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(makeForm(prefill));
    setStudentQ('');
    setStudents([]);
    setStudentDersler([]);
  }, [open, prefill]);

  useEffect(() => {
    if (!open || !form.ogretmen_id || !form.session_date) {
      setTeacherBusy([]);
      return;
    }
    let cancelled = false;
    setTeacherBusyLoading(true);
    fetchTeacherDayOccupancy({ ogretmen_id: Number(form.ogretmen_id), date: form.session_date })
      .then((blocks) => {
        if (!cancelled) setTeacherBusy(blocks);
      })
      .catch(() => {
        if (!cancelled) setTeacherBusy([]);
      })
      .finally(() => {
        if (!cancelled) setTeacherBusyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, form.ogretmen_id, form.session_date]);

  useEffect(() => {
    if (!open || !ready || !form.session_date) {
      setHoliday(null);
      return;
    }
    let cancelled = false;
    fetchTatiller(form.session_date, form.session_date)
      .then((list) => {
        if (!cancelled) setHoliday(list[0] || null);
      })
      .catch(() => {
        if (!cancelled) setHoliday(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, ready, form.session_date]);

  useEffect(() => {
    if (!form.ogrenci_id) {
      setStudentDersler([]);
      return;
    }
    let cancelled = false;
    fetchProgramlar({ ogrenci_id: Number(form.ogrenci_id), durum: 'AKTIF' })
      .then((progs) => {
        if (cancelled) return;
        const map = new Map<number, PaketDersi>();
        for (const p of progs) {
          for (const d of p.paket_dersleri || []) map.set(d.id, d);
        }
        setStudentDersler(Array.from(map.values()));
      })
      .catch(() => {
        if (!cancelled) setStudentDersler([]);
      });
    return () => {
      cancelled = true;
    };
  }, [form.ogrenci_id]);

  useEffect(() => {
    if (!open || studentQ.trim().length < 2 || (form.ogrenci_id && studentQ === form.ogrenci_ad)) {
      setStudents([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      searchKutuphaneStudents(studentQ)
        .then((list) => {
          if (!cancelled) setStudents(list);
        })
        .catch(() => {
          if (!cancelled) setStudents([]);
        });
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [open, studentQ, form.ogrenci_id, form.ogrenci_ad]);

  useEffect(() => {
    if (!open || !ready || form.ders_turu !== 'TELAFI') {
      setTelafiCandidates([]);
      return;
    }
    let cancelled = false;
    fetchOturumlar({
      telafi_durumu: 'BEKLENIYOR',
      start_date: dayjs().subtract(90, 'day').format('YYYY-MM-DD'),
      end_date: dayjs().add(30, 'day').format('YYYY-MM-DD'),
      ogrenci_id: urlOgrenciId || undefined,
      skip_materialize: 1,
    })
      .then((list) => {
        if (!cancelled) setTelafiCandidates(list);
      })
      .catch(() => {
        if (!cancelled) setTelafiCandidates([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, ready, form.ders_turu, urlOgrenciId]);

  const dersOptions = useMemo(() => {
    if (studentDersler.length) {
      return studentDersler.map((d) => ({ id: d.id, ad: d.ad, kisa_ad: d.kisa_ad }));
    }
    return meta?.dersler || [];
  }, [studentDersler, meta?.dersler]);

  const teacherChoices = useMemo(
    () =>
      filterTeachersForDers(meta?.teachers || [], form.ders_id, {
        showAll: showAllTeachers,
        currentTeacherId: form.ogretmen_id,
        emptyLabel: 'Seçin',
      }),
    [meta?.teachers, form.ders_id, form.ogretmen_id, showAllTeachers],
  );

  const telafiKaynak = telafiCandidates.find((c) => String(c.id) === form.telafi_kaynak_id) || null;
  const blockedHoliday = Boolean(holiday && !holiday.ozel_ders_aktif);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.session_date) {
      onError('Tarih seçin.');
      return;
    }
    if (form.end_time <= form.start_time) {
      onError('Bitiş saati başlangıçtan sonra olmalıdır.');
      return;
    }
    if (blockedHoliday && holiday) {
      onError(`Seçilen tarih tatil günü (${holiday.title}). Başka tarih seçin veya Resmi Tatiller'den Devam kararı verin.`);
      return;
    }
    setSaving(true);
    try {
      if (form.ders_turu === 'TELAFI') {
        if (!form.telafi_kaynak_id) {
          onError('Telafi için kaynak ders seçin.');
          return;
        }
        const created = await createTelafi(Number(form.telafi_kaynak_id), {
          session_date: form.session_date,
          start_time: form.start_time,
          end_time: form.end_time,
          send_whatsapp: form.send_whatsapp,
        });
        onCreated(withWarningText('Telafi dersi planlandı.', created));
      } else {
        const created = await createOturum({
          session_date: form.session_date,
          start_time: form.start_time,
          end_time: form.end_time,
          ogrenci_id: Number(form.ogrenci_id),
          ders_id: Number(form.ders_id),
          ogretmen_id: Number(form.ogretmen_id),
          oda_id: form.oda_id ? Number(form.oda_id) : undefined,
          oturum_turu: form.oturum_turu,
          notes: form.notes || undefined,
          egitim_yili_id: egitimYiliId,
        });
        onCreated(withWarningText('Ders oluşturuldu.', created));
      }
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Kayıt başarısız');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={form.ders_turu === 'TELAFI' ? 'Telafi Dersi Planla' : 'Yeni Birebir Ders'}
      description="Haftalık şablona bağlı olmayan tek seferlik veya telafi dersi ekleyin."
      footer={
        <>
          <button type="button" className="od-btn od-btn-secondary" onClick={onClose}>
            Vazgeç
          </button>
          <button
            type="submit"
            form="owb-create-form"
            className="od-btn od-btn-primary"
            disabled={
              saving ||
              blockedHoliday ||
              (form.ders_turu === 'TELAFI'
                ? !form.telafi_kaynak_id
                : !form.ogrenci_id || !form.ders_id || !form.ogretmen_id)
            }
          >
            {saving ? 'Kaydediliyor…' : form.ders_turu === 'TELAFI' ? 'Telafi Planla' : 'Dersi Oluştur'}
          </button>
        </>
      }
    >
      <form id="owb-create-form" className="od-form" onSubmit={handleSubmit}>
        <div className="od-form-row">
          <div className="od-form-group">
            <label htmlFor={`${uid}-date`}>
              Tarih <span className="req">*</span>
            </label>
            <AppDatePicker
              id={`${uid}-date`}
              ariaLabel="Ders tarihi"
              value={form.session_date}
              onChange={(iso) => setForm((f) => ({ ...f, session_date: iso }))}
            />
          </div>
          <div className="od-form-group">
            <label>Ders Türü</label>
            <AuraSelect
              ariaLabel="Ders Türü"
              value={form.ders_turu}
              onChange={(val) => {
                const ders_turu = val as 'NORMAL' | 'TELAFI';
                setForm((f) => ({
                  ...f,
                  ders_turu,
                  telafi_kaynak_id: '',
                  ogrenci_id: '',
                  ogrenci_ad: '',
                  ders_id: '',
                }));
                setStudentQ('');
              }}
              options={[
                { value: 'NORMAL', label: 'Normal' },
                { value: 'TELAFI', label: 'Telafi' },
              ]}
            />
          </div>
          {form.ders_turu === 'NORMAL' && (
            <div className="od-form-group">
              <label>Kategori</label>
              <AuraSelect
                ariaLabel="Kategori"
                value={form.oturum_turu}
                onChange={(val) => setForm((f) => ({ ...f, oturum_turu: val }))}
                options={[
                  { value: 'OZEL', label: 'Özel Ders' },
                  { value: 'EK', label: 'Ek Ders' },
                  { value: 'ETUT', label: 'Etüt' },
                ]}
              />
            </div>
          )}
        </div>

        {blockedHoliday && holiday && (
          <div className="od-banner-warning">
            <AlertTriangle size={15} />
            Bu gün tatil: <strong>{holiday.title}</strong>. Tatil gününe ders eklenemez.
          </div>
        )}
        {holiday?.ozel_ders_aktif && (
          <div className="od-banner-success">
            <CheckCircle2 size={15} />
            Resmi tatil ({holiday.title}) — kurum kararıyla özel ders devam ediyor.
          </div>
        )}

        <div className="od-form-row">
          <div className="od-form-group">
            <label htmlFor={`${uid}-st`}>
              Başlangıç <span className="req">*</span>
            </label>
            <QuickTimePicker
              id={`${uid}-st`}
              ariaLabel="Başlangıç saati"
              required
              value={form.start_time}
              onChange={(val) => setForm((f) => ({ ...f, start_time: val }))}
            />
          </div>
          <div className="od-form-group">
            <label htmlFor={`${uid}-et`}>
              Bitiş <span className="req">*</span>
            </label>
            <QuickTimePicker
              id={`${uid}-et`}
              ariaLabel="Bitiş saati"
              required
              value={form.end_time}
              onChange={(val) => setForm((f) => ({ ...f, end_time: val }))}
            />
          </div>
        </div>

        {form.ders_turu === 'TELAFI' ? (
          <>
            <div className="od-form-group">
              <label>
                Telafi Kaynağı <span className="req">*</span>
              </label>
              <AuraSelect
                ariaLabel="Telafi Kaynağı"
                placeholder="Telafi bekleyen ders seçin"
                value={form.telafi_kaynak_id}
                onChange={(val) => {
                  const src = telafiCandidates.find((c) => String(c.id) === val);
                  setForm((f) => ({
                    ...f,
                    telafi_kaynak_id: val,
                    ogrenci_id: src ? String(src.ogrenci) : '',
                    ogrenci_ad: src?.ogrenci_ad || '',
                    ders_id: src ? String(src.ders) : '',
                    ogretmen_id: src ? String(src.ogretmen) : f.ogretmen_id,
                    start_time: prefill?.start_time || src?.start_time.slice(0, 5) || f.start_time,
                    end_time: prefill?.end_time || src?.end_time.slice(0, 5) || f.end_time,
                  }));
                }}
                options={[
                  { value: '', label: 'Telafi bekleyen ders seçin' },
                  ...telafiCandidates.map((c) => ({
                    value: String(c.id),
                    label: `${dayjs(c.session_date).format('DD.MM.YYYY')} · ${c.ogrenci_ad} · ${resolveDersLabel(c, useKisaAd)}`,
                  })),
                ]}
              />
              {telafiKaynak && (
                <span className="od-form-hint">
                  {telafiKaynak.ogrenci_ad} · {resolveDersLabel(telafiKaynak, useKisaAd)} · {telafiKaynak.ogretmen_ad}
                </span>
              )}
            </div>
            <label className="od-checkbox-row">
              <input
                type="checkbox"
                checked={form.send_whatsapp}
                onChange={(e) => setForm((f) => ({ ...f, send_whatsapp: e.target.checked }))}
              />
              Telafi planlandığında veliye WhatsApp bildirimi gönder
            </label>
          </>
        ) : (
          <>
            <div className="od-form-group">
              <label htmlFor={`${uid}-student`}>
                Öğrenci <span className="req">*</span>
              </label>
              <input
                id={`${uid}-student`}
                data-autofocus
                placeholder="Ad soyad ile arayın"
                value={studentQ}
                onChange={(e) => {
                  setStudentQ(e.target.value);
                  setForm((f) =>
                    f.ogrenci_id ? { ...f, ogrenci_id: '', ogrenci_ad: '', ders_id: '' } : f,
                  );
                }}
              />
            </div>

            {students.length > 0 && (
              <div className="od-panel-list" role="listbox" aria-label="Öğrenci sonuçları">
                {students.map((s) => (
                  <button
                    type="button"
                    key={s.id}
                    className="od-panel-list-item"
                    style={{ width: '100%', textAlign: 'left', border: 'none', cursor: 'pointer' }}
                    onClick={() => {
                      const name = s.tam_ad || `${s.ad} ${s.soyad}`;
                      setForm((f) => ({ ...f, ogrenci_id: String(s.id), ogrenci_ad: name }));
                      setStudentQ(name);
                      setStudents([]);
                    }}
                  >
                    <span>{s.tam_ad || `${s.ad} ${s.soyad}`}</span>
                  </button>
                ))}
              </div>
            )}

            {form.ogrenci_id && (
              <div className="od-banner-success">
                <CheckCircle2 size={15} /> Seçildi: {form.ogrenci_ad}
              </div>
            )}

            <div className="od-form-row">
              <div className="od-form-group">
                <label>
                  Ders <span className="req">*</span>
                </label>
                <AuraSelect
                  ariaLabel="Ders"
                  placeholder="Seçin"
                  value={form.ders_id}
                  onChange={(val) => setForm((f) => ({ ...f, ders_id: val }))}
                  options={[
                    { value: '', label: 'Seçin' },
                    ...dersOptions.map((d) => ({
                      value: String(d.id),
                      label: resolveDersLabel({ ders_ad: d.ad, ders_kisa_ad: d.kisa_ad }, useKisaAd),
                    })),
                  ]}
                />
              </div>
              <div className="od-form-group">
                <label>Derslik</label>
                <AuraSelect
                  ariaLabel="Derslik"
                  placeholder="Opsiyonel"
                  value={form.oda_id}
                  onChange={(val) => setForm((f) => ({ ...f, oda_id: val }))}
                  options={[
                    { value: '', label: 'Seçilmedi' },
                    ...(meta?.odalar || []).map((o) => ({ value: String(o.id), label: o.ad })),
                  ]}
                />
              </div>
            </div>

            <div className="od-form-group">
              <label>
                Öğretmen <span className="req">*</span>
              </label>
              <AuraSelect
                ariaLabel="Öğretmen"
                placeholder="Seçin"
                value={form.ogretmen_id}
                onChange={(val) => setForm((f) => ({ ...f, ogretmen_id: val }))}
                options={teacherChoices.options}
              />
              {teacherChoices.hasCatalog && (
                <button
                  type="button"
                  className="od-btn od-btn-ghost od-btn-sm"
                  style={{ alignSelf: 'flex-start', padding: '2px 0', height: 'auto', fontSize: '0.73rem' }}
                  onClick={() => setShowAllTeachers((v) => !v)}
                >
                  {showAllTeachers
                    ? form.ders_id
                      ? 'Sadece bu dersin öğretmenlerini göster'
                      : 'Sadece öğretmenleri göster'
                    : `Diğer personeli de göster (${teacherChoices.totalCount})`}
                </button>
              )}
              {form.ogretmen_id && form.session_date && (
                <div className="os-occupancy-strip">
                  <strong>{dayjs(form.session_date).format('DD.MM.YYYY')} Öğretmen Programı</strong>
                  {teacherBusyLoading ? (
                    <span className="od-cell-muted">Doluluk kontrol ediliyor…</span>
                  ) : teacherBusy.length === 0 ? (
                    <span className="od-cell-muted">Bu gün için kayıtlı özel/sınıf dersi yok (müsait).</span>
                  ) : (
                    <div className="os-occupancy-pills">
                      {teacherBusy.map((blk, i) => (
                        <span
                          key={`${blk.start_time}-${i}`}
                          className={`os-occupancy-pill${blk.kind === 'sinif' ? ' is-sinif' : ''}`}
                        >
                          {blk.start_time}–{blk.end_time} · {blk.kind === 'sinif' ? 'Sınıf' : 'Özel'}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="od-form-group">
              <label htmlFor={`${uid}-notes`}>Not</label>
              <textarea
                id={`${uid}-notes`}
                rows={2}
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Opsiyonel"
              />
            </div>
          </>
        )}
      </form>
    </Drawer>
  );
}
