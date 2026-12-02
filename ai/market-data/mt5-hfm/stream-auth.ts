/**
 * HFM stream auth tri-state.
 * A readable MQL snapshot or an explicit auth failure is confirmed.
 * A torn/missing snapshot file (journal fallback, bad JSON) is not a logout:
 * the hub must not publish that as authenticated:false while quotes stay live.
 */

export type HfmAuthObservation = "confirmed" | "unconfirmed";

export interface HfmStreamAuth {
  authenticated: boolean | null;
  observation: HfmAuthObservation;
}

const CONFIRMED_AUTH_ERRORS = new Set(["AUTH_FAILED", "ACCOUNT_MISMATCH"]);

function hasMqlError(snap: Record<string, unknown>): boolean {
  const err = snap.mqlError;
  return (typeof err === "string" && err.length > 0) || err === true;
}

/**
 * Map a demo.stream_snapshot result to the value the SSE state/snapshot events
 * should carry. Never coerces "unknown" to false.
 */
export function resolveHfmStreamAuth(snap: Record<string, unknown> | null | undefined): HfmStreamAuth {
  if (!snap) return { authenticated: null, observation: "unconfirmed" };

  if (snap.authObservation === "unconfirmed") {
    return { authenticated: null, observation: "unconfirmed" };
  }
  if (snap.authObservation === "confirmed") {
    if (snap.authenticated === true) return { authenticated: true, observation: "confirmed" };
    if (snap.authenticated === false) return { authenticated: false, observation: "confirmed" };
    return { authenticated: null, observation: "unconfirmed" };
  }

  const authError = typeof snap.authError === "string" ? snap.authError : "";
  if (CONFIRMED_AUTH_ERRORS.has(authError)) {
    return { authenticated: false, observation: "confirmed" };
  }

  // Positive proof wins even when this poll's file read failed and we fell back
  // to the journal. A torn read must not cancel a journal-confirmed session.
  if (snap.authenticated === true) {
    return { authenticated: true, observation: "confirmed" };
  }

  const source = typeof snap.source === "string" ? snap.source : "";
  const mqlError = hasMqlError(snap);
  if (source === "mql5_readonly_snapshot" && !mqlError && snap.authenticated === false) {
    return { authenticated: false, observation: "confirmed" };
  }

  // Current agent: mid-write JSON, missing file, or a journal tail that no
  // longer contains the login line. quotes:[] on this frame; the client still
  // has the previous LIVE rows. That is not "Not authenticated".
  if (
    mqlError
    || source === "journal_fallback"
    || source === "unavailable"
    || snap.ok === false
  ) {
    return { authenticated: null, observation: "unconfirmed" };
  }

  if (snap.authenticated === false) {
    return { authenticated: false, observation: "confirmed" };
  }

  return { authenticated: null, observation: "unconfirmed" };
}
