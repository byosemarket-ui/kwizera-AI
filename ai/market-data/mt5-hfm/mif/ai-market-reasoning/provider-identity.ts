/**
 * Phase 1 Step 1.2 — P01-F007 provider identity boundary.
 * Reject contradictory or missing required HFM_MT5 identity proofs.
 * Never rewrite a conflicting provider label to HFM_MT5 to pass validation.
 */

export const HFM_MT5_PROVIDER_ID = "HFM_MT5" as const;

export type ProviderIdentityVerdict =
  | { ok: true; providerId: typeof HFM_MT5_PROVIDER_ID }
  | {
      ok: false;
      code: "PROVIDER_MISSING" | "PROVIDER_CONFLICT" | "PROVIDER_NOT_ALLOWED";
      message: string;
      observed: string[];
    };

function normalizeProviderLabel(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim().toUpperCase();
  return text.length ? text : null;
}

/**
 * Collect all present provider-like fields from a run/result/body.
 * Optional legacy absences are allowed; contradictory present values are not.
 */
export function collectProviderLabels(sources: readonly unknown[]): string[] {
  const out: string[] = [];
  const keys = [
    "providerId",
    "provider",
    "providerName",
    "marketDataProvider",
    "sourceProvider",
  ] as const;
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    const record = source as Record<string, unknown>;
    for (const key of keys) {
      const label = normalizeProviderLabel(record[key]);
      if (label) out.push(label);
    }
  }
  return out;
}

export function evaluateHfmMt5ProviderIdentity(
  sources: readonly unknown[],
): ProviderIdentityVerdict {
  const observed = collectProviderLabels(sources);
  if (observed.length === 0) {
    return {
      ok: false,
      code: "PROVIDER_MISSING",
      message: "required HFM_MT5 provider identity proof is missing",
      observed,
    };
  }
  const unique = [...new Set(observed)];
  const nonHfm = unique.filter((label) => label !== HFM_MT5_PROVIDER_ID);
  if (nonHfm.length > 0) {
    // Any contradictory present label fails — do not AND-pass one good field.
    return {
      ok: false,
      code: unique.includes(HFM_MT5_PROVIDER_ID)
        ? "PROVIDER_CONFLICT"
        : "PROVIDER_NOT_ALLOWED",
      message: unique.includes(HFM_MT5_PROVIDER_ID)
        ? `contradictory provider identity fields: ${unique.join(",")}`
        : `provider ${nonHfm.join(",")} rejected; only HFM_MT5 permitted`,
      observed: unique,
    };
  }
  return { ok: true, providerId: HFM_MT5_PROVIDER_ID };
}
