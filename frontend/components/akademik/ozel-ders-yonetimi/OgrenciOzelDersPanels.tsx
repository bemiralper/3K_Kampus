'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { AppDatePicker } from '@/components/ui';
import NotlarTab from '@/app/ogrenciler/[id]/components/tabs/NotlarTab';
import {
  resolveDersLabel,
  type BirebirProgram,
  type DonemTatilGun,
  type TatilCarpma,
} from '@/lib/ozel-ders-api';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { buildPeriods, formatDateTr } from './haftalikGridUtils';
import {
  Badge,
  DraftNumberInput,
  EmptyState,
  QuickTimePicker,
  avatarGradient,
  initials,
} from './ozelDersUi';
import {
  IconAlertTriangle,
  IconCalendar,
  IconChevronRight,
  IconClose,
  IconLayers,
  IconPlus,
  IconSearch,
  IconSliders,
  IconStickyNote,
  IconTrash,
  IconUsers,
} from './icons';

export type PickerStudentGroup = {
  ogrenci: number;
  ogrenci_ad: string;
  paketAds: string[];
  slotCount: number;
};

export type AyarSection = 'packages' | 'calendar' | 'holidays' | 'notes' | 'danger';

export function StudentPickerView({
  toastNode,
  metaError,
  error,
  pickerQ,
  onSearchChange,
  listHref,
  pickerPending,
  pickerGroups,
  onSelectStudent,
}: {
  toastNode: React.ReactNode;
  metaError?: string | null;
  error?: string;
  pickerQ: string;
  onSearchChange: (q: string) => void;
  listHref: string;
  pickerPending: boolean;
  pickerGroups: PickerStudentGroup[];
  onSelectStudent: (ogrenciId: number) => void;
}) {
  const uid = useId();
  const pickerInputId = `${uid}-picker-search`;

  return (
    <div className="od-scope od-ops">
      {toastNode}
      {metaError && <div className="od-banner-error">{metaError}</div>}
      {error && <div className="od-banner-error">{error}</div>}
      <div className="od-toolbar od-ops-picker-bar">
        <div className="od-search">
          <IconSearch size={16} aria-hidden="true" />
          <input
            id={pickerInputId}
            aria-label="Öğrenci veya paket ara"
            placeholder="Öğrenci veya paket ara…"
            value={pickerQ}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          {pickerQ && (
            <button
              type="button"
              className="od-ops-search-clear"
              aria-label="Aramayı temizle"
              onClick={() => onSearchChange('')}
            >
              <IconClose size={14} />
            </button>
          )}
        </div>
        <div className="od-toolbar-spacer" />
        <span className="od-cell-muted">{pickerGroups.length} öğrenci</span>
        <Link className="od-btn od-btn-secondary od-btn-sm" href={listHref}>
          ← Öğrenci Planları
        </Link>
      </div>
      {pickerPending ? (
        <PageLoadingCard label="Öğrenciler yükleniyor…" />
      ) : pickerGroups.length === 0 ? (
        <EmptyState
          icon={<IconUsers size={28} />}
          title={pickerQ ? 'Eşleşen öğrenci yok' : 'Aktif özel ders öğrencisi yok'}
          description={
            pickerQ
              ? 'Farklı bir arama terimi deneyin.'
              : 'Öğrenci Planları üzerinden eşitleyerek program oluşturabilirsiniz.'
          }
          action={
            <Link className="od-btn od-btn-secondary" href={listHref}>
              Öğrenci Planları
            </Link>
          }
        />
      ) : (
        <div className="od-grid-cards">
          {pickerGroups.map((g) => (
            <button
              key={g.ogrenci}
              type="button"
              className="od-entity-card"
              onClick={() => onSelectStudent(g.ogrenci)}
            >
              <div className="od-entity-card-top">
                <div className="od-avatar" style={{ background: avatarGradient(g.ogrenci) }}>
                  {initials(g.ogrenci_ad)}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="od-entity-card-name">
                    {g.ogrenci_ad || `Öğrenci #${g.ogrenci}`}
                  </div>
                  <div className="od-entity-card-sub">
                    {g.slotCount} haftalık ders
                    {g.paketAds.length ? ` · ${g.paketAds.join(', ')}` : ''}
                  </div>
                </div>
                <IconChevronRight size={15} className="od-entity-card-chevron" />
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ProgramAyarlarView({
  ogrenciId,
  section,
  onSectionChange,
  donem,
  onChangeDonem,
  onSaveDonem,
  savingDonem,
  config,
  onChangeConfig,
  useKisaAd,
  onChangeUseKisaAd,
  programs = [],
  programNote,
  savingProgramNote,
  onSaveProgramNote,
  tatiller = [],
  tatilCarpmalari = [],
  tatilBusyKey,
  onApplyDersTatil,
  closingProgram,
  onClosePrograms,
  onCloseSingleProgram,
  onCreateTemplateForDers,
  isMuhasebe,
}: {
  ogrenciId: number;
  section: AyarSection;
  onSectionChange: (next: AyarSection) => void;
  donem: { baslangic: string; bitis: string };
  onChangeDonem: (next: { baslangic: string; bitis: string }) => void;
  onSaveDonem: () => void;
  savingDonem: boolean;
  config: { startTime: string; sureDk: number; araDk: number; dersAdet: number };
  onChangeConfig: (next: {
    startTime: string;
    sureDk: number;
    araDk: number;
    dersAdet: number;
  }) => void;
  useKisaAd: boolean;
  onChangeUseKisaAd: (next: boolean) => void;
  programs: BirebirProgram[];
  programNote: string;
  savingProgramNote: boolean;
  onSaveProgramNote: (note: string) => void;
  tatiller: DonemTatilGun[];
  tatilCarpmalari: TatilCarpma[];
  tatilBusyKey: string | null;
  onApplyDersTatil: (dersId: number, tarih: string, mode: 'tatil' | 'devam') => void;
  closingProgram: boolean;
  onClosePrograms: () => void;
  onCloseSingleProgram: (program: BirebirProgram) => void;
  onCreateTemplateForDers: (dersId?: number) => void;
  isMuhasebe: boolean;
}) {
  const uid = useId();
  const basId = `${uid}-ayar-bas`;
  const bitId = `${uid}-ayar-bit`;
  const startId = `${uid}-set-start`;
  const sureId = `${uid}-set-sure`;
  const araId = `${uid}-set-ara`;
  const adetId = `${uid}-set-adet`;
  const noteId = `${uid}-set-prog-note`;

  const [noteDraft, setNoteDraft] = useState(programNote);
  useEffect(() => {
    setNoteDraft(programNote);
  }, [programNote, ogrenciId]);

  const previewPeriods = useMemo(
    () => buildPeriods(config.startTime, config.sureDk, config.araDk, config.dersAdet),
    [config],
  );

  const navItems: {
    key: AyarSection;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    danger?: boolean;
  }[] = [
    {
      key: 'packages',
      label: 'Paketler & Dönem',
      icon: <IconLayers size={15} />,
      badge: programs.length,
    },
    {
      key: 'calendar',
      label: 'Takvim & Görünüm',
      icon: <IconSliders size={15} />,
    },
    {
      key: 'holidays',
      label: 'Tatil İstisnaları',
      icon: <IconCalendar size={15} />,
      badge: tatilCarpmalari.length || tatiller.length || undefined,
    },
    {
      key: 'notes',
      label: 'Notlar',
      icon: <IconStickyNote size={15} />,
    },
    {
      key: 'danger',
      label: 'Programı Kapat',
      icon: <IconTrash size={15} />,
      danger: true,
    },
  ];

  const activePrograms = programs.filter((p) => p.durum === 'AKTIF');

  return (
    <div className="od-set-console">
      <nav className="od-set-nav" aria-label="Ayar kategorileri">
        {navItems.map((item) => {
          const active = section === item.key;
          return (
            <button
              key={item.key}
              type="button"
              aria-current={active ? 'page' : undefined}
              className={`od-set-nav-item${active ? ' is-active' : ''}${
                item.danger ? ' is-danger' : ''
              }`}
              onClick={() => onSectionChange(item.key)}
            >
              <span className="od-set-nav-ico">{item.icon}</span>
              <span className="od-set-nav-label">{item.label}</span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="od-set-nav-badge">{item.badge}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="od-set-body">
        {section === 'packages' && (
          <div className="od-set-stack">
            <section className="od-set-panel">
              <div className="od-set-panel-head">
                <div>
                  <h2>Program Dönemi</h2>
                  <p>
                    Tüm aktif paketler için dış tarih çerçevesi. Ders bazlı hafta/saat kotaları
                    şablon dersinden girilir.
                  </p>
                </div>
              </div>
              <div className="od-set-period-grid">
                <div className="od-form-group">
                  <label htmlFor={basId}>Başlangıç Tarihi</label>
                  <AppDatePicker
                    id={basId}
                    ariaLabel="Dönem başlangıç tarihi"
                    allowClear={false}
                    value={donem.baslangic}
                    onChange={(iso) => onChangeDonem({ ...donem, baslangic: iso })}
                  />
                </div>
                <div className="od-form-group">
                  <label htmlFor={bitId}>Bitiş Tarihi</label>
                  <AppDatePicker
                    id={bitId}
                    ariaLabel="Dönem bitiş tarihi"
                    value={donem.bitis}
                    minDate={donem.baslangic || undefined}
                    onChange={(iso) => onChangeDonem({ ...donem, bitis: iso })}
                  />
                  <span className="od-form-hint">Boş bırakılırsa süresiz devam eder.</span>
                </div>
                <div className="od-set-period-save">
                  <button
                    type="button"
                    className="od-btn od-btn-primary"
                    disabled={savingDonem || !donem.baslangic}
                    onClick={onSaveDonem}
                  >
                    {savingDonem ? 'Kaydediliyor…' : 'Dönemi Kaydet'}
                  </button>
                </div>
              </div>
            </section>

            <section className="od-set-panel">
              <div className="od-set-panel-head">
                <div>
                  <h2>Aktif Paketler & Ders Hedefleri</h2>
                  <p>
                    Öğrencinin tanımlı özel ders paketleri, haftalık şablon kotaları ve dönem
                    bilgileri.
                  </p>
                </div>
              </div>
              <div className="od-set-pkg-list">
                {programs.map((p) => {
                  const title =
                    p.premium_paket_ad || p.ozel_ders_paket_ad || `Program #${p.id}`;
                  const paketDersleri = p.paket_dersleri || [];
                  const assignedMap = p.guncel_slot_dersleri || {};
                  return (
                    <div key={p.id} className="od-set-pkg-card">
                      <div className="od-set-pkg-top">
                        <div>
                          <div className="od-set-pkg-title-row">
                            <strong>{title}</strong>
                            <Badge tone={p.durum === 'AKTIF' ? 'success' : 'secondary'}>
                              {p.durum_display || p.durum}
                            </Badge>
                          </div>
                          <div className="od-set-pkg-meta">
                            <span>
                              {formatDateTr(p.baslangic_tarihi)} –{' '}
                              {p.bitis_tarihi ? formatDateTr(p.bitis_tarihi) : 'Süresiz'}
                            </span>
                            <span>·</span>
                            <span>{p.slot_count} şablon dersi</span>
                            {typeof p.islenen_ders === 'number' && (
                              <>
                                <span>·</span>
                                <span>{p.islenen_ders} işlendi</span>
                              </>
                            )}
                          </div>
                        </div>
                        {programs.length > 1 && p.durum === 'AKTIF' && (
                          <button
                            type="button"
                            className="od-btn od-btn-secondary od-btn-sm"
                            onClick={() => onCloseSingleProgram(p)}
                          >
                            Paketi Kapat
                          </button>
                        )}
                      </div>

                      {paketDersleri.length > 0 && (
                        <div className="od-set-pkg-subjects">
                          {paketDersleri.map((d) => {
                            const assigned = assignedMap[String(d.id)] || 0;
                            const target = d.haftalik_adet || 1;
                            const missing = Math.max(target - assigned, 0);
                            return (
                              <div
                                key={d.id}
                                className={`od-set-pkg-chip${missing > 0 ? ' is-missing' : ''}`}
                              >
                                <span>
                                  {resolveDersLabel(
                                    { ders_ad: d.ad, ders_kisa_ad: d.kisa_ad },
                                    useKisaAd,
                                  )}
                                </span>
                                <em>
                                  {assigned}/{target}
                                </em>
                                {missing > 0 && (
                                  <button
                                    type="button"
                                    className="od-set-pkg-chip-add"
                                    onClick={() => onCreateTemplateForDers(d.id)}
                                    title="Bu derse şablon saati ekle"
                                  >
                                    <IconPlus size={12} />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {section === 'calendar' && (
          <div className="od-set-stack">
            <section className="od-set-panel">
              <div className="od-set-panel-head">
                <div>
                  <h2>Takvim Saat Izgarası</h2>
                  <p>
                    Bu öğrenciye özel haftalık takvim satırlarıdır. Yapılan değişiklikler anında
                    kaydedilir ve Program sekmesine yansır.
                  </p>
                </div>
              </div>

              <div className="od-set-grid-fields">
                <div className="od-form-group">
                  <label htmlFor={startId}>Başlangıç Saati</label>
                  <QuickTimePicker
                    id={startId}
                    ariaLabel="Takvim başlangıç saati"
                    value={config.startTime}
                    onChange={(val) =>
                      onChangeConfig({ ...config, startTime: val || '09:00' })
                    }
                  />
                </div>
                <div className="od-form-group">
                  <label htmlFor={sureId}>Ders Süresi (dk)</label>
                  <DraftNumberInput
                    id={sureId}
                    min={15}
                    max={180}
                    fallback={50}
                    ariaLabel="Ders süresi dakika"
                    value={config.sureDk}
                    onCommit={(n) => onChangeConfig({ ...config, sureDk: n })}
                  />
                </div>
                <div className="od-form-group">
                  <label htmlFor={araId}>Ara Süresi (dk)</label>
                  <DraftNumberInput
                    id={araId}
                    min={0}
                    max={60}
                    fallback={0}
                    ariaLabel="Teneffüs süresi dakika"
                    value={config.araDk}
                    onCommit={(n) => onChangeConfig({ ...config, araDk: n })}
                  />
                </div>
                <div className="od-form-group">
                  <label htmlFor={adetId}>Günlük Dilim Sayısı</label>
                  <DraftNumberInput
                    id={adetId}
                    min={1}
                    max={16}
                    fallback={8}
                    ariaLabel="Günlük ders dilimi sayısı"
                    value={config.dersAdet}
                    onCommit={(n) => onChangeConfig({ ...config, dersAdet: n })}
                  />
                </div>
              </div>

              <div className="od-set-preview-box">
                <div className="od-set-preview-label">
                  Oluşan Satır Önizlemesi ({previewPeriods.length} dilim)
                </div>
                <div className="od-set-preview-pills">
                  {previewPeriods.map((p) => (
                    <span key={p.key} className="od-set-preview-pill">
                      <strong>{p.index}.</strong> {p.baslangic}–{p.bitis}
                    </span>
                  ))}
                </div>
              </div>
            </section>

            <section className="od-set-panel">
              <div className="od-set-panel-head">
                <div>
                  <h2>Ders Adı Görünümü</h2>
                  <p>
                    Program takviminde ve oturum listesinde ders isimlerinin nasıl kısaltılacağını
                    seçin.
                  </p>
                </div>
              </div>
              <div className="od-set-choice-row" role="radiogroup" aria-label="Ders adı görünümü">
                <button
                  type="button"
                  role="radio"
                  aria-checked={useKisaAd}
                  className={`od-set-choice-card${useKisaAd ? ' is-active' : ''}`}
                  onClick={() => onChangeUseKisaAd(true)}
                >
                  <strong>Kısa Ders Adı</strong>
                  <span>Örn: Fizik, Matematik (kompakt takvim için)</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!useKisaAd}
                  className={`od-set-choice-card${!useKisaAd ? ' is-active' : ''}`}
                  onClick={() => onChangeUseKisaAd(false)}
                >
                  <strong>Tam Ders Adı</strong>
                  <span>Örn: Fizik-1, Matematik-2 (detaylı şube/seviye adları)</span>
                </button>
              </div>
            </section>
          </div>
        )}

        {section === 'holidays' && (
          <div className="od-set-stack">
            <section className="od-set-panel">
              <div className="od-set-panel-head">
                <div>
                  <h2>Dönem Tatilleri & Ders Çakışmaları</h2>
                  <p>
                    Bu öğrencinin dönemine denk gelen resmi tatilleri ve özel ders çakışmalarını
                    doğrudan buradan Tatil veya Devam olarak ayarlayabilirsiniz.
                  </p>
                </div>
                <a
                  className="od-btn od-btn-secondary od-btn-sm"
                  href={isMuhasebe ? '/muhasebe/takvim' : '/admin/takvim/resmi-tatiller'}
                >
                  Kurum Resmi Tatilleri <IconChevronRight size={13} />
                </a>
              </div>

              {tatilCarpmalari.length > 0 && (
                <div className="od-set-holiday-block">
                  <h3>Tatile Denk Gelen Şablon Dersleri ({tatilCarpmalari.length})</h3>
                  <ul className="od-tatil-hits-list">
                    {tatilCarpmalari.map((hit) => {
                      const busy = tatilBusyKey === `${hit.ders_id}:${hit.tarih}`;
                      return (
                        <li key={`${hit.slot_id}-${hit.tarih}`} className="od-tatil-hits-item">
                          <div>
                            <strong>
                              {hit.tarih_label} · {hit.saat}
                            </strong>
                            <p>
                              {resolveDersLabel({ ders_ad: hit.ders_ad }, useKisaAd)}
                              {hit.ogretmen_ad ? ` · ${hit.ogretmen_ad}` : ''} —{' '}
                              {hit.tatil_baslik}
                            </p>
                          </div>
                          <div className="od-tatil-hits-actions">
                            <button
                              type="button"
                              className={`od-btn od-btn-sm ${
                                hit.tatil_mode === 'tatil' ? 'od-btn-primary' : 'od-btn-secondary'
                              }`}
                              disabled={!hit.can_toggle_tatil || busy}
                              onClick={() => onApplyDersTatil(hit.ders_id, hit.tarih, 'tatil')}
                            >
                              Tatil
                            </button>
                            <button
                              type="button"
                              className={`od-btn od-btn-sm ${
                                hit.tatil_mode === 'devam' ? 'od-btn-primary' : 'od-btn-secondary'
                              }`}
                              disabled={!hit.can_toggle_tatil || busy}
                              onClick={() => onApplyDersTatil(hit.ders_id, hit.tarih, 'devam')}
                            >
                              Devam
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <div className="od-set-holiday-block">
                <h3>Dönem İçindeki Resmi Tatil Günleri ({tatiller.length})</h3>
                {tatiller.length === 0 ? (
                  <p className="od-cell-muted">Seçili program döneminde resmi tatil görünmüyor.</p>
                ) : (
                  <ul className="od-tatil-hits-list">
                    {tatiller.map((g) => (
                      <li key={`${g.holiday_key}:${g.date}`} className="od-tatil-hits-item is-neutral">
                        <div>
                          <strong>{formatDateTr(g.date)}</strong>
                          <p>{g.title}</p>
                        </div>
                        <Badge tone={g.ozel_ders_aktif ? 'warning' : 'danger'}>
                          {g.ozel_ders_aktif ? 'Özel Ders Devam' : 'Tatil'}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </div>
        )}

        {section === 'notes' && (
          <div className="od-set-stack">
            <section className="od-set-panel">
              <div className="od-set-panel-head">
                <div>
                  <h2>Özel Ders Program Notu</h2>
                  <p>
                    Bu öğrencinin özel ders planlamasına özel koordinatör/yönetici notu.
                  </p>
                </div>
              </div>
              <div className="od-form">
                <div className="od-form-group">
                  <label htmlFor={noteId}>Program Notu</label>
                  <textarea
                    id={noteId}
                    rows={3}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder="Örn. Veli yalnızca hafta içi 16:00 sonrası uygun…"
                  />
                </div>
                <div>
                  <button
                    type="button"
                    className="od-btn od-btn-primary od-btn-sm"
                    disabled={savingProgramNote}
                    onClick={() => onSaveProgramNote(noteDraft)}
                  >
                    {savingProgramNote ? 'Kaydediliyor…' : 'Program Notunu Kaydet'}
                  </button>
                </div>
              </div>
            </section>

            <section className="od-set-panel od-ops-notes-panel">
              <div className="od-set-panel-head">
                <div>
                  <h2>Öğrenci Genel Notları</h2>
                  <p>Öğrenci kartıyla paylaşılan tüm görüşme ve takip notları.</p>
                </div>
              </div>
              <div className="od-ops-notes-embed">
                <NotlarTab ogrenciId={ogrenciId} />
              </div>
            </section>
          </div>
        )}

        {section === 'danger' && (
          <div className="od-set-stack">
            <section className="od-set-panel is-danger-zone">
              <div className="od-set-panel-head">
                <div>
                  <h2>Programı Kapat</h2>
                  <p>
                    Vazgeçilen veya tamamlanan özel ders programını aktif listeden çıkarır.
                    İşlenmiş dersler ve yoklama kayıtları silinmez; sözleşmede özel ders paketi
                    duruyorsa Öğrenci Planları sayfasındaki Eşitle işlemi programı yeniden
                    açabilir.
                  </p>
                </div>
              </div>

              {activePrograms.length > 1 && (
                <div className="od-set-danger-list">
                  {activePrograms.map((p) => {
                    const title =
                      p.premium_paket_ad || p.ozel_ders_paket_ad || `Program #${p.id}`;
                    return (
                      <div key={p.id} className="od-set-danger-row">
                        <div>
                          <strong>{title}</strong>
                          <span>{p.slot_count} şablon dersi</span>
                        </div>
                        <button
                          type="button"
                          className="od-btn od-btn-danger od-btn-sm"
                          disabled={closingProgram}
                          onClick={() => onCloseSingleProgram(p)}
                        >
                          Sadece Bu Paketi Kapat
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="od-set-danger-all">
                <div className="od-set-danger-warn">
                  <IconAlertTriangle size={16} />
                  <span>
                    {activePrograms.length > 1
                      ? `Öğrencinin tüm aktif programları (${activePrograms.length} paket) pasife çekilir ve bugünden sonraki planlı dersler kapatılır.`
                      : 'Aktif program pasife çekilir ve bugünden sonraki planlı dersler kapatılır.'}
                  </span>
                </div>
                <button
                  type="button"
                  className="od-btn od-btn-danger-solid"
                  disabled={closingProgram || activePrograms.length === 0}
                  onClick={onClosePrograms}
                >
                  {closingProgram
                    ? 'Kapatılıyor…'
                    : activePrograms.length > 1
                      ? 'Tüm Aktif Programları Kapat'
                      : 'Programı Kapat'}
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
