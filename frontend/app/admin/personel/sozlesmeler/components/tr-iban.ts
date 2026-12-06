export function normalizeTrIban(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase();
}

export function formatTrIban(value: string): string {
  const compact = normalizeTrIban(value);
  return compact.replace(/(.{4})/g, '$1 ').trim();
}

export function validateTrIbanClient(value: string): string | null {
  const compact = normalizeTrIban(value);
  if (!compact) return null;
  if (!compact.startsWith('TR') || compact.length !== 26 || !/^\d{24}$/.test(compact.slice(2))) {
    return 'IBAN TR ile başlamalı ve boşluksuz 26 karakter olmalıdır.';
  }
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const numStr = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of numStr) {
      remainder = (remainder * 10 + Number(d)) % 97;
    }
  }
  if (remainder !== 1) {
    return 'IBAN doğrulanamadı. Banka hesap numarasını kontrol edin.';
  }
  return null;
}
