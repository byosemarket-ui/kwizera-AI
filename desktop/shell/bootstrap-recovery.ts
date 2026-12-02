/**
 * Global startup recovery — prevents permanent blank screens from uncaught
 * bootstrap errors, stale deployment chunks, or stuck loaders.
 */
const CHUNK_RELOAD_KEY = "kwizera.studio.chunk-reload.v1";
const CHUNK_RELOAD_COOLDOWN_MS = 60_000;
const EMPTY_ROOT_RELOAD_KEY = "kwizera.studio.empty-root-reload.v1";
const EMPTY_ROOT_WATCH_MS = 8_000;

function isChunkLoadFailure(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("loading chunk")
    || lower.includes("failed to fetch dynamically imported module")
    || lower.includes("importing a module script failed")
    || lower.includes("error loading dynamically imported module")
    || lower.includes("failed to fetch")
    || lower.includes("error loading module")
  );
}

function hardNavigateReload(reason: string): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("_kwizera_boot", String(Date.now()));
    console.warn("[KWIZERA] Hard navigation reload:", reason);
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

function tryControlledChunkReload(reason: string): void {
  try {
    const raw = sessionStorage.getItem(CHUNK_RELOAD_KEY);
    const last = raw ? Number(raw) : 0;
    if (Number.isFinite(last) && Date.now() - last < CHUNK_RELOAD_COOLDOWN_MS) {
      console.error("[KWIZERA] Chunk reload already attempted recently:", reason);
      return;
    }
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    console.warn("[KWIZERA] Stale bundle detected — reloading once:", reason);
    hardNavigateReload(reason);
  } catch {
    hardNavigateReload(reason);
  }
}

function watchEmptyRootRecovery(): void {
  window.setTimeout(() => {
    try {
      const root = document.getElementById("root");
      if (!root) return;
      if (root.childElementCount > 0 || (root.textContent ?? "").trim().length > 0) return;
      const raw = sessionStorage.getItem(EMPTY_ROOT_RELOAD_KEY);
      const last = raw ? Number(raw) : 0;
      if (Number.isFinite(last) && Date.now() - last < CHUNK_RELOAD_COOLDOWN_MS) {
        console.error("[KWIZERA] Empty #root persisted after controlled reload");
        return;
      }
      sessionStorage.setItem(EMPTY_ROOT_RELOAD_KEY, String(Date.now()));
      hardNavigateReload("empty-root-after-bootstrap");
    } catch (err) {
      console.error("[KWIZERA] Empty-root recovery failed:", err);
    }
  }, EMPTY_ROOT_WATCH_MS);
}

function isViteCssPreloadFailure(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? "");
  return /unable to preload css/i.test(message);
}

/**
 * Vite marks dynamic CSS with crossOrigin="" and rejects the lazy import when
 * the stylesheet link fires `error` (common under cache/CORS races even when
 * the asset itself is 200). Cancel the throw so the module can still mount;
 * styles often apply on the subsequent link insert or hard reload.
 */
function installVitePreloadErrorGuard(): void {
  window.addEventListener("vite:preloadError", ((event: Event) => {
    const payload = (event as Event & { payload?: unknown }).payload;
    if (!isViteCssPreloadFailure(payload)) {
      const message = payload instanceof Error ? payload.message : String(payload ?? "vite-preload");
      if (isChunkLoadFailure(message)) {
        event.preventDefault();
        tryControlledChunkReload(message);
      }
      return;
    }
    event.preventDefault();
    console.warn("[KWIZERA] Soft-continuing after Vite CSS preload race:", payload);
  }) as EventListener);
}

export function installBootstrapRecovery(): void {
  installVitePreloadErrorGuard();

  window.addEventListener("error", (event) => {
    const message = event.message || String(event.error ?? "");
    if (isChunkLoadFailure(message)) {
      tryControlledChunkReload(message);
    }
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    const message = reason instanceof Error ? reason.message : String(reason ?? "");
    if (isViteCssPreloadFailure(reason) || isViteCssPreloadFailure(message)) {
      event.preventDefault();
      console.warn("[KWIZERA] Soft-continuing after Vite CSS preload rejection:", reason);
      return;
    }
    if (isChunkLoadFailure(message)) {
      tryControlledChunkReload(message);
    } else {
      console.error("[KWIZERA] Unhandled promise rejection during startup/runtime:", reason);
    }
  });

  // Catch module script load failures that may not surface as classic Error events.
  document.addEventListener(
    "error",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLScriptElement)) return;
      const src = target.src || "";
      if (!src) return;
      tryControlledChunkReload(`script-error:${src}`);
    },
    true,
  );

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", watchEmptyRootRecovery, { once: true });
  } else {
    watchEmptyRootRecovery();
  }
}

export const STARTUP_READY_TIMEOUT_MS = 12_000;
