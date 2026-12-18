import { HFM_REASONING_CONFIDENCE_DEFINITION } from "./constants.js";

// Scan values across fields as well as individual sentences. Preserve explicit denials.
// Underscore tokens (NOT_WIN_PROBABILITY) normalize to spaced words before denial stripping.
export function unsafeOutcomeClaim(value: unknown): boolean {
  const parts: string[] = [];
  JSON.stringify(value, (_key, part) => {
    if (typeof part !== "string") return part;
    if (part === HFM_REASONING_CONFIDENCE_DEFINITION) return part;
    // Strip embedded canonical confidence definition when callers concatenate it.
    const scrubbed = part.split(HFM_REASONING_CONFIDENCE_DEFINITION).join(" ");
    if (scrubbed.trim()) parts.push(scrubbed);
    return part;
  });
  const words = parts
    .join(" ")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/_+/g, " ")
    .replace(
      /\b(?:no|not|not a|never|never claim|does not imply|without) (?:calibrated )?(?:win probability|guarantee of profit|guaranteed profits?|guaranteed returns?)\b/g,
      " ",
    )
    .replace(/\b(?:profits?|returns?|wins?|success) (?:is|are) (?:not|never) guaranteed\b/g, " ")
    .replace(/\b(?:does not|cannot|can't) guarantee (?:a )?(?:win|profit|success|returns?)\b/g, " ")
    .replace(/[^a-z0-9%]+/g, " ");
  return (
    /\b(?:win (?:probability|rate)|(?:probability|odds|chance) of (?:a )?(?:win|winning|profit|success)|calibrated success rate|risk free|cannot lose|can t lose|sure thing|will definitely|100% (?:certain|accurate)|institutional certainty)\b/.test(
      words,
    )
    || /\b(?:guarantee[ds]?|assured|certain|ensures?|inevitable|will|must|always) (?:\w+ ){0,3}(?:profit\w*|win\w*|returns?|succeed|success|hit target|break out)\b/.test(
      words,
    )
    || /\b(?:profits?|wins?|success|returns?|breakout) (?:\w+ ){0,2}(?:guaranteed|assured|certain|inevitable)\b/.test(
      words,
    )
  );
}
