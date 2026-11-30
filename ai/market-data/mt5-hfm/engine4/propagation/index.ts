/**
 * Engine 4D — REST/SSE quality propagation (additive; observational).
 */
export {
  E4_QUALITY_WIRE_ENV_KEY,
  isE4QualityWireEnabled,
} from "./flag.js";
export {
  E4_SSE_FINDINGS_SUMMARY_MAX_CODES,
  type E4QualityAttachmentRest,
  type E4QualityAttachmentSse,
  type E4QualityFindingsSummary,
  type E4QualityWireError,
  type E4QualityWireRest,
  type E4QualityWireSse,
} from "./types.js";
export {
  attachmentFailureRest,
  attachmentFailureSse,
  attachmentSuccessRest,
  attachmentSuccessSse,
  buildFindingsSummary,
  sanitizeE4QualityWireError,
  toE4QualityWireRest,
  toE4QualityWireSse,
} from "./serialize.js";
export {
  __resetE4QuoteQualityCacheForTests,
  getE4QuoteQualityCacheStats,
  getReusableE4QuoteQuality,
  putE4QuoteQualityCache,
} from "./cache.js";
export {
  E4_QUOTE_PROP_SOURCE_ID,
  attachE4QuoteQualityRest,
  attachE4QuoteQualitySse,
  mergeE4QualityAttachment,
  type E4QuoteLikeForAttach,
} from "./attach-quote.js";
export {
  E4_CANDLE_PROP_SOURCE_ID,
  attachE4CandleQualityRest,
  type AttachE4CandleQualityInput,
  type E4CandleState,
} from "./attach-candle.js";
export {
  E4_ANALYSIS_PROP_SOURCE_ID,
  attachE4AnalysisQualityRest,
  type AttachE4AnalysisQualityInput,
} from "./attach-analysis.js";
export {
  E4_MIF_PROP_SOURCE_ID,
  attachE4MifQualityRest,
  type AttachE4MifQualityInput,
} from "./attach-mif.js";
export { attachE4PolicyWire } from "./attach-policy.js";
