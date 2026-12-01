import type { KalemRowInput, StudentPackageSelection, PackageCatalog } from "./types";
import { deriveBillableItems } from "./derive";

/**
 * Seçim → kalem satır girdileri.
 * Finans hesabı (hesaplaKalem) burada yapılmaz; SozlesmeOlusturClient mergeKalemRow kullanır.
 */
export function mapSelectionToKalemInputs(
  selection: StudentPackageSelection,
  catalog: PackageCatalog,
  priceOverrides?: Map<string, { fiyat: number; kdv_orani: number; kalem_adi?: string }>,
): KalemRowInput[] {
  const items = deriveBillableItems(selection, catalog);
  return items.map((item) => {
    const override = priceOverrides?.get(item.key);
    return {
      key: item.key,
      kalem_turu: item.kalem_turu,
      paket_turu: item.paket_turu,
      kalem_id: item.kalem_id,
      kalem_adi: override?.kalem_adi ?? item.kalem_adi,
      fiyat: override?.fiyat ?? item.fiyat,
      kdv_orani: override?.kdv_orani ?? item.kdv_orani,
    };
  });
}
