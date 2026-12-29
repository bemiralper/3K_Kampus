"use client";

import { useEffect } from "react";
import {
  clearChunkReloadFlag,
  isChunkLoadError,
  reloadAfterChunkError,
} from "@/lib/chunk-load-error";

function isStaleNextAssetEvent(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === "undefined") return false;
  if (target instanceof HTMLLinkElement) {
    return target.href.includes("/_next/") && (target.rel === "stylesheet" || target.rel === "preload");
  }
  if (target instanceof HTMLScriptElement) {
    return target.src.includes("/_next/");
  }
  return false;
}

/** Stale .next cache sonrası ChunkLoadError ve kopan /_next/ asset yüklemelerini kurtarır */
export default function ChunkLoadRecovery() {
  useEffect(() => {
    const onError = (event: Event) => {
      if (isStaleNextAssetEvent(event.target)) {
        reloadAfterChunkError();
        return;
      }
      if (event instanceof ErrorEvent) {
        const msg = event.message || "";
        const stack = event.error instanceof Error ? event.error.stack || "" : "";
        if (!isChunkLoadError(msg, stack)) return;
        reloadAfterChunkError();
      }
    };

    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      if (reason && typeof reason === "object" && "target" in reason) {
        if (isStaleNextAssetEvent((reason as Event).target)) {
          event.preventDefault();
          reloadAfterChunkError();
          return;
        }
      }
      const msg =
        typeof reason === "string"
          ? reason
          : reason instanceof Error
            ? reason.message
            : "";
      const stack = reason instanceof Error ? reason.stack || "" : "";
      if (!isChunkLoadError(msg, stack)) return;
      reloadAfterChunkError();
    };

    window.addEventListener("error", onError, true);
    window.addEventListener("unhandledrejection", onRejection);
    clearChunkReloadFlag();

    return () => {
      window.removeEventListener("error", onError, true);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
