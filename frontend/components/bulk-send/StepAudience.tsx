"use client";

import { useMemo, useState } from "react";

import FilterBuilder from "@/app/admin/iletisim/toplu-gonder/FilterBuilder";
import PersonPicker from "@/app/admin/iletisim/toplu-gonder/PersonPicker";
import { CommConfirmDialog, type CommConfirmState } from "@/components/communication/CommDialog";
import {
  applyQuickStart,
  hasAnyFilter,
  includePerson,
  listedIncludes,
  personTypeLabel,
  removeIncluded,
  togglePersonType,
} from "@/app/admin/iletisim/toplu-gonder/audience-utils";
import type {
  AudiencePersonType,
  AudienceQuickStart,
  BulkRecipientHit,
  SavedAudienceItem,
} from "@/lib/communication-api";

import type { BulkSendDraft } from "./useBulkSendDraft";

interface Props {
  draft: BulkSendDraft;
  saved: SavedAudienceItem[];
  onSaveAudience: (name: string) => Promise<void>;
  onDeleteSaved: (id: string) => Promise<void>;
}

const FALLBACK_QUICK: AudienceQuickStart[] = [
  { key: "veli", label: "Tüm veliler", person_types: ["veli"], hint: "Aktif öğrencilerin velileri" },
  { key: "ogrenci", label: "Tüm öğrenciler", person_types: ["ogrenci"], hint: "Telefonu olan aktif öğrenciler" },
  { key: "personel", label: "Tüm personel", person_types: ["personel"], hint: "Aktif çalışanlar" },
];

/** Telefonda kaç hazır kitle kartı açık gelir; kalanı "Tüm hazır kitleler" ile açılır. */
const MOBILE_TILE_COUNT = 4;

const FALLBACK_TYPES = [
  { key: "ogrenci" as const, label: "Öğrenci" },
  { key: "veli" as const, label: "Veli" },
  { key: "personel" as const, label: "Personel" },
];

/** 1. adım — kitleyi kur: hazır kitle, kişi türü, kişi ekleme, filtre. */
export default function StepAudience({
  draft,
  saved,
  onSaveAudience,
  onDeleteSaved,
}: Props) {
  const { query, setQuery, personTypes, catalog, isCoach, preview, previewLoading, pickedLabels, setPickedLabels } = draft;
  const [saveName, setSaveName] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);
  const [tilesExpanded, setTilesExpanded] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  const [confirm, setConfirm] = useState<CommConfirmState | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const liveCount = previewLoading ? null : preview?.deliverable_count ?? 0;

  const quickStarts = useMemo(() => {
    const list = catalog?.quick_starts?.length ? catalog.quick_starts : FALLBACK_QUICK;
    return list.filter((item) => !isCoach || !item.person_types.includes("personel"));
  }, [catalog, isCoach]);

  const availableTypes = useMemo(() => {
    const list = catalog?.person_types?.length ? catalog.person_types : FALLBACK_TYPES;
    return list.filter((type) => !isCoach || type.key !== "personel");
  }, [catalog, isCoach]);

  const included = listedIncludes(query);
  const includedKeys = useMemo(
    () => new Set(included.map((person) => `${person.kind}:${person.id}`)),
    [included],
  );

  const activeQuickKey = useMemo(() => {
    if (hasAnyFilter(query) || included.length) return null;
    const signature = [...personTypes].sort().join("|");
    return quickStarts.find(
      (item) => !item.add_field && [...item.person_types].sort().join("|") === signature,
    )?.key ?? null;
  }, [query, included.length, personTypes, quickStarts]);

  const addPeople = (hits: BulkRecipientHit[]) => {
    let next = query;
    const labels = { ...pickedLabels };
    for (const hit of hits) {
      next = includePerson(next, hit.kind, hit.id);
      labels[`${hit.kind}:${hit.id}`] = hit.label;
    }
    setPickedLabels(labels);
    setQuery(next);
  };

  const canSave = !isCoach && (personTypes.length > 0 || included.length > 0);

  return (
    <div className="bss-step">
      <section className="bss-panel">
        <header className="bss-panel-head">
          <div>
            <h3>Hazır kitle</h3>
            <p>Bir kalıpla başlayın, aşağıda daraltın.</p>
          </div>
          {!isCoach && saved.length > 0 && (
            <button
              type="button"
              className={`bss-saved-toggle${savedOpen ? " is-on" : ""}`}
              aria-expanded={savedOpen}
              onClick={() => setSavedOpen((v) => !v)}
            >
              Kayıtlı kitleler ({saved.length})
            </button>
          )}
        </header>
        {!isCoach && saved.length > 0 && savedOpen && (
          <div className="bss-saved">
            <div className="bss-saved-list">
              {saved.map((item) => (
                <span key={item.id} className="bss-saved-chip">
                  <button
                    type="button"
                    onClick={() => {
                      setQuery({ ...item.query, audience_type: "query" });
                      setSavedOpen(false);
                    }}
                    title={item.description || item.name}
                  >
                    {item.name}
                    {item.counts?.deliverable_count != null && (
                      <em>{item.counts.deliverable_count.toLocaleString("tr-TR")}</em>
                    )}
                  </button>
                  <button
                    type="button"
                    className="bss-saved-x"
                    aria-label={`${item.name} kitlesini sil`}
                    onClick={() =>
                      setConfirm({
                        title: "Kayıtlı kitleyi sil",
                        description: `"${item.name}" kayıtlı kitlesi silinecek.`,
                        confirmLabel: "Sil",
                        danger: true,
                        onConfirm: async () => {
                          setDeleteBusy(true);
                          try {
                            await onDeleteSaved(item.id);
                          } finally {
                            setDeleteBusy(false);
                            setConfirm(null);
                          }
                        },
                      })
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
        <div className={`bss-tiles${tilesExpanded ? " is-expanded" : ""}`} role="group" aria-label="Hazır kitleler">
          {quickStarts.map((item, index) => {
            const on = activeQuickKey === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={on}
                className={`bss-tile${on ? " is-on" : ""}${index >= MOBILE_TILE_COUNT && !on ? " is-extra" : ""}`}
                onClick={() => setQuery(applyQuickStart(item.person_types, item.add_field, item.add_value))}
              >
                <strong>{item.label}</strong>
                <span>{item.hint || item.person_types.map(personTypeLabel).join(" · ")}</span>
              </button>
            );
          })}
        </div>
        {quickStarts.length > MOBILE_TILE_COUNT && (
          <button
            type="button"
            className="bss-link bss-tiles-more"
            aria-expanded={tilesExpanded}
            onClick={() => setTilesExpanded((value) => !value)}
          >
            {tilesExpanded ? "Daha az göster" : `Tüm hazır kitleler (${quickStarts.length})`}
          </button>
        )}
      </section>

      <section className="bss-panel">
        <header className="bss-panel-head">
          <div>
            <h3>Kişi türü</h3>
            <p>Mesaj kimlere gidecek? Birden fazla seçebilirsiniz.</p>
          </div>
        </header>
        <div className="bss-seg" role="group" aria-label="Kişi türü">
          {availableTypes.map((type) => {
            const on = personTypes.includes(type.key);
            return (
              <button
                key={type.key}
                type="button"
                className={`bss-seg-btn${on ? " is-on" : ""}`}
                aria-pressed={on}
                onClick={() => setQuery({
                  ...query,
                  person_types: togglePersonType(personTypes, type.key as AudiencePersonType),
                })}
              >
                {type.label}
              </button>
            );
          })}
        </div>
      </section>

      <section className="bss-panel">
        <header className="bss-panel-head">
          <div>
            <h3>Filtre</h3>
            <p>Şube, sınıf, koç, paket gibi alanlarla daraltın.</p>
          </div>
          {hasAnyFilter(query) && (
            <button
              type="button"
              className="bss-link"
              onClick={() => setQuery({ ...query, tree: { join: "or", groups: [] } })}
            >
              Filtreleri temizle
            </button>
          )}
        </header>
        {personTypes.length > 0 ? (
          <FilterBuilder
            query={query}
            catalog={catalog}
            personTypes={personTypes}
            onChange={setQuery}
            liveCount={liveCount}
          />
        ) : (
          <p className="bss-hint">Filtre için önce bir kişi türü seçin.</p>
        )}
      </section>

      <section className="bss-panel">
        <header className="bss-panel-head">
          <div>
            <h3>Tek tek kişi ekle</h3>
            <p>Filtreye girmeyen kişileri isimle ekleyin. Öğrenci adı yazınca velileri de listelenir.</p>
          </div>
          {included.length > 0 && <span className="bss-count-badge">{included.length} kişi</span>}
        </header>
        <PersonPicker
          embedded
          allowPersonel={!isCoach}
          addedKeys={includedKeys}
          onPickMany={addPeople}
          onRemove={(hit) => setQuery(removeIncluded(query, hit.kind, hit.id))}
        >
          {included.length > 0 && (
            <div className="bss-chips" aria-label="Eklenen kişiler">
              {included.map((person) => {
                const key = `${person.kind}:${person.id}`;
                const label = pickedLabels[key] || `${personTypeLabel(person.kind)} #${person.id}`;
                return (
                  <span key={key} className={`bss-chip is-${person.kind}`}>
                    <b>{label}</b>
                    <small>{personTypeLabel(person.kind)}</small>
                    <button
                      type="button"
                      aria-label={`${label} kişisini kaldır`}
                      onClick={() => setQuery(removeIncluded(query, person.kind, person.id))}
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </PersonPicker>
      </section>

      <div className="bss-step-foot">
        {canSave && (
          <div className="bss-save">
            <input
              className="bss-input"
              aria-label="Kayıtlı kitle adı"
              placeholder="Bu kitleyi kaydet (ör. 9. sınıf velileri)"
              value={saveName}
              onChange={(event) => setSaveName(event.target.value)}
              onKeyDown={async (event) => {
                if (event.key !== "Enter" || !saveName.trim() || saveBusy) return;
                event.preventDefault();
                setSaveBusy(true);
                try {
                  await onSaveAudience(saveName.trim());
                  setSaveName("");
                } catch {
                  // toast üst bileşende gösterilir
                } finally {
                  setSaveBusy(false);
                }
              }}
            />
            <button
              type="button"
              className="bss-btn"
              disabled={!saveName.trim() || saveBusy}
              onClick={async () => {
                setSaveBusy(true);
                try {
                  await onSaveAudience(saveName.trim());
                  setSaveName("");
                } catch {
                  // Hata üst bileşen tarafından toast ile gösterilir; girilen isim korunur.
                } finally {
                  setSaveBusy(false);
                }
              }}
            >
              {saveBusy ? "Kaydediliyor…" : "Kaydet"}
            </button>
          </div>
        )}
      </div>

      <CommConfirmDialog state={confirm} busy={deleteBusy} onClose={() => setConfirm(null)} />
    </div>
  );
}
