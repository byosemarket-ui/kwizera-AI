/**
 * Phase 1 Step 1.2 — P01-F007 archived reasoning applicability.
 * Distinguish historical readback vs current-context reuse vs fresh dispatch.
 */
import { createHash } from "node:crypto";
import { stableSerialize } from "../quality/stable-identity.js";
import {
  MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
  MIF_AI_MARKET_REASONING_CONTRACT_VERSION,
  MIF_AI_MARKET_REASONING_PROMPT_VERSION,
} from "./contracts.js";

export interface ReasoningApplicabilityInput {
  providerId: string;
  analysisRunId: string;
  candidateId?: string | null;
  contextIdentity?: string | null;
  dataQualityStatus?: string | null;
  policyVersion?: string | null;
  schemaVersion?: string | null;
  promptVersion?: string | null;
  contextVersion?: string | null;
}

export function buildReasoningApplicabilityFingerprint(
  input: ReasoningApplicabilityInput,
): string {
  return createHash("sha256")
    .update(
      stableSerialize({
        providerId: input.providerId,
        analysisRunId: input.analysisRunId,
        candidateId: input.candidateId ?? null,
        contextIdentity: input.contextIdentity ?? null,
        dataQualityStatus: input.dataQualityStatus ?? null,
        policyVersion: input.policyVersion ?? null,
        schemaVersion: input.schemaVersion ?? MIF_AI_MARKET_REASONING_CONTRACT_VERSION,
        promptVersion: input.promptVersion ?? MIF_AI_MARKET_REASONING_PROMPT_VERSION,
        contextVersion: input.contextVersion ?? MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
      }),
    )
    .digest("hex");
}

export function isArchivedReasoningApplicable(args: {
  archived: {
    status?: string | null;
    candidateId?: string | null;
    contextIdentity?: string | null;
    applicabilityFingerprint?: string | null;
    promptVersion?: string | null;
    contextVersion?: string | null;
    schemaVersion?: string | null;
    dataQualityStatus?: string | null;
  };
  required: ReasoningApplicabilityInput;
  focusCandidateId?: string | null;
}): boolean {
  const status = String(args.archived.status || "");
  if (status !== "SUCCESS" && status !== "PARTIAL_RESULT") return false;
  if (
    args.focusCandidateId
    && args.archived.candidateId
    && args.archived.candidateId !== args.focusCandidateId
  ) {
    return false;
  }
  const requiredFp = buildReasoningApplicabilityFingerprint(args.required);
  if (args.archived.applicabilityFingerprint) {
    return args.archived.applicabilityFingerprint === requiredFp;
  }
  // Legacy records without fingerprint are readable but not applicable for current reuse.
  return false;
}
