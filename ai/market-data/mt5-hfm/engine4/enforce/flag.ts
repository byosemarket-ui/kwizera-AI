/**
 * Engine 4E — dedicated policy enforcement feature flag.
 *
 * Env: KWIZERA_E4_POLICY_ENFORCEMENT
 * Separate from KWIZERA_E4_QUALITY_WIRE_ENABLED (4D wire serialization).
 *
 * Default when unset: DISABLED (legacy analytical behavior; enforcement not active).
 * Enable with: "1" | "true" | "on" | "enabled" | "enforce"
 * Explicit disable: "0" | "false" | "off" | "disabled" | ""
 * Unrecognized values → ERROR (fail-closed when enforcement is consulted).
 *
 * Production activation requires separate owner authorization — do not set ON at deploy.
 */
export const E4_POLICY_ENFORCEMENT_ENV_KEY = "KWIZERA_E4_POLICY_ENFORCEMENT" as const;

export const E4_ENFORCEMENT_MODES = [
  "ENFORCEMENT_DISABLED",
  "ENFORCEMENT_ENABLED",
  "ENFORCEMENT_ERROR",
] as const;
export type E4EnforcementMode = (typeof E4_ENFORCEMENT_MODES)[number];

const ENABLE = new Set(["1", "true", "on", "enabled", "enforce", "yes"]);
const DISABLE = new Set(["0", "false", "off", "disabled", "no", ""]);

export function getE4PolicyEnforcementMode(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): E4EnforcementMode {
  const raw = String(env[E4_POLICY_ENFORCEMENT_ENV_KEY] ?? "")
    .trim()
    .toLowerCase();
  if (DISABLE.has(raw)) return "ENFORCEMENT_DISABLED";
  if (ENABLE.has(raw)) return "ENFORCEMENT_ENABLED";
  return "ENFORCEMENT_ERROR";
}

/** True only when explicitly enabled. Disabled and error are not "active enforcement". */
export function isE4PolicyEnforcementEnabled(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): boolean {
  return getE4PolicyEnforcementMode(env) === "ENFORCEMENT_ENABLED";
}
