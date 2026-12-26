import * as Sentry from "@sentry/nextjs";

const dsn =
  process.env.NEXT_PUBLIC_SENTRY_DSN ??
  "https://a5735badf51f13344c4091f3b54fc283@o4512658475778048.ingest.de.sentry.io/4512658520866896";

const isProd = process.env.NODE_ENV === "production";

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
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
});
