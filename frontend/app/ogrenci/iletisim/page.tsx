'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  Bell,
  BookOpen,
  CalendarCheck,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Image as ImageIcon,
  Megaphone,
  MessageCircle,
  Paperclip,
  Search,
  Send,
  X,
} from 'lucide-react';
import FormattedPortalText from '@/components/student/FormattedPortalText';
import {
  studentPortalApi,
  type AnnouncementFeedItem,
  type AnnouncementsResponse,
  type StudentMessagesResponse,
} from '@/lib/student-portal-api';
import {
  fetchPortalCached,
  getCachedPortalData,
  invalidatePortalCache,
  setPortalCacheData,
} from '@/lib/student-portal-cache';
import { useStudentPortal } from '@/lib/student-portal-context';

const INBOX_PAGE_SIZE = 15;

function parsePortalDate(isoOrDate: string, publishedAt?: string): Date | null {
  const raw = publishedAt || isoOrDate;
  if (!raw) return null;
  const d = new Date(raw.includes('T') ? raw : `${raw}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatTurkishDateTime(isoOrDate: string, publishedAt?: string): string {
  const raw = publishedAt || isoOrDate;
  const d = parsePortalDate(isoOrDate, publishedAt);
  if (!d) return isoOrDate || '';
  const hasTime = Boolean(raw && raw.includes('T'));
  const datePart = d.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  if (!hasTime) return datePart;
  const timePart = d.toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return timePart === '00:00' ? datePart : `${datePart} · ${timePart}`;
}

function dateGroupLabelTR(isoOrDate: string, publishedAt?: string): string {
  const d = parsePortalDate(isoOrDate, publishedAt);
  if (!d) return 'Diğer';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const itemDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.floor((startOfToday.getTime() - itemDay.getTime()) / 86_400_000);
  if (diffDays <= 0) return 'Bugün';
  if (diffDays === 1) return 'Dün';
  if (diffDays < 7) return 'Bu Hafta';
  const monthYear = d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
  return monthYear.charAt(0).toLocaleUpperCase('tr-TR') + monthYear.slice(1);
}

function chatDayLabelTR(createdAt: string): string {
  const d = parsePortalDate(createdAt);
  if (!d) return '';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const itemDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.floor((startOfToday.getTime() - itemDay.getTime()) / 86_400_000);
  if (diffDays === 0) return 'Bugün';
  if (diffDays === 1) return 'Dün';
  return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
}

function chatTimeTR(createdAt: string): string {
  const d = parsePortalDate(createdAt);
  if (!d) return createdAt.slice(11, 16);
  return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'K';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr-TR');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr-TR');
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function categoryVisual(category?: string) {
  switch (category) {
    case 'sinav':
      return {
        icon: GraduationCap,
        chipClass: 'sp-chip-warm',
        accent: 'var(--sp-warm)',
        soft: 'var(--sp-warm-soft)',
        label: 'Sınav & Sonuç',
      };
    case 'odev':
      return {
        icon: BookOpen,
        chipClass: 'sp-chip-accent',
        accent: 'var(--sp-accent)',
        soft: 'var(--sp-accent-soft)',
        label: 'Ödev & Ders Planı',
      };
    case 'yoklama':
      return {
        icon: CalendarCheck,
        chipClass: 'sp-chip',
        accent: '#0ea5e9',
        soft: 'rgba(14, 165, 233, 0.14)',
        label: 'Yoklama & Kampüs',
      };
    default:
      return {
        icon: Megaphone,
        chipClass: 'sp-chip-emerald',
        accent: 'var(--sp-emerald)',
        soft: 'var(--sp-emerald-soft)',
        label: 'Duyuru & Ders Notu',
      };
  }
}

function StudentCoachAndAnnouncementsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setPortalCounters } = useStudentPortal();
  const explicitTab = searchParams.get('tab');
  const [tab, setTab] = useState<'koc' | 'duyurular'>(
    explicitTab === 'koc' ? 'koc' : 'duyurular',
  );

  const [thread, setThread] = useState<StudentMessagesResponse | null>(() =>
    getCachedPortalData<StudentMessagesResponse>('messages'),
  );
  const [announcements, setAnnouncements] = useState<AnnouncementsResponse | null>(() =>
    getCachedPortalData<AnnouncementsResponse>('announcements'),
  );
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [onlyWithAttachments, setOnlyWithAttachments] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(INBOX_PAGE_SIZE);
  const [expandedItemKey, setExpandedItemKey] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(
    () =>
      !getCachedPortalData<StudentMessagesResponse>('messages') &&
      !getCachedPortalData<AnnouncementsResponse>('announcements'),
  );
  const [markingAnnouncementsRead, setMarkingAnnouncementsRead] = useState(false);
  const [announcementReadError, setAnnouncementReadError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatListRef = useRef<HTMLDivElement>(null);
  const initialChatScrollDoneRef = useRef(false);

  const changeTab = useCallback(
    (next: 'koc' | 'duyurular') => {
      setTab(next);
      router.replace(`/ogrenci/iletisim?tab=${next}`, { scroll: false });
    },
    [router],
  );

  useEffect(() => {
    if (explicitTab === 'duyurular') {
      setTab('duyurular');
    } else if (explicitTab === 'koc') {
      setTab('koc');
    }
  }, [explicitTab]);

  useEffect(() => {
    setVisibleCount(INBOX_PAGE_SIZE);
  }, [selectedCategory, onlyUnread, onlyWithAttachments, searchQuery]);

  const loadAll = useCallback(
    async (opts?: { force?: boolean }) => {
      const cachedMsg = getCachedPortalData<StudentMessagesResponse>('messages');
      const cachedAnn = getCachedPortalData<AnnouncementsResponse>('announcements');
      if ((cachedMsg || cachedAnn) && !opts?.force) {
        if (cachedMsg) setThread(cachedMsg);
        if (cachedAnn) setAnnouncements(cachedAnn);
        setLoading(false);
      } else if (!cachedMsg && !cachedAnn) {
        setLoading(true);
      }
      setLoadError(null);
      try {
        const [msgRes, annRes] = await Promise.all([
          fetchPortalCached('messages', () => studentPortalApi.messages(true), {
            force: opts?.force ?? true,
          }),
          fetchPortalCached('announcements', () => studentPortalApi.announcements(), {
            force: opts?.force,
          }),
        ]);
        setThread(msgRes);
        setAnnouncements(annRes);
        setPortalCounters({
          unreadCoach: msgRes.unread_count,
          unreadAnnouncements: annRes.unread_count,
        });
      } catch (err) {
        if (!cachedMsg && !cachedAnn) {
          setLoadError(err instanceof Error ? err.message : 'İletişim verileri yüklenemedi.');
        }
      } finally {
        setLoading(false);
      }
    },
    [setPortalCounters],
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (tab !== 'koc') {
      initialChatScrollDoneRef.current = false;
      return;
    }
    const listEl = chatListRef.current;
    const isNearBottom =
      !listEl ||
      !initialChatScrollDoneRef.current ||
      listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 110;
    if (isNearBottom) {
      chatEndRef.current?.scrollIntoView({
        behavior: initialChatScrollDoneRef.current ? 'smooth' : 'auto',
      });
      initialChatScrollDoneRef.current = true;
    }
  }, [tab, thread?.messages.length]);

  // Canlı koç sohbeti: sekme görünürken 20 sn aralıkla sessiz senkronizasyon
  useEffect(() => {
    if (tab !== 'koc') return;
    let active = true;
    const syncMessages = async () => {
      if (!active || document.visibilityState !== 'visible' || navigator.onLine === false) {
        return;
      }
      try {
        const fresh = await studentPortalApi.messages(true);
        if (!active) return;
        setPortalCacheData('messages', fresh);
        setPortalCounters({ unreadCoach: fresh.unread_count });
        setThread((prev) => {
          const prevLastId = prev?.messages[prev.messages.length - 1]?.id ?? null;
          const freshLastId = fresh.messages[fresh.messages.length - 1]?.id ?? null;
          if (
            prev &&
            prev.messages.length === fresh.messages.length &&
            prevLastId === freshLastId &&
            prev.can_send === fresh.can_send
          ) {
            return prev;
          }
          return fresh;
        });
      } catch {
        /* transient network failure ignored during background sync */
      }
    };
    const intervalId = window.setInterval(syncMessages, 20_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void syncMessages();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [tab, setPortalCounters]);

  const sendMessageNow = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setSendError(null);
    try {
      const created = await studentPortalApi.sendMessage(text);
      setDraft('');
      setThread((prev) => {
        if (!prev) return prev;
        const next = { ...prev, messages: [...prev.messages, created] };
        setPortalCacheData('messages', next);
        return next;
      });
      invalidatePortalCache(['home']);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Mesaj gönderilemedi. Tekrar deneyin.');
    } finally {
      setSending(false);
    }
  };

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    await sendMessageNow();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessageNow();
    }
  };

  const markAnnouncementsRead = useCallback(
    async (ids?: Array<number | string>) => {
      if (markingAnnouncementsRead) return;
      setMarkingAnnouncementsRead(true);
      setAnnouncementReadError(null);
      try {
        const updated = await studentPortalApi.markAnnouncementsRead(ids);
        setAnnouncements(updated);
        setPortalCacheData('announcements', updated);
        invalidatePortalCache(['home']);
        setPortalCounters({ unreadAnnouncements: updated.unread_count });
      } catch {
        setAnnouncementReadError('Duyurular okundu olarak işaretlenemedi. Tekrar deneyin.');
      } finally {
        setMarkingAnnouncementsRead(false);
      }
    },
    [markingAnnouncementsRead, setPortalCounters],
  );

  const handleToggleCard = (ann: AnnouncementFeedItem) => {
    const itemKey = ann.item_key || String(ann.id);
    const willOpen = expandedItemKey !== itemKey;
    setExpandedItemKey(willOpen ? itemKey : null);
    if (willOpen && !ann.is_read) {
      void markAnnouncementsRead([ann.item_key || ann.id]);
    }
  };

  const attachmentsTotalCount = useMemo(
    () => (announcements?.items || []).filter((it) => (it.attachments?.length || 0) > 0).length,
    [announcements],
  );

  const filteredItems = useMemo(() => {
    const list = announcements?.items || [];
    const q = searchQuery.trim().toLocaleLowerCase('tr-TR');
    return list.filter((it) => {
      if (selectedCategory !== 'ALL' && (it.category || 'duyuru') !== selectedCategory) {
        return false;
      }
      if (onlyUnread && it.is_read) return false;
      if (onlyWithAttachments && (it.attachments?.length || 0) === 0) return false;
      if (q) {
        const hay = `${it.title} ${it.content} ${it.summary} ${(it.attachments || [])
          .map((a) => a.name)
          .join(' ')}`.toLocaleLowerCase('tr-TR');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [announcements, onlyUnread, onlyWithAttachments, searchQuery, selectedCategory]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );

  const groupedVisibleItems = useMemo(() => {
    const groups: Array<{ label: string; items: AnnouncementFeedItem[] }> = [];
    for (const item of visibleItems) {
      const label = dateGroupLabelTR(item.published_date, item.published_at);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(item);
      } else {
        groups.push({ label, items: [item] });
      }
    }
    return groups;
  }, [visibleItems]);

  const remainingCount = Math.max(0, filteredItems.length - visibleCount);
  const hasActiveFilters =
    selectedCategory !== 'ALL' || onlyUnread || onlyWithAttachments || searchQuery.trim().length > 0;

  return (
    <div className="sp-stack" style={{ gap: 16 }}>
      {/* Tek, Sade ve Kompakt Üst Başlık */}
      <section className="sp-card sp-comm-header-card">
        <div className="sp-comm-header-top">
          <div>
            <span className="sp-eyebrow">İletişim &amp; Kampüs Akışı</span>
            <h1 style={{ margin: '2px 0 0', fontSize: 21 }}>İletişim Merkezi</h1>
          </div>

          <div className="sp-exam-seg-toggle" role="tablist" aria-label="İletişim sekmesi">
            <button
              type="button"
              role="tab"
              className="sp-exam-seg-btn"
              data-active={tab === 'duyurular' ? '1' : '0'}
              aria-selected={tab === 'duyurular'}
              onClick={() => changeTab('duyurular')}
            >
              <Bell size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
              Gelen Kutusu
              {announcements?.unread_count ? (
                <span className="sp-comm-seg-badge">{announcements.unread_count}</span>
              ) : null}
            </button>
            <button
              type="button"
              role="tab"
              className="sp-exam-seg-btn"
              data-active={tab === 'koc' ? '1' : '0'}
              aria-selected={tab === 'koc'}
              onClick={() => changeTab('koc')}
            >
              <MessageCircle size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
              {thread?.coach?.full_name ? `Koçum (${thread.coach.full_name})` : 'Koçumla Sohbet'}
              {thread?.unread_count ? (
                <span className="sp-comm-seg-badge">{thread.unread_count}</span>
              ) : null}
            </button>
          </div>
        </div>
      </section>

      {loading ? (
        <PageLoadingCard label="İletişim verileri yükleniyor…" />
      ) : loadError ? (
        <div className="sp-card sp-empty-box" role="alert">
          <Bell size={30} />
          <p>{loadError}</p>
          <button
            type="button"
            className="sp-btn sp-btn-primary sp-btn-sm"
            onClick={() => loadAll({ force: true })}
          >
            Tekrar Dene
          </button>
        </div>
      ) : tab === 'koc' ? (
        /* SEKME 2: MODERN KOÇ SOHBETİ */
        <section className="sp-card sp-chat-shell">
          <div className="sp-chat-head">
            <div className="sp-chat-head-left">
              {thread?.coach?.photo_url ? (
                <img
                  src={thread.coach.photo_url}
                  alt={thread.coach.full_name}
                  className="sp-comm-avatar-img"
                />
              ) : (
                <div className="sp-comm-avatar">
                  {thread?.coach ? initialsOf(thread.coach.full_name) : 'K'}
                </div>
              )}
              <div>
                <strong className="sp-chat-coach-name">
                  {thread?.coach ? thread.coach.full_name : 'Koç Ataması Bekleniyor'}
                </strong>
                <span className="sp-chat-coach-role">
                  {thread?.can_send ? 'Akademik Koçun · Doğrudan Mesaj' : 'Birincil koç atanmamış'}
                </span>
              </div>
            </div>
            {thread?.can_send ? (
              <span className="sp-chat-online-tag">
                <span className="sp-chat-online-dot" />
                Aktif
              </span>
            ) : null}
          </div>

          {!thread?.can_send ? (
            <div className="sp-empty-box" style={{ padding: '42px 20px' }}>
              <MessageCircle size={30} color="var(--sp-muted)" />
              <p style={{ margin: '8px 0 0' }}>
                Şu anda aktif bir koç ataman görünmüyor. Koçun tanımlandığında buradan doğrudan
                mesajlaşabilirsin.
              </p>
            </div>
          ) : (
            <div className="sp-chat-box">
              <div className="sp-chat-messages" ref={chatListRef}>
                {thread.messages.length === 0 ? (
                  <div className="sp-chat-empty">
                    <div className="sp-chat-empty-ic">
                      <MessageCircle size={24} />
                    </div>
                    <strong>Sohbet hazır</strong>
                    <p>
                      Koçun <strong>{thread.coach?.full_name}</strong> ile tüm mesajlaşmaların
                      burada saklanır. Aşağıdan ilk mesajını yazabilirsin.
                    </p>
                  </div>
                ) : (
                  thread.messages.map((msg, idx) => {
                    const mine = msg.sender_kind === 'student';
                    const dayLabel = chatDayLabelTR(msg.created_at);
                    const prevDayLabel =
                      idx > 0 ? chatDayLabelTR(thread.messages[idx - 1].created_at) : null;
                    const showDaySep = dayLabel && dayLabel !== prevDayLabel;
                    return (
                      <div key={msg.id} className="sp-chat-item-wrap">
                        {showDaySep ? (
                          <div className="sp-chat-day-sep">
                            <span>{dayLabel}</span>
                          </div>
                        ) : null}
                        <div className="sp-bubble" data-mine={mine ? '1' : '0'}>
                          <FormattedPortalText text={msg.body} compact />
                          <span className="sp-bubble-meta">
                            {chatTimeTR(msg.created_at)}
                            {mine ? (msg.read_by_coach ? ' · ✓✓' : ' · ✓') : ''}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              <div className="sp-chat-composer-wrap">
                <form onSubmit={handleSend} className="sp-chat-composer">
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder="Mesaj yaz…"
                    maxLength={2000}
                    rows={1}
                    aria-label="Koçuna mesaj yaz"
                  />
                  <button
                    type="submit"
                    className="sp-btn sp-btn-primary sp-chat-send-btn"
                    disabled={sending || !draft.trim()}
                    aria-label="Mesajı gönder"
                  >
                    <Send size={15} />
                    <span>{sending ? 'Gönderiliyor…' : 'Gönder'}</span>
                  </button>
                </form>
                {sendError ? (
                  <div className="sp-inline-error" role="alert" aria-live="polite" style={{ marginTop: 8 }}>
                    {sendError}
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </section>
      ) : (
        /* SEKME 1: MODERN GELEN KUTUSU & KAMPÜS DUYURULARI */
        <section className="sp-card sp-inbox-card-shell">
          {announcementReadError ? (
            <div className="sp-inline-error" role="alert" style={{ marginBottom: 12 }}>
              {announcementReadError}
            </div>
          ) : null}

          {/* Tek Temiz Araç Çubuğu: Arama + Ekli/Yeni Filtreleri + Tek Satır Kategori Hapları */}
          {announcements && announcements.items.length > 0 ? (
            <div className="sp-inbox-toolbar">
              <div className="sp-inbox-search-row">
                <div className="sp-inbox-search-box">
                  <Search size={15} className="sp-inbox-search-ic" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Sınav, karne, ödev veya ders notu ara…"
                    aria-label="Mesaj veya duyuru ara"
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      className="sp-inbox-search-clear"
                      onClick={() => setSearchQuery('')}
                      aria-label="Aramayı temizle"
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                </div>

                <div className="sp-inbox-quick-actions">
                  {attachmentsTotalCount > 0 ? (
                    <button
                      type="button"
                      className="sp-pill"
                      data-active={onlyWithAttachments ? '1' : '0'}
                      onClick={() => setOnlyWithAttachments((v) => !v)}
                    >
                      <Paperclip size={13} style={{ marginRight: 4, verticalAlign: -2 }} />
                      Ekli ({attachmentsTotalCount})
                    </button>
                  ) : null}
                  {announcements.unread_count > 0 ? (
                    <>
                      <button
                        type="button"
                        className="sp-pill"
                        data-active={onlyUnread ? '1' : '0'}
                        onClick={() => setOnlyUnread((v) => !v)}
                      >
                        Yeni ({announcements.unread_count})
                      </button>
                      <button
                        type="button"
                        className="sp-btn sp-btn-secondary sp-btn-sm"
                        onClick={() => void markAnnouncementsRead()}
                        disabled={markingAnnouncementsRead}
                      >
                        <CheckCheck size={14} />
                        <span>Tümünü Okundu</span>
                      </button>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="sp-scroll-row">
                <button
                  type="button"
                  className="sp-pill"
                  style={{ flexShrink: 0 }}
                  data-active={selectedCategory === 'ALL' ? '1' : '0'}
                  onClick={() => setSelectedCategory('ALL')}
                >
                  Tümü ({announcements.items.length})
                </button>
                {(announcements.categories || []).map((cat) => (
                  <button
                    key={cat.code}
                    type="button"
                    className="sp-pill"
                    style={{ flexShrink: 0 }}
                    data-active={selectedCategory === cat.code ? '1' : '0'}
                    onClick={() => setSelectedCategory(cat.code)}
                  >
                    {cat.label} ({cat.count})
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {filteredItems.length === 0 ? (
            <div className="sp-empty-box" style={{ padding: '32px 16px' }}>
              <Bell size={30} />
              <p>
                {hasActiveFilters
                  ? 'Seçili filtre veya aramaya uygun mesaj bulunamadı.'
                  : 'Henüz yayınlanmış aktif mesaj veya duyuru bulunmuyor.'}
              </p>
              {hasActiveFilters ? (
                <button
                  type="button"
                  className="sp-btn sp-btn-secondary sp-btn-sm"
                  onClick={() => {
                    setSelectedCategory('ALL');
                    setOnlyUnread(false);
                    setOnlyWithAttachments(false);
                    setSearchQuery('');
                  }}
                >
                  Filtreleri Temizle
                </button>
              ) : null}
            </div>
          ) : (
            <div className="sp-inbox-groups">
              {groupedVisibleItems.map((group) => (
                <div key={group.label} className="sp-inbox-group">
                  <div className="sp-inbox-group-head">
                    <span>{group.label}</span>
                  </div>

                  <div className="sp-stack" style={{ gap: 10 }}>
                    {group.items.map((ann) => {
                      const vis = categoryVisual(ann.category);
                      const IconComp = vis.icon;
                      const attachments = ann.attachments || [];
                      const highlights = ann.highlights || [];
                      const itemKey = ann.item_key || String(ann.id);
                      const isOpen = expandedItemKey === itemKey;

                      return (
                        <article
                          key={itemKey}
                          className="sp-inbox-item"
                          data-unread={!ann.is_read ? '1' : '0'}
                          data-open={isOpen ? '1' : '0'}
                          style={{
                            borderLeftColor: !ann.is_read ? vis.accent : undefined,
                          }}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            aria-expanded={isOpen}
                            className="sp-inbox-item-trigger"
                            onClick={() => handleToggleCard(ann)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleToggleCard(ann);
                              }
                            }}
                          >
                            <span
                              className="sp-inbox-item-ic"
                              style={{ background: vis.soft, color: vis.accent }}
                            >
                              <IconComp size={17} />
                            </span>

                            <div className="sp-inbox-item-main">
                              <div className="sp-inbox-item-meta">
                                <span className={`sp-chip ${vis.chipClass}`} style={{ fontSize: 11 }}>
                                  {ann.category_label || vis.label}
                                </span>
                                {ann.recipient_channel === 'veli_hatti' ? (
                                  <span className="sp-inbox-subtle-tag">Veli Bilgilendirmesi</span>
                                ) : null}
                                {!ann.is_read ? (
                                  <span className="sp-chip sp-chip-emerald" style={{ fontSize: 10.5 }}>
                                    Yeni
                                  </span>
                                ) : null}
                                <span className="sp-inbox-item-date">
                                  {formatTurkishDateTime(ann.published_date, ann.published_at)}
                                </span>
                              </div>

                              <strong className="sp-inbox-item-title">{ann.title}</strong>

                              {/* Yapısal Özet Çipleri (Sınav tarihi/salon/sıra, ödev teslimi, yoklama) */}
                              {highlights.length > 0 ? (
                                <div className="sp-inbox-highlights">
                                  {highlights.map((h, hIdx) => (
                                    <span key={`${itemKey}-hl-${hIdx}`} className="sp-inbox-hl-chip">
                                      <span>{h.icon}</span>
                                      <span>{h.text}</span>
                                    </span>
                                  ))}
                                </div>
                              ) : null}

                              {!isOpen && (ann.summary || ann.content) ? (
                                <p className="sp-inbox-preview">{ann.summary || ann.content}</p>
                              ) : null}

                              {/* Kapalı kartta bile tek-tık Ek Dosya (PDF / Görsel) şeridi */}
                              {!isOpen && attachments.length > 0 ? (
                                <div
                                  className="sp-inbox-att-mini-row"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {attachments.slice(0, 2).map((att) => (
                                    <a
                                      key={att.id}
                                      href={att.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="sp-inbox-att-mini"
                                      title={`${att.name} — yeni sekmede aç`}
                                    >
                                      {att.is_image ? (
                                        <ImageIcon size={13} />
                                      ) : (
                                        <FileText size={13} />
                                      )}
                                      <span>
                                        {att.is_pdf
                                          ? 'PDF Aç'
                                          : att.is_image
                                            ? 'Görseli Aç'
                                            : att.name}
                                      </span>
                                      <ExternalLink size={11} />
                                    </a>
                                  ))}
                                  {attachments.length > 2 ? (
                                    <span className="sp-inbox-subtle-tag">
                                      +{attachments.length - 2} ek
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>

                            <span className="sp-inbox-chevron" aria-hidden="true">
                              {isOpen ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                            </span>
                          </div>

                          {isOpen ? (
                            <div className="sp-inbox-detail">
                              <FormattedPortalText text={ann.content || ann.summary} />

                              {attachments.length > 0 ? (
                                <div className="sp-inbox-att-list">
                                  {attachments.map((att) => (
                                    <div key={att.id} className="sp-inbox-att-row">
                                      {att.is_image ? (
                                        <ImageIcon size={15} style={{ color: 'var(--sp-accent)', flexShrink: 0 }} />
                                      ) : (
                                        <FileText size={15} style={{ color: 'var(--sp-warm)', flexShrink: 0 }} />
                                      )}
                                      <span className="sp-inbox-att-name" title={att.name}>
                                        {att.name}
                                      </span>
                                      {att.file_size > 0 ? (
                                        <small style={{ color: 'var(--sp-muted)' }}>
                                          ({formatFileSize(att.file_size)})
                                        </small>
                                      ) : null}
                                      <a
                                        href={att.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="sp-chip sp-chip-accent"
                                        style={{ textDecoration: 'none', cursor: 'pointer' }}
                                      >
                                        <ExternalLink size={12} /> Aç
                                      </a>
                                      <a
                                        href={att.url}
                                        download={att.name}
                                        className="sp-chip"
                                        style={{ textDecoration: 'none', cursor: 'pointer' }}
                                      >
                                        <Download size={12} /> İndir
                                      </a>
                                    </div>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}

              {remainingCount > 0 ? (
                <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 4 }}>
                  <button
                    type="button"
                    className="sp-btn sp-btn-secondary sp-btn-sm"
                    onClick={() => setVisibleCount((c) => c + INBOX_PAGE_SIZE)}
                  >
                    <ChevronDown size={14} />
                    <span>Daha Fazla Göster ({remainingCount} kayıt daha)</span>
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export default function StudentCoachAndAnnouncementsPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="İletişim sayfası yükleniyor…" />}>
      <StudentCoachAndAnnouncementsInner />
    </Suspense>
  );
}
