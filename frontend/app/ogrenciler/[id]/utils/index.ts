// Öğrenci detay sayfası yardımcı fonksiyonları

// Avatar gradient colors
export function getAvatarGradient(name: string): string {
  const gradients = [
    'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
    'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)',
    'linear-gradient(135deg, #8E2DE2 0%, #4A00E0 100%)',
    'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)',
    'linear-gradient(135deg, #FF6B6B 0%, #FF8E53 100%)',
    'linear-gradient(135deg, #00C9FF 0%, #92FE9D 100%)',
  ];
  const index = name.charCodeAt(0) % gradients.length;
  return gradients[index];
}

// Get initials from name
export function getInitials(ad: string, soyad: string): string {
  return `${ad.charAt(0)}${soyad.charAt(0)}`.toLocaleUpperCase('tr-TR');
}

// Calculate age from birth date (DD.MM.YYYY format)
export function calculateAge(birthDate: string): number | null {
  if (!birthDate) return null;
  const parts = birthDate.split('.');
  if (parts.length !== 3) return null;
  const day = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const year = parseInt(parts[2], 10);
  if (!Number.isFinite(day) || !Number.isFinite(month) || !Number.isFinite(year)) return null;
  const birth = new Date(year, month - 1, day);
  if (
    Number.isNaN(birth.getTime()) ||
    birth.getFullYear() !== year ||
    birth.getMonth() !== month - 1 ||
    birth.getDate() !== day
  ) {
    return null;
  }
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const monthDiff = today.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age >= 0 ? age : null;
}

// Format phone number for WhatsApp link
export function formatWhatsAppLink(phone: string): string {
  let cleaned = phone.replace(/\D/g, '');
  if (cleaned.startsWith('0090') && cleaned.length >= 14) cleaned = cleaned.slice(4);
  else if (cleaned.startsWith('90') && cleaned.length >= 12) cleaned = cleaned.slice(2);
  while (cleaned.startsWith('0')) cleaned = cleaned.slice(1);
  return `https://wa.me/90${cleaned}`;
}

// Format phone number for display (0XXX XXX XX XX)
export function formatPhoneDisplay(phone: string): string {
  if (!phone) return '-';
  let cleaned = phone.replace(/\D/g, '');
  if (cleaned.startsWith('0090') && cleaned.length >= 14) cleaned = cleaned.slice(4);
  else if (cleaned.startsWith('90') && cleaned.length >= 12) cleaned = cleaned.slice(2);
  while (cleaned.startsWith('0')) cleaned = cleaned.slice(1);
  if (cleaned.length === 10) {
    return `0${cleaned.slice(0, 3)} ${cleaned.slice(3, 6)} ${cleaned.slice(6, 8)} ${cleaned.slice(8)}`;
  }
  return phone;
}
