const base = '/admin/personel/sozlesmeler';

type Query = Record<string, string | string[] | undefined>;
export type BordroDonemi = { year: number; month: number };
type Kaynak = 'puantaj' | 'odeme-onay';

export function readBordroDonemi(query?: Query): BordroDonemi | undefined {
  const year = Number(query?.yil);
  const month = Number(query?.ay);
  if (typeof query?.yil !== 'string' || typeof query.ay !== 'string') return;
  if (!/^\d{4}$/.test(query.yil) || !/^\d{1,2}$/.test(query.ay) || year < 2000 || month < 1 || month > 12) return;
  return { year, month };
}

export function odemeGecmisiHref(personelId: number, kaynak: Kaynak, year: number, month: number) {
  return `${base}/personel-detay/${personelId}?kaynak=${kaynak}&yil=${year}&ay=${month}`;
}

export function odemeGecmisiGeriHref(query?: Query) {
  const contract = query?.sozlesme;
  if (typeof contract === 'string' && /^\d+$/.test(contract) && Number.isSafeInteger(Number(contract)) && Number(contract) > 0) {
    return `${base}/${contract}`;
  }

  const kaynak = query?.kaynak === 'odeme-onay' ? 'odeme-onay' : 'puantaj';
  const period = readBordroDonemi(query);
  return `${base}/${kaynak}${period ? `?yil=${period.year}&ay=${period.month}` : ''}`;
}
