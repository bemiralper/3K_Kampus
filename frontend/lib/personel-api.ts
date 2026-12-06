/**
 * Personel Listesi — Excel/CSV dışa aktarma
 */
import { getContextHeaders } from "./api";

export type PersonelExportFilters = {
  q?: string;
  show_inactive?: boolean;
};

function buildExportParams(filters: PersonelExportFilters, format: "csv" | "xlsx"): URLSearchParams {
  const params = new URLSearchParams();
  params.set("format", format);
  if (filters.q) params.set("q", filters.q);
  if (filters.show_inactive) params.set("show_inactive", "true");
  return params;
}

async function downloadPersonelExport(
  filters: PersonelExportFilters,
  format: "csv" | "xlsx",
): Promise<Blob> {
  const params = buildExportParams(filters, format);
  const res = await fetch(`/api/personel/api/export/?${params.toString()}`, {
    credentials: "include",
    headers: getContextHeaders(),
  });
  if (!res.ok) {
    throw new Error(format === "xlsx" ? "Excel dışa aktarma başarısız" : "CSV dışa aktarma başarısız");
  }
  return res.blob();
}

export async function downloadPersonelExportCsv(filters: PersonelExportFilters): Promise<Blob> {
  return downloadPersonelExport(filters, "csv");
}

export async function downloadPersonelExportXlsx(filters: PersonelExportFilters): Promise<Blob> {
  return downloadPersonelExport(filters, "xlsx");
}

async function downloadPersonelIbanExport(
  filters: PersonelExportFilters,
  format: "csv" | "xlsx",
): Promise<Blob> {
  const params = buildExportParams(filters, format);
  const res = await fetch(`/api/personel/api/export/iban/?${params.toString()}`, {
    credentials: "include",
    cache: "no-store",
    headers: getContextHeaders(),
  });
  const contentType = res.headers.get("content-type")?.split(";")[0].trim();
  if (!res.ok) {
    const details = contentType === "application/json" ? await res.json().catch(() => null) : null;
    throw new Error(details?.error || "IBAN listesi indirilemedi.");
  }
  const expectedType = format === "xlsx"
    ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    : "text/csv";
  if (contentType !== expectedType) throw new Error("Sunucu beklenen IBAN dosyasını döndürmedi.");
  const blob = await res.blob();
  if (!blob.size) throw new Error("IBAN dosyası boş.");
  return blob;
}

export async function downloadPersonelIbanExportCsv(filters: PersonelExportFilters): Promise<Blob> {
  return downloadPersonelIbanExport(filters, "csv");
}

export async function downloadPersonelIbanExportXlsx(filters: PersonelExportFilters): Promise<Blob> {
  return downloadPersonelIbanExport(filters, "xlsx");
}
