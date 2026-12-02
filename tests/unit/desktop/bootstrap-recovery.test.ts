/**
 * Studio bootstrap recovery — empty-root / chunk failure reload helpers.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

describe("bootstrap-recovery", () => {
  beforeEach(() => {
    vi.resetModules();
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
    });
    vi.stubGlobal("window", {
      addEventListener: () => undefined,
      setTimeout: (fn: () => void) => {
        fn();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      },
      location: { href: "http://localhost/", reload: () => undefined, replace: () => undefined },
    });
    vi.stubGlobal("document", {
      readyState: "complete",
      addEventListener: () => undefined,
      getElementById: () => null,
    });
  });

  it("exports startup timeout constant", async () => {
    const mod = await import("../../../desktop/shell/bootstrap-recovery");
    expect(mod.STARTUP_READY_TIMEOUT_MS).toBeGreaterThan(1000);
  });

  it("installs recovery listeners without throwing", async () => {
    const mod = await import("../../../desktop/shell/bootstrap-recovery");
    expect(() => mod.installBootstrapRecovery()).not.toThrow();
  });

  it("soft-continues Vite CSS preload failures via preventDefault", async () => {
    const listeners: Array<{ type: string; fn: EventListener }> = [];
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: EventListener) => {
        listeners.push({ type, fn });
      },
      setTimeout: (fn: () => void) => {
        fn();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      },
      location: { href: "http://localhost/", reload: () => undefined, replace: () => undefined },
    });
    const mod = await import("../../../desktop/shell/bootstrap-recovery");
    mod.installBootstrapRecovery();
    const viteGuard = listeners.find((l) => l.type === "vite:preloadError");
    expect(viteGuard).toBeTruthy();
    let prevented = false;
    const event = {
      preventDefault: () => {
        prevented = true;
      },
      payload: new Error("Unable to preload CSS for /desktop/assets/ForexApp-test.css"),
    } as unknown as Event;
    viteGuard!.fn(event);
    expect(prevented).toBe(true);
  });
});
