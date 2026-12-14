/**
 * Engine 4E — policy enforcement (default-OFF; observational until enabled).
 */
export {
  E4_POLICY_ENFORCEMENT_ENV_KEY,
  E4_ENFORCEMENT_MODES,
  getE4PolicyEnforcementMode,
  isE4PolicyEnforcementEnabled,
  type E4EnforcementMode,
} from "./flag.js";
export {
  decisionRestrictivenessRank,
  mapMifNativeStatusToDecision,
  pickMoreRestrictiveDecision,
  resolveE4AndMifNativeDecision,
} from "./conflict.js";
export {
  rollupRequiredTimeframeQuality,
  type E4MultiTfRollupFailure,
  type E4MultiTfRollupResult,
  type E4TimeframeQualityRef,
} from "./multi-tf.js";
export {
  requireE4Capability,
  type RequireE4CapabilityInput,
} from "./require-capability.js";
export {
  evaluateMifHttpAnalyticalGate,
  evaluateStoredMifClaimGate,
  mifAnalyticalRefusalBody,
  type MifHttpAnalyticalGate,
  type MifHttpBarEvidence,
  type MifHttpSeriesEvidence,
} from "./mif-http-gate.js";
export {
  historicalBarsAsEvidence,
  toMifHttpBarEvidence,
  type MifHttpBarEvidenceSource,
} from "./mif-http-bar-evidence-adapter.js";
export {
  buildEnforcementQualityFromAnalysisSnapshot,
  inferCandleFormationFromTipStates,
} from "./quality-from-snapshot.js";
export {
  gateChartsIntelligenceOrchestration,
  gateMifOrchestration,
  gateMifProbabilityPath,
  gateMifRankingPath,
  type E4GateResult,
} from "./gate.js";
export { toE4PolicyWire } from "./wire.js";
export type {
  E4EnforceFailure,
  E4EnforceOutcome,
  E4EnforceResult,
  E4PolicyWire,
  E4ShadowEnforceCompare,
} from "./types.js";
