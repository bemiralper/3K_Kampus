import { revalidatePath } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { clearLandingDataCache } from '@/lib/website-api';

function isAuthorized(req: NextRequest): boolean {
  const hasSession = Boolean(req.cookies.get('sessionid')?.value);
  if (!hasSession) return false;
  const host = req.headers.get('host');
  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');
  if (!host) return false;
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  if (referer) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }
  return true;
}

/** Kurumsal site admin kaydı sonrası anasayfa SSR önbelleğini temizler */
export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ revalidated: false, error: 'Yetkisiz istek' }, { status: 401 });
  }
  // revalidatePath, süreç içindeki Map önbelleğini temizlemez.
  clearLandingDataCache();
  revalidatePath('/');
  revalidatePath('/duyurular');
  revalidatePath('/hakkimizda');
  revalidatePath('/3k-sistemi');
  revalidatePath('/yasal/kvkk');
  revalidatePath('/yasal/gizlilik');
  revalidatePath('/yasal/kullanim');
  revalidatePath('/yasal/cerez');
  revalidatePath('/yasal/[tur]', 'page');
  return NextResponse.json({ revalidated: true });
}
