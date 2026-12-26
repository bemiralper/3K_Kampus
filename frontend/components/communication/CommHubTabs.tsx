"use client";

import { createContext, useContext, useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";

const CommHubEmbedContext = createContext(false);

export function CommHubEmbedProvider({ children }: { children: ReactNode }) {
  return (
    <CommHubEmbedContext.Provider value={true}>
      {children}
    </CommHubEmbedContext.Provider>
  );
}

export function useCommHubEmbedded(): boolean {
  return useContext(CommHubEmbedContext);
}

export interface CommHubTabItem<T extends string> {
  key: T;
  label: string;
  icon?: ReactNode;
  badge?: number | string;
}

interface CommHubTabsProps<T extends string> {
  items: CommHubTabItem<T>[];
  active: T;
  onChange: (key: T) => void;
  ariaLabel: string;
  idPrefix?: string;
}

/**
 * İletişim modülü birleşik sayfa sekmeleri (Aura Soft Glass pill çubuğu).
 * WAI-ARIA Tabs klavye navigasyonu + 320px → 2560px responsive sarmalama.
 */
export default function CommHubTabs<T extends string>({
  items,
  active,
  onChange,
  ariaLabel,
  idPrefix,
}: CommHubTabsProps<T>) {
  const autoId = useId();
  const prefix = idPrefix || autoId;
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const el = tabRefs.current[active];
    if (!el) return;
    el.scrollIntoView?.({ inline: "center", block: "nearest", behavior: "auto" });
  }, [active]);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const count = items.length;
    if (count === 0) return;
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % count;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + count) % count;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = count - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const nextItem = items[nextIdx];
    onChange(nextItem.key);
    tabRefs.current[nextItem.key]?.focus();
  };

  return (
    <div className="comm-hub-tabs-wrap">
      <div className="comm-hub-tabs" role="tablist" aria-label={ariaLabel}>
        {items.map((item, idx) => {
          const isActive = item.key === active;
          return (
            <button
              key={item.key}
              id={`${prefix}-tab-${item.key}`}
              ref={(el) => {
                tabRefs.current[item.key] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`${prefix}-panel-${item.key}`}
              tabIndex={isActive ? 0 : -1}
              className={`comm-hub-tab${isActive ? " is-active" : ""}`}
              onClick={() => onChange(item.key)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
            >
              {item.icon ? <span className="comm-hub-tab-ico" aria-hidden="true">{item.icon}</span> : null}
              <span>{item.label}</span>
              {item.badge != null && item.badge !== "" ? (
                <span className="comm-hub-tab-badge">{item.badge}</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
