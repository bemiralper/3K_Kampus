"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import AuraSelect, { type AuraSelectOption } from "@/app/ogrenciler/[id]/components/AuraSelect";
import {
  fetchNotificationEvents,
  NotificationEventCatalog,
} from "@/lib/communication-api";
import {
  EventSlotSelection,
  findEventSlot,
  parsePickerValue,
  pickerValueOf,
  RECIPIENT_LABELS,
} from "./notification-event-utils";

interface NotificationEventPickerProps {
  catalog?: NotificationEventCatalog | null;
  eventKey?: string;
  recipient?: string;
  disabled?: boolean;
  allowEmpty?: boolean;
  emptyLabel?: string;
  id?: string;
  onSelect: (selection: EventSlotSelection | null) => void;
}

export default function NotificationEventPicker({
  catalog: catalogProp,
  eventKey = "",
  recipient = "",
  disabled,
  allowEmpty = true,
  emptyLabel = "Olay seçilmedi (serbest şablon)",
  id = "nbx-event-picker",
  onSelect,
}: NotificationEventPickerProps) {
  const [loaded, setLoaded] = useState<NotificationEventCatalog | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(false);
  const catalog = catalogProp || loaded;

  const loadCatalog = useCallback(() => {
    if (catalogProp) return () => undefined;
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    fetchNotificationEvents()
      .then((data) => {
        if (!cancelled) setLoaded(data);
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded(null);
          setLoadError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [catalogProp]);

  useEffect(() => loadCatalog(), [loadCatalog]);

  const options = useMemo<AuraSelectOption[]>(() => {
    const out: AuraSelectOption[] = [];
    if (allowEmpty) out.push({ value: "", label: loading ? "Yükleniyor…" : emptyLabel });
    const modules = catalog?.modules || [];
    const events = catalog?.events || [];
    for (const mod of modules) {
      const modEvents = events.filter((event) => {
        const sep = mod.key.indexOf(":");
        if (sep > 0) {
          return event.module === mod.key.slice(0, sep) && event.group === mod.key.slice(sep + 1);
        }
        return event.module === mod.key && !event.group;
      });
      for (const event of modEvents) {
        for (const slot of event.slots) {
          const optionValue = pickerValueOf(event.key, slot.recipient_type);
          const role = RECIPIENT_LABELS[slot.recipient_type] || slot.recipient_type;
          out.push({
            value: optionValue,
            label: `${mod.label} · ${event.label} — ${role}`,
          });
        }
      }
    }
    return out;
  }, [catalog, allowEmpty, emptyLabel, loading]);

  const value = pickerValueOf(eventKey, recipient);

  return (
    <div className="sbx-field nbx-field">
      <span className="sbx-label nbx-field-label" id={`${id}-lbl`}>
        Bildirim olayı
      </span>
      <AuraSelect
        id={id}
        value={value}
        options={options}
        disabled={disabled || !catalog}
        ariaLabel="Bildirim olayı"
        size="sm"
        onChange={(nextVal) => {
          const parsed = parsePickerValue(nextVal);
          onSelect(parsed ? findEventSlot(catalog, parsed.eventKey, parsed.recipient) : null);
        }}
      />
      {loadError && (
        <button
          type="button"
          className="sbx-btn is-sm"
          style={{ alignSelf: "flex-start" }}
          onClick={() => {
            loadCatalog();
          }}
        >
          Olay listesini tekrar yükle
        </button>
      )}
    </div>
  );
}
