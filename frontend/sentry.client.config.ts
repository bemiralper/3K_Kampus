import * as Sentry from "@sentry/nextjs";

const dsn =
  process.env.NEXT_PUBLIC_SENTRY_DSN ??
  "https://a5735badf51f13344c4091f3b54fc283@o4512658475778048.ingest.de.sentry.io/4512658520866896";

const isProd = process.env.NODE_ENV === "production";

Sentry.init({
  dsn,
  // Geliştirmede varsayılan kapalı (NEXT_PUBLIC_SENTRY_ENABLED=1 ile açılır); canlıda açık.
  enabled: Boolean(dsn) && (isProd || process.env.NEXT_PUBLIC_SENTRY_ENABLED === "1"),
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV || "development",
  // KVKK uyumu için kullanıcı bilgisi / IP toplama varsayılan kapalı
  dataCollection: {
    userInfo: process.env.NEXT_PUBLIC_SENTRY_SEND_PII === "1",
  },
  tracesSampleRate: isProd ? 0.1 : 1.0,
  integrations: [
    Sentry.replayIntegration(),
  ],
  replaysSessionSampleRate: isProd ? 0.05 : 0.1,
  replaysOnErrorSampleRate: 1.0,
  beforeSend(event, hint) {
    const raw = hint?.originalException;
    // `<head> > <link>` yükleme iptali/hatası (örn. deploy arası eski CSS veya favicon)
    // promise rejection olarak ham DOM Event fırlatıyor; ChunkLoadRecovery zaten ele alıyor.
    if (
      typeof Event !== "undefined" &&
      typeof HTMLLinkElement !== "undefined" &&
      raw instanceof Event &&
      raw.type === "error" &&
      raw.target instanceof HTMLLinkElement
    ) {
      return null;
    }
    return event;
  },
});
