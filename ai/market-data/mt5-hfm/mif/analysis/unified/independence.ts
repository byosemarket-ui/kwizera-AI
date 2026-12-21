/**
 * P12-F005 / P12-F006 — evidence independence and opposing-direction representation.
 *
 * Eligible within-tolerance relationships are linked into dependency groups when they share a
 * source pivot (graph leg) or the same Fibonacci level. Independent support is counted by
 * connected group, never by raw pair. Opposing confirmed directions stay explicit and
 * unresolved (no intrabar / cross-source order is inferred).
 */
import { contentDigest } from "./numeric.js";
import type {
  MifPatternFibRelationship,
  MifUnifiedConflict,
  MifUnifiedDependencyGroup,
} from "./types.js";

class UnionFind {
  private readonly parent = new Map<string, string>();
  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    let cur = x;
    while (cur !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
}

export function isSupportingHit(r: MifPatternFibRelationship): boolean {
  return r.eligible && r.withinTolerance && r.patternReference.available;
}

/** Assigns dependencyGroupId on supporting relationships (mutates the supplied objects). */
export function groupIndependentSupport(
  relationships: readonly MifPatternFibRelationship[],
): { groups: MifUnifiedDependencyGroup[]; conflicts: MifUnifiedConflict[] } {
  const hits = relationships.filter(isSupportingHit);
  const uf = new UnionFind();
  const tokensOf = (r: MifPatternFibRelationship): string[] => {
    const t = [...r.patternPivotSwingIds.map((id) => `swing:${id}`)];
    if (r.fibonacciLevelId) t.push(`level:${r.fibonacciLevelId}`);
    if (t.length === 0) t.push(`rel:${r.canonicalKey}`);
    return t;
  };
  for (const r of hits) {
    const toks = tokensOf(r);
    uf.find(toks[0]!);
    for (let i = 1; i < toks.length; i += 1) uf.union(toks[0]!, toks[i]!);
  }
  const byRoot = new Map<string, MifPatternFibRelationship[]>();
  for (const r of hits) {
    const root = uf.find(tokensOf(r)[0]!);
    const list = byRoot.get(root) ?? [];
    list.push(r);
    byRoot.set(root, list);
  }
  const groups: MifUnifiedDependencyGroup[] = [];
  for (const members of byRoot.values()) {
    members.sort((a, b) => (a.canonicalKey < b.canonicalKey ? -1 : a.canonicalKey > b.canonicalKey ? 1 : 0));
    const id = `depgrp:${contentDigest(members.map((m) => m.canonicalKey)).slice(0, 32)}`;
    const dirs = new Set(members.map((m) => m.direction));
    const direction: MifUnifiedDependencyGroup["direction"] = dirs.has("BULLISH") && dirs.has("BEARISH")
      ? "CONFLICTED"
      : dirs.has("BULLISH")
        ? "BULLISH"
        : dirs.has("BEARISH")
          ? "BEARISH"
          : "NONE";
    let usable: number | null = null;
    for (const m of members) {
      m.dependencyGroupId = id;
      if (m.usableUtc != null) usable = Math.max(usable ?? 0, m.usableUtc);
    }
    groups.push({
      dependencyGroupId: id,
      memberRelationshipIds: members.map((m) => m.relationshipId),
      direction,
      usableUtc: usable,
    });
  }
  groups.sort((a, b) => (a.dependencyGroupId < b.dependencyGroupId ? -1 : a.dependencyGroupId > b.dependencyGroupId ? 1 : 0));

  const bullish = groups.filter((g) => g.direction === "BULLISH" || g.direction === "CONFLICTED");
  const bearish = groups.filter((g) => g.direction === "BEARISH" || g.direction === "CONFLICTED");
  const conflicts: MifUnifiedConflict[] = [];
  const hasConflictedGroup = groups.some((g) => g.direction === "CONFLICTED");
  if (hasConflictedGroup || (bullish.length > 0 && bearish.length > 0)) {
    const usables = new Set(groups.map((g) => g.usableUtc));
    conflicts.push({
      kind: "OPPOSING_CONFIRMED_DIRECTION",
      bullishGroupIds: bullish.map((g) => g.dependencyGroupId),
      bearishGroupIds: bearish.map((g) => g.dependencyGroupId),
      resolution: "UNRESOLVED_NO_ORDER_AUTHORITY",
      sameUsableInstant: usables.size === 1,
      affectsGrade: true,
    });
  }
  return { groups, conflicts };
}
