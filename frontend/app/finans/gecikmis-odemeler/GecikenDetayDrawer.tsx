"use client";

import { useState } from "react";
import Link from "next/link";
import {
  CalendarOutlined,
  CheckOutlined,
  CopyOutlined,
  DollarOutlined,
  HistoryOutlined,
  MailOutlined,
  PhoneOutlined,
  RightOutlined,
  UserOutlined,
  WalletOutlined,
  WhatsAppOutlined,
} from "@ant-design/icons";
import FinansFormDrawer from "@/components/finans/FinansFormDrawer";
import { useOgrenciPath } from "@/components/ogrenci/OgrenciPathProvider";
import { fmtDate, fmtTL } from "@/components/finans/FinansFilterBar";
import type { OverduePaymentDetail, OverduePaymentItem } from "../types/overdue-types";

interface GecikenDetayDrawerProps {
  item: OverduePaymentItem | null;
  detail: OverduePaymentDetail | null;
  loading: boolean;
  odemeHref: (path?: string) => string;
  onClose: () => void;
  onTahsilat: (taksitId?: number) => void;
  onWhatsapp: () => void;
  onCall: () => void;
}

function delayBadgeStyle(days: number): { bg: string; color: string; border: string } {
  if (days > 30) return { bg: "#fef2f2", color: "#b91c1c", border: "#fecaca" };
  if (days >= 16) return { bg: "#fff7ed", color: "#c2410c", border: "#fed7aa" };
  if (days >= 8) return { bg: "#fffbeb", color: "#b45309", border: "#fde68a" };
  return { bg: "#fefce8", color: "#a16207", border: "#fef08a" };
}

function QuickLinkCard({
  href,
  icon,
  title,
  subtitle,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 transition hover:border-blue-300 hover:bg-blue-50/40"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 transition group-hover:bg-blue-100 group-hover:text-blue-700">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-slate-800">{title}</span>
        <span className="block truncate text-[11px] text-slate-500">{subtitle}</span>
      </span>
      <RightOutlined className="text-[10px] text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-600" />
    </Link>
  );
}

export default function GecikenDetayDrawer({
  item,
  detail,
  loading,
  odemeHref,
  onClose,
  onTahsilat,
  onWhatsapp,
  onCall,
}: GecikenDetayDrawerProps) {
  const { href: ogrenciHref } = useOgrenciPath();
  const [copied, setCopied] = useState(false);

  if (!item) return null;

  const finans = detail?.finans;
  const iletisim = detail?.iletisim;
  const gecmis = detail?.gecmis;
  const taksitler = detail?.geciken_taksitler ?? [];

  const sozlesmeTutari = finans?.sozlesme_tutari ?? item.sozlesme_tutari;
  const toplamOdenen = finans?.toplam_odenen ?? item.toplam_odenen;
  const kalanBorc = finans?.kalan_borc ?? item.toplam_kalan_borc;
  const gecikenTutar = finans?.geciken_tutar ?? item.toplam_gecikmis_tutar;
  const gecikenAdet = finans?.geciken_taksit_sayisi ?? item.taksit_sayisi ?? 1;
  const sonTahsilatTarihi = finans?.son_tahsilat_tarihi ?? item.son_tahsilat_tarihi;
  const sonTahsilatTutari = finans?.son_tahsilat_tutari ?? item.son_tahsilat_tutari;
  const odemeOrani =
    sozlesmeTutari > 0
      ? Math.min(100, Math.max(0, Math.round((toplamOdenen / sozlesmeTutari) * 100)))
      : 0;

  const telefon = iletisim?.telefon ?? item.veli_telefon;
  const veliAdi = iletisim?.veli ?? item.veli_adi;
  const email = iletisim?.email ?? item.veli_email;

  const metaParts = [
    item.ogrenci_no ? `No: ${item.ogrenci_no}` : null,
    item.sube_ad || null,
    item.sinif_ad || null,
  ].filter(Boolean) as string[];

  const badge = delayBadgeStyle(item.gecikme_gun);

  const handleCopyPhone = async () => {
    if (!telefon) return;
    try {
      await navigator.clipboard.writeText(telefon);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  };

  return (
    <FinansFormDrawer
      open
      onClose={onClose}
      title={item.ogrenci_adi}
      subtitle={
        gecikenAdet > 1
          ? `${item.sozlesme_no} · ${gecikenAdet} geciken taksit`
          : `${item.sozlesme_no} · Taksit #${item.taksit_no}`
      }
      wide
      footer={
        <div className="flex w-full items-center gap-2">
          <button
            type="button"
            className="fd-btn fd-btn--emerald flex-1 justify-center gap-1.5 whitespace-nowrap"
            onClick={() => onTahsilat(taksitler[0]?.taksit_id ?? item.taksit_id)}
          >
            <DollarOutlined /> Tahsilat Al
          </button>
          <button
            type="button"
            className="fd-btn gap-1.5 whitespace-nowrap"
            onClick={onWhatsapp}
          >
            <WhatsAppOutlined style={{ color: "#16a34a" }} /> WhatsApp
          </button>
          <button
            type="button"
            className="fd-btn gap-1.5 whitespace-nowrap disabled:opacity-45"
            onClick={onCall}
            disabled={!telefon}
          >
            <PhoneOutlined /> Ara
          </button>
        </div>
      }
    >
      {loading ? (
        <div className="space-y-4 py-4">
          <div className="h-20 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-28 animate-pulse rounded-xl bg-slate-100" />
        </div>
      ) : (
        <div className="space-y-5">
          {/* Durum ve öğrenci meta şeridi */}
          {(metaParts.length > 0 || item.gecikme_gun > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                {metaParts.map((part) => (
                  <span
                    key={part}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-600"
                  >
                    {part}
                  </span>
                ))}
              </div>
              {item.gecikme_gun > 0 && (
                <span
                  className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                  style={{
                    background: badge.bg,
                    color: badge.color,
                    border: `1px solid ${badge.border}`,
                  }}
                >
                  {item.gecikme_gun} gün gecikmiş
                </span>
              )}
            </div>
          )}

          {/* Finansal özet */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-red-50/70 p-3">
                <div className="text-[11px] font-medium text-red-700/80">Geciken Tutar</div>
                <div className="mt-0.5 text-lg font-extrabold tabular-nums text-red-700">
                  {fmtTL(gecikenTutar)}
                </div>
                <div className="mt-0.5 text-[11px] text-red-700/75">
                  {gecikenAdet} geciken taksit
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-[11px] font-medium text-slate-500">Toplam Kalan Borç</div>
                <div className="mt-0.5 text-lg font-extrabold tabular-nums text-slate-900">
                  {fmtTL(kalanBorc)}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  Sözleşme {fmtTL(sozlesmeTutari)}
                </div>
              </div>
            </div>

            <div className="mt-3.5">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-slate-500">
                  Ödenen <strong className="font-semibold text-slate-800">{fmtTL(toplamOdenen)}</strong>
                </span>
                <span className="font-semibold tabular-nums text-slate-700">%{odemeOrani}</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${odemeOrani}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                <span>Son tahsilat</span>
                <span className="font-medium text-slate-700">
                  {sonTahsilatTarihi
                    ? `${fmtDate(sonTahsilatTarihi)}${sonTahsilatTutari != null ? ` · ${fmtTL(sonTahsilatTutari)}` : ""}`
                    : "Henüz ödeme yok"}
                </span>
              </div>
            </div>
          </section>

          {/* Geciken taksitler */}
          {taksitler.length > 0 && (
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                  Geciken Taksitler ({taksitler.length})
                </h4>
                <span className="text-[11px] text-slate-400">Eskiden yeniye</span>
              </div>
              <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
                {taksitler.map((t) => {
                  const tBadge = delayBadgeStyle(t.gecikme_gun);
                  return (
                    <div
                      key={t.taksit_id}
                      data-testid={`drawer-taksit-${t.taksit_id}`}
                      className="flex items-center justify-between gap-2 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-800">
                            Taksit #{t.taksit_no}
                          </span>
                          <span className="text-xs text-slate-500">{fmtDate(t.vade_tarihi)}</span>
                          {t.gecikme_gun > 0 && (
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{ background: tBadge.bg, color: tBadge.color }}
                            >
                              {t.gecikme_gun}g
                            </span>
                          )}
                        </div>
                        {t.odenen_tutar > 0 && (
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            Kısmi ödendi: {fmtTL(t.odenen_tutar)} / {fmtTL(t.tutar)}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <span className="text-xs font-bold tabular-nums text-red-700">
                          {fmtTL(t.kalan_tutar)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onTahsilat(t.taksit_id)}
                          className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-100"
                        >
                          Tahsilat
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Veli & İletişim */}
          <section>
            <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">
              Veli & İletişim
            </h4>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-slate-800">
                    {veliAdi || "Veli bilgisi yok"}
                  </div>
                  <div className="mt-0.5 text-xs tabular-nums text-slate-500">
                    {telefon || "Telefon kayıtlı değil"}
                  </div>
                </div>
                {telefon && (
                  <button
                    type="button"
                    onClick={handleCopyPhone}
                    aria-label="Telefonu kopyala"
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100"
                  >
                    {copied ? (
                      <>
                        <CheckOutlined style={{ color: "#16a34a" }} /> Kopyalandı
                      </>
                    ) : (
                      <>
                        <CopyOutlined /> Kopyala
                      </>
                    )}
                  </button>
                )}
              </div>

              {(email || gecmis?.son_whatsapp || item.already_sent_24h) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                  {email && (
                    <span className="inline-flex items-center gap-1">
                      <MailOutlined /> {email}
                    </span>
                  )}
                  {gecmis?.son_whatsapp && (
                    <span className="inline-flex items-center gap-1">
                      <WhatsAppOutlined style={{ color: "#16a34a" }} /> Son hatırlatma:{" "}
                      <strong className="font-medium text-slate-700">
                        {fmtDate(gecmis.son_whatsapp)}
                      </strong>
                    </span>
                  )}
                  {item.already_sent_24h && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                      Son 24 saatte hatırlatma gönderildi
                    </span>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Hızlı bağlantılar */}
          <section>
            <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">
              Hızlı Bağlantılar
            </h4>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <QuickLinkCard
                href={`${odemeHref()}?sozlesme=${item.sozlesme_id}&sub=odeme-plani`}
                icon={<CalendarOutlined />}
                title="Ödeme Planı"
                subtitle="Tüm taksitler ve plan"
              />
              <QuickLinkCard
                href={`${odemeHref()}?sozlesme=${item.sozlesme_id}&sub=tahsilatlar`}
                icon={<HistoryOutlined />}
                title="Tahsilat Geçmişi"
                subtitle="Ödemeler ve makbuzlar"
              />
              {item.ogrenci_id && (
                <>
                  <QuickLinkCard
                    href={`${ogrenciHref(String(item.ogrenci_id))}?tab=finans`}
                    icon={<WalletOutlined />}
                    title="Öğrenci Finansı"
                    subtitle="Tüm sözleşmeler ve özet"
                  />
                  <QuickLinkCard
                    href={ogrenciHref(String(item.ogrenci_id))}
                    icon={<UserOutlined />}
                    title="Öğrenci Profili"
                    subtitle="Kayıt, sınıf ve devam"
                  />
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </FinansFormDrawer>
  );
}
