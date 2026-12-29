"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { isChunkLoadError, reloadAfterChunkError } from "@/lib/chunk-load-error";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const isChunkOrCacheError =
    isChunkLoadError(error.message || "", error.stack || "") ||
    error.message?.includes("parallelRoutes") ||
    error.message?.includes("newCache") ||
    (error.message?.includes("null is not an object") && error.message?.includes("evaluating"));

  useEffect(() => {
    if (isChunkOrCacheError) {
      const reloaded = reloadAfterChunkError();
      if (reloaded) return;
    }
    Sentry.captureException(error);
  }, [error, isChunkOrCacheError]);

  const onRetry = () => {
    if (isChunkOrCacheError) {
      reloadAfterChunkError({ force: true });
      return;
    }
    reset();
  };

  return (
    <html lang="tr">
      <body style={{ margin: 0, background: "#f1f6fc", color: "#0f172a", fontFamily: "system-ui, sans-serif" }}>
        <main
          style={{
            minHeight: "100vh",
            display: "grid",
            placeItems: "center",
            padding: "1.5rem",
          }}
        >
          <div
            style={{
              width: "min(420px, 100%)",
              padding: "2rem 1.75rem",
              borderRadius: "20px",
              background: "#ffffff",
              border: "1px solid rgba(15, 35, 68, 0.09)",
              boxShadow: "0 20px 50px -24px rgba(11, 34, 61, 0.25)",
              textAlign: "center",
            }}
          >
            <div
              style={{
                width: 48,
                height: 48,
                margin: "0 auto 14px",
                borderRadius: 14,
                display: "grid",
                placeItems: "center",
                background: "linear-gradient(135deg, #0061a6, #0284c7)",
                color: "#fff",
                fontWeight: 800,
              }}
            >
              3K
            </div>
            <h2 style={{ margin: "0 0 8px", fontSize: "1.125rem", fontWeight: 700 }}>
              {isChunkOrCacheError ? "Uygulama güncellendi" : "Bir hata oluştu"}
            </h2>
            <p style={{ margin: "0 0 18px", fontSize: "0.875rem", color: "#52627a", lineHeight: 1.5 }}>
              {isChunkOrCacheError
                ? "Yeni sürüm yüklendi. Devam etmek için sayfayı yenileyin."
                : error.message || "Uygulama yüklenirken bir sorun oluştu."}
            </p>
            <button
              type="button"
              onClick={onRetry}
              style={{
                padding: "0.625rem 1.25rem",
                borderRadius: "999px",
                border: 0,
                background: "linear-gradient(135deg, #0061a6, #0284c7)",
                color: "#fff",
                fontSize: "0.875rem",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {isChunkOrCacheError ? "Sayfayı yenile" : "Tekrar dene"}
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
