/**
 * Phase 5E Step 4 — HFM_MT5 Market Intelligence Admin surface.
 * Displays ranking, evidence, probability, and AI reasoning from persisted APIs.
 * Analytical only — never execution authorization.
 */
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  Brain,
  Crosshair,
  Database,
  ExternalLink,
  Play,
  RefreshCw,
  ShieldOff,
  Timer,
} from "lucide-react";
import { forexProvidersApi } from "./api";

type Busy = "refresh" | "detect" | "rank" | "prob" | "ai" | null;

function Badge({ value, tone }: { value: string; tone?: "ok" | "warn" | "danger" }) {
  return (
    <span className="fxa-badge" data-tone={tone}>
      {value}
    </span>
  );
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function shortId(id: unknown, n = 12): string {
  const s = String(id ?? "");
  return s.length <= n ? s : `${s.slice(0, n)}…`;
}

function toneForDirection(dir: string): "ok" | "warn" | "danger" | undefined {
  const d = dir.toUpperCase();
  if (d.includes("BUY") || d === "LONG") return "ok";
  if (d.includes("SELL") || d === "SHORT") return "danger";
  if (d.includes("NO_TRADE") || d.includes("FLAT")) return "warn";
  return undefined;
}

function toneForStatus(status: string): "ok" | "warn" | "danger" | undefined {
  const s = status.toUpperCase();
  if (s === "SUCCESS" || s === "COMPLETED" || s === "CALIBRATED" || s === "READY") return "ok";
  if (
    s.includes("INSUFFICIENT")
    || s.includes("NEEDS_CONFIRMATION")
    || s.includes("WAITING")
    || s.includes("UNCALIBRATED")
    || s.includes("LEVELS_NOT")
    || s.includes("STALE")
  ) return "warn";
  if (
    s.includes("FAIL")
    || s.includes("INVALID")
    || s.includes("ERROR")
    || s.includes("DISABLED")
    || s.includes("BLOCK")
  ) return "danger";
  return undefined;
}

function formatTs(value: unknown): string {
  const s = String(value ?? "").trim();
  if (!s) return "—";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, "Z");
}

function TruncId({ id, n = 12 }: { id: unknown; n?: number }) {
  const full = String(id ?? "");
  if (!full) return <span className="fxa-muted">—</span>;
  return (
    <code className="fxa-mif-id" title={full}>
      {shortId(full, n)}
    </code>
  );
}

export function ForexAdminMt5HfmMifPage() {
  const [symbol, setSymbol] = useState("XAUUSD");
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [lastRefreshAt, setLastRefreshAt] = useState<string | null>(null);

  const [candidates, setCandidates] = useState<unknown[]>([]);
  const [rankingItems, setRankingItems] = useState<unknown[]>([]);
  const [probabilityItems, setProbabilityItems] = useState<unknown[]>([]);
  const [reasoningItems, setReasoningItems] = useState<unknown[]>([]);
  const [selectedReasoning, setSelectedReasoning] = useState<Record<string, unknown> | null>(null);
  const [lastOd, setLastOd] = useState<Record<string, unknown> | null>(null);
  const [workerEnabled, setWorkerEnabled] = useState(false);
  const [lifecycleMonitorEnabled, setLifecycleMonitorEnabled] = useState(false);

  const loadLists = useCallback(async () => {
    setBusy("refresh");
    setError(null);
    try {
      const [cands, ranks, probs, ais, worker, lifeMon] = await Promise.all([
        forexProvidersApi.mt5HfmMifCandidatesList({ symbol, limit: 10 }),
        forexProvidersApi.mt5HfmMifRankingList({ symbol, limit: 5 }),
        forexProvidersApi.mt5HfmMifProbabilityList({ symbol, limit: 5 }),
        forexProvidersApi.mt5HfmMifAiReasoningList({ symbol, limit: 5 }),
        forexProvidersApi.mt5HfmMifWorkerStatus().catch(() => null),
        forexProvidersApi.mt5HfmMifLifecycleMonitorStatus().catch(() => null),
      ]);
      setCandidates(cands.items ?? []);
      setRankingItems(ranks.items ?? []);
      setProbabilityItems(probs.items ?? []);
      setReasoningItems(ais.items ?? []);
      if (worker && typeof worker === "object") {
        const w = asRecord((worker as { worker?: unknown }).worker);
        setWorkerEnabled(Boolean(w.enabled));
      }
      if (lifeMon && typeof lifeMon === "object") {
        const m = asRecord((lifeMon as { monitor?: unknown }).monitor);
        setLifecycleMonitorEnabled(Boolean(m.enabled));
      }
      setLastRefreshAt(new Date().toISOString());
      setNote("HFM_MT5 Market Intelligence lists refreshed (read-only).");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load MIF lists.");
    } finally {
      setBusy(null);
    }
  }, [symbol]);

  useEffect(() => {
    void loadLists();
  }, [loadLists]);

  async function runDetection() {
    setBusy("detect");
    setError(null);
    setNote(null);
    try {
      const res = await forexProvidersApi.mt5HfmMifOpportunityDetection({
        symbol: symbol.trim().toUpperCase(),
        timeframes: ["H1", "H4", "D1"],
        primaryTimeframe: "H1",
        persist: true,
        candleLimit: 120,
      });
      const result = asRecord(res.result ?? res);
      setLastOd(result);
      setNote(
        `Detection ${String(result.analysisStatus ?? "ok")} · candidates=${String(result.candidateCount ?? "?")} · provider=${String(result.providerId ?? "?")}`,
      );
      await loadLists();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Opportunity detection failed.");
    } finally {
      setBusy(null);
    }
  }

  async function runProbabilityForFirstCandidate() {
    const first = asRecord(candidates[0]);
    const cid = String(first.candidateId ?? first.id ?? "");
    if (!cid) {
      setError("No candidate available for probability assessment.");
      return;
    }
    setBusy("prob");
    setError(null);
    try {
      await forexProvidersApi.mt5HfmMifProbabilityCreate({ candidateId: cid });
      setNote(`Probability assessment requested for ${shortId(cid, 16)} (nullable if levels missing).`);
      await loadLists();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Probability assessment failed.");
    } finally {
      setBusy(null);
    }
  }

  async function runAiReasoning() {
    const runId = String(
      asRecord(lastOd).requestId
        ?? asRecord(asRecord(lastOd).persistence).runId
        ?? "",
    );
    if (!runId) {
      setError("Run an opportunity detection first so an analysisRunId exists.");
      return;
    }
    setBusy("ai");
    setError(null);
    try {
      const first = asRecord(candidates[0]);
      const cid = String(first.candidateId ?? "");
      const res = await forexProvidersApi.mt5HfmMifAiReasoningCreate({
        analysisRunId: runId,
        candidateId: cid || undefined,
        reuseExisting: false,
      });
      const reasoning = asRecord(res.reasoning);
      setSelectedReasoning(reasoning);
      setNote(
        `AI reasoning ${String(reasoning.status)} · model=${String(reasoning.modelIdentifier ?? "n/a")} · approve=${String(reasoning.doesNotApproveAiReasoning)}`,
      );
      await loadLists();
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI reasoning failed.");
    } finally {
      setBusy(null);
    }
  }

  async function openReasoning(id: string) {
    setBusy("refresh");
    setError(null);
    try {
      const res = await forexProvidersApi.mt5HfmMifAiReasoningGet(id);
      setSelectedReasoning(asRecord(res.reasoning));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load reasoning.");
    } finally {
      setBusy(null);
    }
  }

  const output = asRecord(selectedReasoning?.output);
  const bullish = asRecord(output.bullishScenario);
  const bearish = asRecord(output.bearishScenario);
  const candidateRows = candidates.slice(0, 8);
  const rankingRows = rankingItems.slice(0, 5);
  const probabilityRows = probabilityItems.slice(0, 5);
  const reasoningRows = reasoningItems.slice(0, 5);
  const statusReady = !error && busy == null;

  return (
    <div className="fxa-page" data-forex-admin-mif-intelligence>
      <header className="fxa-page-header fxa-mif-page-header">
        <div className="fxa-mif-title-row">
          <BarChart3 size={18} strokeWidth={2} aria-hidden="true" />
          <div>
            <h1>HFM Market Intelligence</h1>
            <p className="fxa-muted">
              Phase 5E integrated view — ranking, evidence, probability, and AI reasoning.
              Analytical only. Ranking is not win probability. Null probability is not zero.
            </p>
          </div>
        </div>
      </header>

      <section className="fxa-card fxa-mif-toolbar">
        <div className="fxa-mif-toolbar-row">
          <label className="fxa-mif-symbol">
            Symbol
            <input
              className="fxa-input"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value.toUpperCase())}
              aria-label="Market intelligence symbol"
            />
          </label>
          <div className="fxa-mif-actions">
            <button type="button" className="fxa-btn-secondary" disabled={busy != null} onClick={() => void loadLists()}>
              <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
              {busy === "refresh" ? "Refreshing…" : "Refresh"}
            </button>
            <button type="button" className="fxa-btn-secondary" disabled={busy != null} onClick={() => void runDetection()}>
              <Play size={14} strokeWidth={2} aria-hidden="true" />
              {busy === "detect" ? "Detecting…" : "Run detection"}
            </button>
            <button
              type="button"
              className="fxa-btn-secondary"
              disabled={busy != null || candidates.length === 0}
              onClick={() => void runProbabilityForFirstCandidate()}
            >
              <Crosshair size={14} strokeWidth={2} aria-hidden="true" />
              {busy === "prob" ? "Assessing…" : "Assess probability"}
            </button>
            <button type="button" className="fxa-btn fxa-mif-ai-btn" disabled={busy != null} onClick={() => void runAiReasoning()}>
              <Brain size={14} strokeWidth={2} aria-hidden="true" />
              {busy === "ai" ? "Running…" : "Run AI reasoning"}
            </button>
          </div>
          <div className="fxa-mif-flags">
            <Badge value={workerEnabled ? "Worker: ON" : "Worker: OFF"} tone={workerEnabled ? "danger" : "ok"} />
            <Badge
              value={lifecycleMonitorEnabled ? "Lifecycle: ON" : "Lifecycle: OFF"}
              tone={lifecycleMonitorEnabled ? "warn" : "ok"}
            />
            <Badge value="HFM MT5 only" tone="ok" />
            <Badge value="No execution" tone="ok" />
          </div>
        </div>
        {busy ? <p className="fxa-muted fxa-mif-busy">Busy: {busy}…</p> : null}
        {error ? (
          <div className="fxa-error" role="alert">
            {error}
          </div>
        ) : null}
      </section>

      <section className="fxa-card fxa-mif-status-strip" aria-label="Market intelligence status">
        <div className="fxa-mif-status-main">
          <Badge value={statusReady ? "Ready (Read-only)" : busy ? `Busy · ${busy}` : "Attention"} tone={error ? "danger" : statusReady ? "ok" : "warn"} />
          <span className="fxa-muted">{note || "Load lists to refresh Market Intelligence."}</span>
        </div>
        <div className="fxa-mif-status-meta">
          <span><Activity size={12} strokeWidth={2} aria-hidden="true" /> Symbol <strong>{symbol || "—"}</strong></span>
          <span><Database size={12} strokeWidth={2} aria-hidden="true" /> Source <strong>HFM_MT5</strong></span>
          <span><ShieldOff size={12} strokeWidth={2} aria-hidden="true" /> Mode <strong>Analytical only</strong></span>
          <span>Execution <Badge value="Disabled" tone="danger" /></span>
          <span><Timer size={12} strokeWidth={2} aria-hidden="true" /> Last refresh <strong>{lastRefreshAt ? formatTs(lastRefreshAt) : "—"}</strong></span>
        </div>
      </section>

      <div className="fxa-mif-grid">
        <section className="fxa-card">
          <div className="fxa-mif-section-head">
            <h2>Candidates</h2>
            <Badge value={String(candidateRows.length)} />
          </div>
          {candidateRows.length === 0 ? (
            <p className="fxa-muted">No persisted candidates for {symbol}.</p>
          ) : (
            <div className="fxa-mif-table-wrap">
              <table className="fxa-mif-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>ID</th>
                    <th>Setup</th>
                    <th>Direction</th>
                    <th>Status</th>
                    <th>Time (UTC)</th>
                  </tr>
                </thead>
                <tbody>
                  {candidateRows.map((c, i) => {
                    const row = asRecord(c);
                    const direction = String(row.direction ?? "—");
                    const status = String(row.status ?? row.lifecycleState ?? "—");
                    return (
                      <tr key={String(row.candidateId ?? i)}>
                        <td>{i + 1}</td>
                        <td><TruncId id={row.candidateId} n={12} /></td>
                        <td>{String(row.strategyId ?? "—")}</td>
                        <td><Badge value={direction} tone={toneForDirection(direction)} /></td>
                        <td><Badge value={status} tone={toneForStatus(status)} /></td>
                        <td className="fxa-muted">{formatTs(row.assessmentTimestamp ?? row.updatedAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="fxa-card">
          <div className="fxa-mif-section-head">
            <h2>Ranking — Setup Quality</h2>
            <Badge value={String(rankingRows.length)} />
          </div>
          <p className="fxa-muted fxa-mif-rank-note">Setup quality ranking — not win probability.</p>
          {rankingRows.length === 0 ? (
            <p className="fxa-muted">No ranking runs.</p>
          ) : (
            <div className="fxa-mif-table-wrap">
              <table className="fxa-mif-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Rank ID</th>
                    <th>Ranked</th>
                    <th>Top score</th>
                    <th>Band</th>
                  </tr>
                </thead>
                <tbody>
                  {rankingRows.map((r, i) => {
                    const row = asRecord(r);
                    const top = Array.isArray(row.rankings)
                      ? (row.rankings as unknown[])[0]
                      : Array.isArray(row.top)
                        ? (row.top as unknown[])[0]
                        : null;
                    const t = asRecord(top);
                    const band = String(t.scoreBand ?? "—");
                    return (
                      <tr key={String(row.rankingRunId ?? i)}>
                        <td>{i + 1}</td>
                        <td><TruncId id={row.rankingRunId} n={14} /></td>
                        <td>{String(row.rankedCount ?? "—")}</td>
                        <td>{String(t.overallScore ?? "n/a")}</td>
                        <td><Badge value={band} tone={toneForStatus(band)} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="fxa-card">
          <div className="fxa-mif-section-head">
            <h2>Probability &amp; Calibration</h2>
            <Badge value={String(probabilityRows.length)} />
          </div>
          <p className="fxa-muted fxa-mif-rank-note">
            Historical decisive frequency when levels exist. Null is not zero. Never invent probability.
          </p>
          {probabilityRows.length === 0 ? (
            <p className="fxa-muted">No probability assessments.</p>
          ) : (
            <div className="fxa-mif-table-wrap">
              <table className="fxa-mif-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Prob ID</th>
                    <th>P</th>
                    <th>Sample</th>
                    <th>Calibration</th>
                    <th>Reliability</th>
                  </tr>
                </thead>
                <tbody>
                  {probabilityRows.map((p, i) => {
                    const row = asRecord(p);
                    const prob = row.probability;
                    const sample = String(row.sampleStatus ?? "—");
                    const cal = String(row.calibrationStatus ?? "UNCALIBRATED");
                    const rel = String(row.reliabilityStatus ?? "—");
                    return (
                      <tr key={String(row.assessmentId ?? i)}>
                        <td>{i + 1}</td>
                        <td><TruncId id={row.assessmentId} n={12} /></td>
                        <td>{prob == null ? <span className="fxa-mif-null" title="Null probability is not zero">null</span> : String(prob)}</td>
                        <td><Badge value={sample} tone={toneForStatus(sample)} /></td>
                        <td><Badge value={cal} tone={toneForStatus(cal)} /></td>
                        <td><Badge value={rel} tone={toneForStatus(rel)} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="fxa-card">
          <div className="fxa-mif-section-head">
            <h2>AI Market Reasoning History</h2>
            <Badge value={String(reasoningRows.length)} />
          </div>
          {reasoningRows.length === 0 ? (
            <p className="fxa-muted">No AI reasoning runs.</p>
          ) : (
            <div className="fxa-mif-table-wrap">
              <table className="fxa-mif-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>Run ID</th>
                    <th>Status</th>
                    <th>Model</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {reasoningRows.map((a, i) => {
                    const row = asRecord(a);
                    const id = String(row.reasoningRunId ?? "");
                    const status = String(row.status ?? "—");
                    return (
                      <tr key={id || String(i)}>
                        <td>
                          <button
                            type="button"
                            className="fxa-btn-secondary fxa-mif-open"
                            disabled={!id || busy != null}
                            onClick={() => void openReasoning(id)}
                          >
                            <ExternalLink size={12} strokeWidth={2} aria-hidden="true" />
                            Open
                          </button>
                        </td>
                        <td><TruncId id={id} n={14} /></td>
                        <td><Badge value={status} tone={toneForStatus(status)} /></td>
                        <td className="fxa-muted">{String(row.modelIdentifier ?? "n/a")}</td>
                        <td className="fxa-muted">{formatTs(row.calculatedAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {selectedReasoning ? (
        <section className="fxa-card fxa-mif-detail" data-ai-reasoning-detail>
          <div className="fxa-mif-section-head">
            <h2>
              <Brain size={15} strokeWidth={2} aria-hidden="true" />
              AI Reasoning Detail
            </h2>
            <Badge value={String(selectedReasoning.status ?? "—")} tone={toneForStatus(String(selectedReasoning.status ?? ""))} />
          </div>
          <div className="fxa-mif-detail-meta">
            <span>prompt <strong>{String(selectedReasoning.promptVersion ?? "—")}</strong></span>
            <span>contract <strong>{String(selectedReasoning.contractId ?? "—")}</strong></span>
            <span>doesNotApprove <strong>{String(selectedReasoning.doesNotApproveAiReasoning)}</strong></span>
            <span>executionReadiness <strong>{String(selectedReasoning.executionReadiness ?? "—")}</strong></span>
          </div>
          <p><strong>Overview:</strong> {String(output.marketOverview ?? "—")}</p>
          <p><strong>Evidence support:</strong> {String(output.evidenceSupportStatus ?? "UNAVAILABLE")}</p>
          <div className="fxa-mif-scenario-grid">
            <article>
              <h3>Bullish · {String(bullish.status ?? "—")}</h3>
              <p>{String(bullish.summary ?? "—")}</p>
              <p className="fxa-muted">
                price={String(bullish.priceContextStatus ?? "LEVELS_NOT_PROVIDED")} · support refs=
                {Array.isArray(bullish.supportingEvidenceRefs)
                  ? (bullish.supportingEvidenceRefs as unknown[]).length
                  : 0}
              </p>
              <p className="fxa-muted">
                confirm: {JSON.stringify((bullish.confirmationConditions as unknown[])?.slice?.(0, 2) ?? [])}
              </p>
              <p className="fxa-muted">
                invalidation: {JSON.stringify((bullish.invalidationConditions as unknown[])?.slice?.(0, 2) ?? [])}
              </p>
            </article>
            <article>
              <h3>Bearish · {String(bearish.status ?? "—")}</h3>
              <p>{String(bearish.summary ?? "—")}</p>
              <p className="fxa-muted">
                price={String(bearish.priceContextStatus ?? "LEVELS_NOT_PROVIDED")} · support refs=
                {Array.isArray(bearish.supportingEvidenceRefs)
                  ? (bearish.supportingEvidenceRefs as unknown[]).length
                  : 0}
              </p>
              <p className="fxa-muted">
                confirm: {JSON.stringify((bearish.confirmationConditions as unknown[])?.slice?.(0, 2) ?? [])}
              </p>
              <p className="fxa-muted">
                invalidation: {JSON.stringify((bearish.invalidationConditions as unknown[])?.slice?.(0, 2) ?? [])}
              </p>
            </article>
          </div>
          <p><strong>Missing:</strong> {JSON.stringify((output.missingInformation as unknown[])?.slice?.(0, 6) ?? [])}</p>
          <p><strong>Contradictions:</strong> {JSON.stringify((output.contradictions as unknown[])?.slice?.(0, 4) ?? [])}</p>
          <p><strong>Conclusion:</strong> {String(output.reasoningConclusion ?? "—")}</p>
          <p className="fxa-muted">{String(selectedReasoning.disclaimer ?? "")}</p>
        </section>
      ) : null}

      {lastOd ? (
        <section className="fxa-card fxa-mif-detection">
          <div className="fxa-mif-section-head">
            <h2>Last Detection Snapshot</h2>
            <Badge value={String(lastOd.analysisStatus ?? "—")} tone={toneForStatus(String(lastOd.analysisStatus ?? ""))} />
          </div>
          <div className="fxa-mif-detail-meta">
            <span>provider <strong>{String(lastOd.providerId ?? "—")}</strong></span>
            <span>quality <strong>{String(lastOd.dataQualityStatus ?? "—")}</strong></span>
            <span>run <TruncId id={lastOd.requestId} n={16} /></span>
            <span>placesOrders <strong>{String(lastOd.placesOrders)}</strong></span>
            <span>mutatesBroker <strong>{String(lastOd.mutatesBroker)}</strong></span>
            <span>acceptsForExecution <strong>{String(lastOd.acceptsForExecution)}</strong></span>
          </div>
          {(() => {
            const dq = asRecord(lastOd.dataQualityDiagnostics);
            if (!Object.keys(dq).length) return null;
            return (
              <p className="fxa-muted">
                quality driver: {String(dq.explanation ?? dq.analysisStatusDriver ?? "—")} · codes=
                {JSON.stringify(dq.primaryFindingCodes ?? [])} · sessionCalendarMissing=
                {String(dq.sessionCalendarAuthorityMissing)}
              </p>
            );
          })()}
        </section>
      ) : null}
    </div>
  );
}
