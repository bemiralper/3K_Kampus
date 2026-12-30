"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Ghost, GraduationCap, Loader2, Search, ShieldAlert, Users, X } from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import {
  fetchImpersonateCandidates,
  fetchStudentImpersonateCandidates,
  startImpersonation,
  startStudentImpersonation,
  type ImpersonateCandidate,
  type ImpersonateTargetType,
  type StudentImpersonateCandidate,
} from "@/lib/profile-api";
import { clearPortalCache } from "@/lib/student-portal-cache";
import { resolveMediaUrl } from "@/lib/resolve-media-url";

const PORTAL_FILTERS = [
  { id: "", label: "Tümü" },
  { id: "coach", label: "Koç" },
  { id: "muhasebe", label: "Muhasebe" },
  { id: "teacher", label: "Öğretmen" },
  { id: "admin", label: "Yönetici" },
];

const MIN_QUERY_LEN = 2;
const PAGE_STEP = 10;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase("tr-TR");
  }
  return name.slice(0, 2).toLocaleUpperCase("tr-TR") || "K";
}

export default function GhostModeTab({
  initialTarget = "personel",
}: {
  initialTarget?: ImpersonateTargetType;
}) {
  const { checkAuth } = useAuth();
  const [targetType, setTargetType] = useState<ImpersonateTargetType>(initialTarget);
  const [query, setQuery] = useState("");
  const [portalFilter, setPortalFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searched, setSearched] = useState(false);
  const [personelList, setPersonelList] = useState<ImpersonateCandidate[]>([]);
  const [studentList, setStudentList] = useState<StudentImpersonateCandidate[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    setTargetType(initialTarget);
    setQuery("");
    setPersonelList([]);
    setStudentList([]);
    setTotal(0);
    setHasMore(false);
    setSearched(false);
    setError(null);
  }, [initialTarget]);

  const trimmedQuery = query.trim();
  const hasMinQuery = trimmedQuery.length >= MIN_QUERY_LEN;

  const runSearch = useCallback(
    async (opts: { offset: number; append: boolean; q: string }) => {
      const seq = ++reqSeqRef.current;
      if (opts.append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      if (targetType === "student") {
        const res = await fetchStudentImpersonateCandidates(opts.q, {
          limit: PAGE_STEP,
          offset: opts.offset,
        });
        if (seq !== reqSeqRef.current) return;
        if (res.success) {
          const rows = res.candidates || [];
          setStudentList((prev) => (opts.append ? [...prev, ...rows] : rows));
          setTotal(res.total ?? rows.length);
          setHasMore(Boolean(res.has_more));
          setSearched(true);
        } else {
          setError(res.error || "Öğrenci araması başarısız.");
        }
      } else {
        const res = await fetchImpersonateCandidates(opts.q, portalFilter, {
          limit: PAGE_STEP,
          offset: opts.offset,
        });
        if (seq !== reqSeqRef.current) return;
        if (res.success) {
          const rows = res.candidates || [];
          setPersonelList((prev) => (opts.append ? [...prev, ...rows] : rows));
          setTotal(res.total ?? rows.length);
          setHasMore(Boolean(res.has_more));
          setSearched(true);
        } else {
          setError(res.error || "Personel araması başarısız.");
        }
      }

      if (seq === reqSeqRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [targetType, portalFilter],
  );

  useEffect(() => {
    if (!hasMinQuery) {
      reqSeqRef.current += 1;
      setLoading(false);
      setLoadingMore(false);
      setSearched(false);
      setPersonelList([]);
      setStudentList([]);
      setTotal(0);
      setHasMore(false);
      setError(null);
      return;
    }

    const timer = setTimeout(() => {
      void runSearch({ offset: 0, append: false, q: trimmedQuery });
    }, 200);

    return () => clearTimeout(timer);
  }, [hasMinQuery, trimmedQuery, runSearch]);

  const currentCount = targetType === "student" ? studentList.length : personelList.length;

  const handleLoadMore = () => {
    if (!hasMinQuery) return;
    void runSearch({ offset: currentCount, append: true, q: trimmedQuery });
  };

  const handleClear = () => {
    setQuery("");
    inputRef.current?.focus();
  };

  const handleSwitchType = (next: ImpersonateTargetType) => {
    setTargetType(next);
    setQuery("");
    setPortalFilter("");
    setError(null);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleEnterPersonel = async (personelId: number, portal?: string) => {
    const key = `p:${personelId}:${portal || "default"}`;
    setBusyKey(key);
    setError(null);
    const res = await startImpersonation(personelId, portal);
    if (!res.success) {
      setError(res.error || "Hayalet giriş başlatılamadı.");
      setBusyKey(null);
      return;
    }
    await checkAuth();
    window.location.assign(res.redirect_path || "/dashboard");
  };

  const handleEnterStudent = async (ogrenciId: number) => {
    const key = `s:${ogrenciId}`;
    setBusyKey(key);
    setError(null);
    clearPortalCache();
    const res = await startStudentImpersonation(ogrenciId);
    if (!res.success) {
      setError(res.error || "Öğrenci hayalet giriş başlatılamadı.");
      setBusyKey(null);
      return;
    }
    await checkAuth();
    window.location.assign(res.redirect_path || "/ogrenci");
  };

  return (
    <div className="apf-tab-body">
      <div className="apf-section-head">
        <h3>Hayalet Kullanıcı (Personel & Öğrenci Gözünden Görünüm)</h3>
        <p>
          Tüm liste yüklenmez; aşağıdan en az {MIN_QUERY_LEN} karakter yazarak aradığınız personeli
          veya öğrenciyi bulup çıkan sonuçtan tek tıkla giriş yapın.
        </p>
      </div>

      <div className="apf-ghost-notice" role="note">
        <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden />
        <div>
          <strong>Denetim Kaydı Aktif:</strong> Tüm hayalet giriş ve çıkışlar sistem güvenlik
          günlüğüne (asıl yönetici + hedef kullanıcı) kaydedilir. Geçici şifre ekranları hayalet
          modda atlanır; yöneticinin 30 dk oturum kilidi korunur.
        </div>
      </div>

      {/* Personel / Öğrenci Seçimi */}
      <div className="apf-filter-pills" role="tablist" aria-label="Hayalet giriş hedef türü">
        <button
          type="button"
          role="tab"
          aria-selected={targetType === "personel"}
          className={`apf-pill-btn ${targetType === "personel" ? "is-active" : ""}`}
          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          onClick={() => handleSwitchType("personel")}
        >
          <Users size={14} aria-hidden />
          <span>Personel</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={targetType === "student"}
          className={`apf-pill-btn ${targetType === "student" ? "is-active" : ""}`}
          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          onClick={() => handleSwitchType("student")}
        >
          <GraduationCap size={14} aria-hidden />
          <span>Öğrenci</span>
        </button>
      </div>

      {error ? (
        <div className="apf-alert is-error" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      <div className="apf-ghost-toolbar">
        <div className="apf-input-wrap apf-ghost-search">
          <span className="apf-input-lead">
            <Search size={16} aria-hidden />
          </span>
          <input
            ref={inputRef}
            type="text"
            className="apf-input has-trail"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              targetType === "student"
                ? "Öğrenci adı, okul no, sınıf veya kullanıcı adı yazın…"
                : "Personel adı, kullanıcı adı, e-posta veya şube yazın…"
            }
            aria-label={targetType === "student" ? "Öğrenci ara" : "Personel ara"}
          />
          {query ? (
            <button
              type="button"
              className="apf-eye"
              onClick={handleClear}
              aria-label="Aramayı temizle"
            >
              <X size={15} />
            </button>
          ) : null}
        </div>

        {targetType === "personel" ? (
          <div className="apf-filter-pills" role="group" aria-label="Portal filtresi">
            {PORTAL_FILTERS.map((f) => (
              <button
                key={f.id || "all"}
                type="button"
                className={`apf-pill-btn ${portalFilter === f.id ? "is-active" : ""}`}
                onClick={() => setPortalFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {!hasMinQuery ? (
        <div className="apf-empty-box">
          <Search
            size={20}
            style={{ display: "block", margin: "0 auto 8px", opacity: 0.55 }}
            aria-hidden
          />
          {targetType === "student" ? (
            <span>
              Öğrenci portalına girmek için yukarıdan ad, soyad, okul no veya sınıf yazın
              (en az {MIN_QUERY_LEN} karakter).
            </span>
          ) : (
            <span>
              Personel hesabına girmek için yukarıdan ad, soyad, kullanıcı adı veya şube yazın
              (en az {MIN_QUERY_LEN} karakter).
            </span>
          )}
        </div>
      ) : loading ? (
        <div className="apf-empty-box">
          <Loader2
            size={18}
            className="animate-spin"
            style={{ display: "inline", marginRight: 8, verticalAlign: -3 }}
            aria-hidden
          />
          <span>{targetType === "student" ? "Öğrenciler aranıyor…" : "Personeller aranıyor…"}</span>
        </div>
      ) : searched && currentCount === 0 ? (
        <div className="apf-empty-box">
          &ldquo;{trimmedQuery}&rdquo; ile eşleşen{" "}
          {targetType === "student" ? "portal hesabı açık öğrenci" : "aktif kullanıcı hesaplı personel"}{" "}
          bulunamadı.
        </div>
      ) : (
        <>
          <div className="apf-ghost-summary">
            <span>
              <strong>{total}</strong> sonuçtan <strong>{currentCount}</strong> tanesi listeleniyor
            </span>
          </div>

          <div className="apf-ghost-scroll">
            <div className="apf-ghost-list">
              {targetType === "student"
                ? studentList.map((student) => {
                    const photoUrl = resolveMediaUrl(student.fotograf);
                    const isBusy = busyKey === `s:${student.ogrenci_id}`;
                    return (
                      <div key={student.ogrenci_id} className="apf-ghost-row">
                        <div className="apf-ghost-person">
                          <div className="apf-ghost-avatar">
                            {photoUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={photoUrl} alt={student.tam_ad} />
                            ) : (
                              getInitials(student.tam_ad)
                            )}
                          </div>
                          <div className="apf-ghost-person-info">
                            <span className="apf-ghost-person-name">{student.tam_ad}</span>
                            <div className="apf-ghost-person-meta">
                              <span>@{student.username}</span>
                              {student.okul_no ? <span>· No: {student.okul_no}</span> : null}
                              {student.sinif_ad ? <span>· {student.sinif_ad}</span> : null}
                              {student.sube_ad ? <span>· {student.sube_ad}</span> : null}
                            </div>
                            <div className="apf-ghost-roles">
                              <span className="apf-ghost-role-chip">Öğrenci Portalı</span>
                              {student.must_change_password ? (
                                <span className="apf-ghost-role-chip">İlk şifre bekliyor</span>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        <div className="apf-ghost-actions">
                          <button
                            type="button"
                            className="apf-ghost-enter-btn"
                            disabled={busyKey !== null}
                            onClick={() => void handleEnterStudent(student.ogrenci_id)}
                          >
                            {isBusy ? (
                              <Loader2 size={14} className="animate-spin" aria-hidden />
                            ) : (
                              <Ghost size={14} aria-hidden />
                            )}
                            <span>Hayalet Giriş</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                : personelList.map((person) => {
                    const photoUrl = resolveMediaUrl(person.fotograf);
                    const hasMultiPortals = person.portals.length > 1;
                    const primaryKey = `p:${person.personel_id}:default`;
                    return (
                      <div key={person.personel_id} className="apf-ghost-row">
                        <div className="apf-ghost-person">
                          <div className="apf-ghost-avatar">
                            {photoUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={photoUrl} alt={person.tam_ad} />
                            ) : (
                              getInitials(person.tam_ad)
                            )}
                          </div>
                          <div className="apf-ghost-person-info">
                            <span className="apf-ghost-person-name">{person.tam_ad}</span>
                            <div className="apf-ghost-person-meta">
                              <span>@{person.username}</span>
                              {person.sube_ad ? <span>· {person.sube_ad}</span> : null}
                              {person.kurum_ad ? <span>({person.kurum_ad})</span> : null}
                            </div>
                            {person.roles.length > 0 ? (
                              <div className="apf-ghost-roles">
                                {person.roles.map((r) => (
                                  <span key={r.code} className="apf-ghost-role-chip">
                                    {r.name}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </div>

                        <div className="apf-ghost-actions">
                          {hasMultiPortals ? (
                            person.portals.map((portal) => {
                              const key = `p:${person.personel_id}:${portal.code}`;
                              const isBusy = busyKey === key;
                              const isPrimary = portal.code === person.default_portal;
                              return (
                                <button
                                  key={portal.code}
                                  type="button"
                                  className={`apf-ghost-enter-btn ${isPrimary ? "" : "is-alt"}`}
                                  disabled={busyKey !== null}
                                  onClick={() =>
                                    void handleEnterPersonel(person.personel_id, portal.code)
                                  }
                                >
                                  {isBusy ? (
                                    <Loader2 size={13} className="animate-spin" aria-hidden />
                                  ) : (
                                    <Ghost size={13} aria-hidden />
                                  )}
                                  <span>{portal.label.replace(/ Paneli$/, "")}</span>
                                </button>
                              );
                            })
                          ) : (
                            <button
                              type="button"
                              className="apf-ghost-enter-btn"
                              disabled={busyKey !== null}
                              onClick={() =>
                                void handleEnterPersonel(person.personel_id, person.default_portal)
                              }
                            >
                              {busyKey === primaryKey ||
                              busyKey === `p:${person.personel_id}:${person.default_portal}` ? (
                                <Loader2 size={14} className="animate-spin" aria-hidden />
                              ) : (
                                <Ghost size={14} aria-hidden />
                              )}
                              <span>Hayalet Giriş</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
            </div>
          </div>

          {hasMore ? (
            <div className="apf-ghost-more-wrap">
              <button
                type="button"
                className="apf-btn apf-btn-ghost"
                disabled={loadingMore}
                onClick={handleLoadMore}
              >
                {loadingMore ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
                <span>
                  {loadingMore
                    ? "Yükleniyor…"
                    : `Daha Fazla Göster (${Math.min(PAGE_STEP, total - currentCount)} / ${total - currentCount} kalan)`}
                </span>
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
