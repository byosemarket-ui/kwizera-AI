/**
 * Engine 4D — optional kill-switch for e4Quality wire serialization.
 *
 * Env: KWIZERA_E4_QUALITY_WIRE_ENABLED
 * Default when unset: ENABLED (additive, observational; safe).
 * Disable with: "0" | "false" | "off" | "no"
 *
 * Disabling suppresses e4Quality / e4QualityError serialization only.
 * It does not alter Engine 1–3 collection, Phase 2, MIF authority, or legacy fields.
 */
export const E4_QUALITY_WIRE_ENV_KEY = "KWIZERA_E4_QUALITY_WIRE_ENABLED" as const;

export function isE4QualityWireEnabled(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): boolean {
  const raw = String(env[E4_QUALITY_WIRE_ENV_KEY] ?? "")
    .trim()
    .toLowerCase();
  if (!raw) return true;
  return raw !== "0" && raw !== "false" && raw !== "off" && raw !== "no";
}
