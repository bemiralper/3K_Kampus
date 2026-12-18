'use client';

import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import type { StoryCapsule, StoryDetailPair } from '@/lib/student-portal-api';
import FormattedPortalText from '@/components/student/FormattedPortalText';
import StudentDialog from '@/components/student/StudentDialog';

type ParsedBlock =
  | { kind: 'kv'; items: StoryDetailPair[] }
  | { kind: 'callout'; text: string }
  | { kind: 'text'; text: string };

const WARNING_PREFIX_RE = /^(?:⚠️|⚠|❗|🚨|📌)\s*/u;
// Matches lines like "📝 *Sınav:* Barış AYT Türkiye Geneli" or "📅 Tarih: 13.12.2026"
const KV_LINE_RE =
  /^([^\p{L}\p{N}\s*•\-–]{1,4}\s*)?(?:\*{1,2})?([\p{L}\p{N}][\p{L}\p{N}\s./&-]{1,26}?):(?:\*{1,2})?\s+(.+)$/u;

function cleanFormattingMarkers(raw: string): string {
  return raw
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .trim();
}

function parseStoryBody(rawText: string): ParsedBlock[] {
  const normalized = (rawText || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const blocks: ParsedBlock[] = [];
  let textBuffer: string[] = [];
  let kvBuffer: StoryDetailPair[] = [];

  const flushText = () => {
    const joined = textBuffer.join('\n').trim();
    if (joined) blocks.push({ kind: 'text', text: joined });
    textBuffer = [];
  };

  const flushKv = () => {
    if (kvBuffer.length >= 2) {
      blocks.push({ kind: 'kv', items: kvBuffer });
    } else if (kvBuffer.length === 1) {
      const only = kvBuffer[0];
      textBuffer.push(`${only.icon ? `${only.icon} ` : ''}*${only.label}:* ${only.value}`);
    }
    kvBuffer = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      if (kvBuffer.length > 0) flushKv();
      if (textBuffer.length > 0) textBuffer.push('');
      continue;
    }

    if (WARNING_PREFIX_RE.test(trimmed)) {
      flushKv();
      flushText();
      blocks.push({
        kind: 'callout',
        text: trimmed.replace(WARNING_PREFIX_RE, '').trim(),
      });
      continue;
    }

    const kvMatch = trimmed.match(KV_LINE_RE);
    if (kvMatch) {
      const icon = (kvMatch[1] || '').trim();
      const label = cleanFormattingMarkers(kvMatch[2] || '');
      const value = cleanFormattingMarkers(kvMatch[3] || '');
      const isShortField = label.length <= 24 && value.length <= 80 && !/^https?$/i.test(label);
      if (isShortField) {
        flushText();
        kvBuffer.push({ icon: icon || undefined, label, value });
        continue;
      }
    }

    if (kvBuffer.length > 0) flushKv();
    textBuffer.push(rawLine);
  }

  flushKv();
  flushText();
  return blocks;
}

function formatPublishedLabel(iso?: string | null): string {
  if (!iso) return '';
  const hasTime = iso.includes('T');
  const d = new Date(hasTime ? iso : `${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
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

function chipToneClass(tone: StoryCapsule['tone']): string {
  if (tone === 'orange' || tone === 'gold') return 'sp-chip-warm';
  if (tone === 'emerald') return 'sp-chip-emerald';
  return 'sp-chip-accent';
}

export default function StoryDetailModal({
  story,
  onClose,
  onNavigate,
}: {
  story: StoryCapsule;
  onClose: () => void;
  onNavigate: (href: string) => void;
}) {
  const fullText = story.full_body || story.body || '';
  const blocks = useMemo(() => parseStoryBody(fullText), [fullText]);
  const publishedLabel = useMemo(() => formatPublishedLabel(story.published_at), [story.published_at]);

  return (
    <StudentDialog
      title={story.title}
      onClose={onClose}
      className="sp-modal-sheet sp-story-modal"
    >
      <div className="sp-story-modal-head">
        <div className="sp-story-modal-meta">
          <span className={`sp-chip ${chipToneClass(story.tone)}`}>{story.badge}</span>
          {publishedLabel ? (
            <span className="sp-story-modal-date">
              <Calendar size={13} />
              {publishedLabel}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          className="sp-icon-btn"
          onClick={onClose}
          aria-label="Detay penceresini kapat"
        >
          <X size={16} />
        </button>
      </div>

      <h2 className="sp-story-modal-title">{story.title}</h2>

      <div className="sp-story-modal-body">
        {story.details && story.details.length > 0 ? (
          <div className="sp-story-kv-grid">
            {story.details.map((item, idx) => (
              <div key={`${item.label}-${idx}`} className="sp-story-kv-item">
                <span>
                  {item.icon ? `${item.icon} ` : ''}
                  {item.label}
                </span>
                <strong>{item.value}</strong>
              </div>
            ))}
          </div>
        ) : null}

        {blocks.map((block, idx) => {
          if (block.kind === 'kv') {
            return (
              <div key={`kv-${idx}`} className="sp-story-kv-grid">
                {block.items.map((item, kIdx) => (
                  <div key={`${item.label}-${kIdx}`} className="sp-story-kv-item">
                    <span>
                      {item.icon ? `${item.icon} ` : ''}
                      {item.label}
                    </span>
                    <strong>{item.value}</strong>
                  </div>
                ))}
              </div>
            );
          }

          if (block.kind === 'callout') {
            return (
              <div key={`callout-${idx}`} className="sp-story-callout">
                <AlertTriangle size={17} className="sp-story-callout-icon" />
                <div className="sp-story-callout-copy">
                  <FormattedPortalText text={block.text} />
                </div>
              </div>
            );
          }

          return (
            <div key={`text-${idx}`} className="sp-story-prose">
              <FormattedPortalText text={block.text} />
            </div>
          );
        })}

        {story.attachments && story.attachments.length > 0 ? (
          <div className="sp-story-attachments">
            <span className="sp-eyebrow">Ek Dosyalar</span>
            <div className="sp-story-att-list">
              {story.attachments.map((att) => (
                <a
                  key={att.id}
                  href={att.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sp-story-att-chip"
                >
                  {att.is_image ? <ImageIcon size={15} /> : <FileText size={15} />}
                  <span>{att.name}</span>
                  <ExternalLink size={13} />
                </a>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div className="sp-story-modal-footer">
        <button type="button" className="sp-btn sp-btn-ghost" onClick={onClose}>
          Kapat
        </button>
        <button
          type="button"
          className="sp-btn sp-btn-primary"
          onClick={() => {
            const href = story.cta_href;
            onClose();
            onNavigate(href);
          }}
        >
          <span>{story.cta_label}</span>
          <ArrowRight size={15} />
        </button>
      </div>
    </StudentDialog>
  );
}
