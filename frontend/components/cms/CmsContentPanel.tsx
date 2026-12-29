'use client';

import { useCallback, useEffect, useState } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  websiteAdminApi,
  websiteCmsV2Api,
  type CmsContentEntry,
} from '@/lib/website-api';
import { contentKindLabel, contentStatusLabel, statusBadgeClass } from '@/lib/cms/cms-labels';
import SortableList from './SortableList';
import CmsContentEditor, {
  EMPTY_CONTENT_EDITOR,
  entryToEditor,
  type ContentEditorState,
} from './CmsContentEditor';

type Props = {
  onMessage: (msg: string, type?: 'success' | 'error') => void;
};

const KINDS = [
  { value: '', label: 'Tümü' },
  { value: 'duyuru', label: 'Duyuru' },
  { value: 'haber', label: 'Haber' },
  { value: 'blog', label: 'Blog' },
  { value: 'etkinlik', label: 'Etkinlik' },
];

const LIMIT_OPTIONS = [3, 4, 6, 9, 12];

export default function CmsContentPanel({ onMessage }: Props) {
  const [items, setItems] = useState<CmsContentEntry[]>([]);
  const [kind, setKind] = useState('');
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<ContentEditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [homeLimit, setHomeLimit] = useState(6);
  const [limitSaving, setLimitSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await websiteCmsV2Api.listContent(kind || undefined);
    setLoading(false);
    if (res.success && res.data) setItems(res.data);
    else onMessage(res.error || 'İçerik yüklenemedi', 'error');
  }, [kind, onMessage]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    void (async () => {
      const res = await websiteAdminApi.getSettings();
      if (res.success && res.data?.anasayfa_duyuru_limit) {
        setHomeLimit(res.data.anasayfa_duyuru_limit);
      }
    })();
  }, []);

  const saveHomeLimit = async (value: number) => {
    const next = Math.max(1, Math.min(12, value));
    setHomeLimit(next);
    setLimitSaving(true);
    const res = await websiteAdminApi.updateSettings({ anasayfa_duyuru_limit: next });
    setLimitSaving(false);
    if (res.success) onMessage(`Anasayfada ${next} duyuru kartı gösterilecek`);
    else onMessage(res.error || 'Ayar kaydedilemedi', 'error');
  };

  const openCreate = () => setEditor({ ...EMPTY_CONTENT_EDITOR, kind: kind || 'duyuru' });

  const openEdit = async (item: CmsContentEntry) => {
    const res = await websiteCmsV2Api.getContent(item.id);
    const full = res.success && res.data ? res.data : item;
    setEditor(entryToEditor(full));
    if (!res.success) onMessage(res.error || 'İçerik açılamadı', 'error');
  };

  const remove = async (item: CmsContentEntry) => {
    if (!confirm(`"${item.title}" silinsin mi?`)) return;
    const res = await websiteCmsV2Api.deleteContent(item.id);
    if (res.success) {
      onMessage('İçerik silindi');
      await load();
    } else onMessage(res.error || 'Silinemedi', 'error');
  };

  const persistOrder = async (ordered: CmsContentEntry[]) => {
    const payload = ordered.map((it, idx) => ({ id: it.id, sira: idx }));
    const res = await websiteCmsV2Api.reorderContent(payload);
    if (res.success) onMessage('Sıralama kaydedildi');
    else onMessage(res.error || 'Sıralama kaydedilemedi', 'error');
  };

  return (
    <div className="wam-panel">
      <div className="wam-panel-header">
        <div>
          <h3>İçerik</h3>
          <p>⠿ tutamacından sürükleyerek sıralayın; duyuru, haber, blog ve etkinlikleri yönetin.</p>
        </div>
        <div className="cms-header-actions">
          <select value={kind} onChange={(e) => setKind(e.target.value)} className="cms-select">
            {KINDS.map((k) => (
              <option key={k.value || 'all'} value={k.value}>{k.label}</option>
            ))}
          </select>
          <button type="button" className="cms-btn cms-btn-primary cms-btn-sm" onClick={openCreate}>+ Yeni İçerik</button>
        </div>
      </div>

      <div className="cms-home-limit-bar">
        <label htmlFor="anasayfa-duyuru-limit">
          Anasayfada gösterilecek kart sayısı
        </label>
        <select
          id="anasayfa-duyuru-limit"
          className="cms-select"
          value={homeLimit}
          disabled={limitSaving}
          onChange={(e) => void saveHomeLimit(Number(e.target.value))}
        >
          {LIMIT_OPTIONS.map((n) => (
            <option key={n} value={n}>{n} kart</option>
          ))}
        </select>
        <span className="cms-home-limit-hint">Sıralamadaki ilk {homeLimit} içerik anasayfada görünür.</span>
      </div>

      <div className="wam-panel-body">
        {loading ? (
          <PageLoadingCard variant="inline" label="İçerikler yükleniyor…" />
        ) : (
          <SortableList
            items={items}
            getKey={(item) => item.id}
            onChange={setItems}
            onReorderComplete={(ordered) => void persistOrder(ordered)}
            emptyMessage='Henüz içerik yok. "+ Yeni İçerik" ile başlayın.'
            renderItem={(item, _index, handle) => (
              <div className="cms-content-row-inner">
                {handle}
                <span className="cms-content-title">{item.title}</span>
                <span className="cms-content-kind">{contentKindLabel(item.kind)}</span>
                <span className={`cms-badge ${statusBadgeClass(item.status)}`}>{contentStatusLabel(item.status)}</span>
                {item.is_pinned && <span className="cms-badge cms-badge--info">Sabit</span>}
                <span className="cms-content-views">{item.view_count ?? 0} görüntülenme</span>
                <span className="cms-content-actions">
                  <button type="button" className="cms-btn cms-btn-ghost cms-btn-sm" onClick={() => void openEdit(item)}>Düzenle</button>
                  <button type="button" className="cms-btn cms-btn-danger cms-btn-sm" onClick={() => void remove(item)}>Sil</button>
                </span>
              </div>
            )}
          />
        )}
      </div>

      {editor && (
        <div className="cms-drawer-overlay">
          <div className="cms-drawer cms-drawer--wide cms-drawer--content" role="dialog" aria-modal="true">
            <div className="cms-drawer-head">
              <div>
                <h3>{editor.id ? 'İçeriği Düzenle' : 'Yeni İçerik'}</h3>
                <p className="cms-drawer-sub">Kapatmak için ✕ veya İptal kullanın — dışarı tıklayınca kapanmaz.</p>
              </div>
              <button
                type="button"
                className="cms-drawer-close"
                onClick={() => !saving && setEditor(null)}
                aria-label="Kapat"
              >
                ✕
              </button>
            </div>
            <div className="cms-drawer-body">
              <CmsContentEditor
                editor={editor}
                setEditor={setEditor}
                saving={saving}
                setSaving={setSaving}
                onMessage={onMessage}
                onSaved={load}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
