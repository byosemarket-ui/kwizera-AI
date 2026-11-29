/**
 * Phase 5F STEP 2 — ForexAdmin Historical Analogue Research (read-only UI).
 * Backend is source of truth for ranking/similarity/outcomes.
 * Similarity is NOT probability. No execution controls.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  History,
  Lock,
  RefreshCw,
  Search,
  ShieldOff,
  XCircle,
  Zap,
} from "lucide-react";
import { forexProvidersApi } from "./api";
import {
  ANALOGUE_DOCUMENTED_LIMITATIONS,
  ANALOGUE_MODE_OPTIONS,
  ANALOGUE_SIMILARITY_LABEL,
  asRecord,
  formatPct,
  formatScore,
  formatUnixSec,
  partitionDatasets,
  shortId,
  similarityNeverProbabilityCopy,
  summarizeCoverage,
  validateAnalogueReferenceInput,
} from "./analogue-ui-helpers";

type Busy =
  | "overview"
  | "reference"
  | "search"
  | "history"
  | "detail"
  | null;

function Badge({ value, tone }: { value: string; tone?: "ok" | "warn" | "danger" }) {
  return (
    <span className="fxa-badge" data-tone={tone}>
      {value}
    </span>
  );
}

function TruncId({ id, n = 14 }: { id: unknown; n?: number }) {
  const full = String(id ?? "");
  if (!full) return <span className="fxa-muted">—</span>;
  return (
    <code className="fxa-har-id" title={full}>
      {shortId(full, n)}
    </code>
  );
}

function ContributionBars({
  contributions,
}: {
  contributions: Array<Record<string, unknown>>;
}) {
  if (!contributions.length) {
    return <p className="fxa-muted">No feature contributions returned.</p>;
  }
  const max = Math.max(
    0.001,
    ...contributions.map((c) => Math.abs(Number(c.contribution) || 0)),
  );
  return (
    <div className="fxa-har-contribs">
      {contributions.map((c) => {
        const name = String(c.name ?? "");
        const available = c.available === true;
        const contrib = Number(c.contribution);
        const width = available && Number.isFinite(contrib) ? (Math.abs(contrib) / max) * 100 : 0;
        return (
          <div key={name} className="fxa-har-contrib-row">
            <code>{name}</code>
            <div
              className="fxa-har-contrib-track"
              title={
                available
                  ? `ref=${String(c.referenceValue)} cand=${String(c.candidateValue)} weight=${String(c.weight)}`
                  : "Feature unavailable — not treated as a match"
              }
            >
              <div
                className="fxa-har-contrib-fill"
                data-available={available ? "true" : "false"}
                style={{ width: `${width}%` }}
              />
            </div>
            <span className="fxa-muted">{available ? formatScore(contrib) : "n/a"}</span>
          </div>
        );
      })}
    </div>
  );
}

export function ForexAdminMt5HfmAnaloguePage() {
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [apiDown, setApiDown] = useState(false);
  const [lastRefreshAt, setLastRefreshAt] = useState<string | null>(null);

  const [coverageSummary, setCoverageSummary] = useState<Record<string, unknown> | null>(null);
  const [datasets, setDatasets] = useState<Array<Record<string, unknown>>>([]);
  const [datasetsTotal, setDatasetsTotal] = useState<number | null>(null);
  const [history, setHistory] = useState<
    Array<{ searchId: string; searchHash: string; createdAt: string; status: string }>
  >([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyOffset, setHistoryOffset] = useState(0);

  const [datasetId, setDatasetId] = useState("");
  const [tipOpenTimeSec, setTipOpenTimeSec] = useState("");
  const [lookbackBars, setLookbackBars] = useState("16");
  const [warmupBars, setWarmupBars] = useState("24");
  const [eligibilityMode, setEligibilityMode] = useState("PRICE_ACTION");
  const [maxResults, setMaxResults] = useState("10");
  const [maxCandidates, setMaxCandidates] = useState("800");
  const [stride, setStride] = useState("4");
  const [timeoutMs, setTimeoutMs] = useState("12000");
  const [allowCrossInstrument, setAllowCrossInstrument] = useState(true);
  const [symbolFilter, setSymbolFilter] = useState("");
  const [tfFilter, setTfFilter] = useState("");

  const [reference, setReference] = useState<Record<string, unknown> | null>(null);
  const [search, setSearch] = useState<Record<string, unknown> | null>(null);
  const [selectedAnalogue, setSelectedAnalogue] = useState<Record<string, unknown> | null>(null);

  const { complete, incomplete } = useMemo(() => partitionDatasets(datasets), [datasets]);
  const instruments = useMemo(
    () => [...new Set(datasets.map((d) => String(d.instrument ?? "")).filter(Boolean))].sort(),
    [datasets],
  );
  const timeframes = useMemo(
    () => [...new Set(datasets.map((d) => String(d.timeframe ?? "")).filter(Boolean))].sort(),
    [datasets],
  );
  const filterRows = useCallback(
    (rows: Array<Record<string, unknown>>) =>
      rows.filter((d) => {
        if (symbolFilter && String(d.instrument) !== symbolFilter) return false;
        if (tfFilter && String(d.timeframe) !== tfFilter) return false;
        return true;
      }),
    [symbolFilter, tfFilter],
  );
  const completeView = useMemo(() => filterRows(complete), [complete, filterRows]);
  const incompleteView = useMemo(() => filterRows(incomplete), [incomplete, filterRows]);
  const cov = summarizeCoverage(coverageSummary);
  const analogues = useMemo(() => {
    const list = search?.analogues;
    return Array.isArray(list) ? (list as Array<Record<string, unknown>>) : [];
  }, [search]);
  const stats = asRecord(search?.stats);
  const searchRef = asRecord(search?.reference);

  const loadOverview = useCallback(async () => {
    setBusy("overview");
    setError(null);
    setApiDown(false);
    try {
      const [covRes, dsRes, hist] = await Promise.all([
        forexProvidersApi.mt5HfmMifResearchCoverage(),
        forexProvidersApi.mt5HfmMifResearchDatasets({ limit: 200, offset: 0 }),
        forexProvidersApi.mt5HfmMifAnalogueSearchesList({ limit: 20, offset: historyOffset }),
      ]);
      setCoverageSummary(asRecord(covRes.summary));
      setDatasets(dsRes.datasets ?? []);
      setDatasetsTotal(
        typeof dsRes.total === "number" && Number.isFinite(dsRes.total) ? dsRes.total : (dsRes.datasets?.length ?? null),
      );
      setHistory(hist.searches ?? []);
      setHistoryTotal(hist.total ?? 0);
      if (!datasetId && (dsRes.datasets?.length ?? 0) > 0) {
        const firstComplete = (dsRes.datasets ?? []).find(
          (d) => d.status === "COMPLETE" && d.suitableForCandleResearch === true,
        );
        if (firstComplete) {
          setDatasetId(String(firstComplete.datasetId ?? ""));
          if (firstComplete.endTime != null) setTipOpenTimeSec(String(firstComplete.endTime));
        }
      }
      setLastRefreshAt(new Date().toISOString());
      setNote("Research overview refreshed from live HFM_MT5 archive APIs.");
    } catch (err) {
      setApiDown(true);
      setError(err instanceof Error ? err.message : "Failed to load research overview.");
    } finally {
      setBusy(null);
    }
  }, [datasetId, historyOffset]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  function onPickDataset(id: string) {
    setDatasetId(id);
    const row = datasets.find((d) => String(d.datasetId) === id);
    if (row?.endTime != null) setTipOpenTimeSec(String(row.endTime));
    setReference(null);
  }

  function scrollToReference() {
    document.getElementById("fxa-har-reference")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function buildReference() {
    const v = validateAnalogueReferenceInput({
      datasetId,
      tipOpenTimeSec,
      lookbackBars,
      warmupBars,
      eligibilityMode,
    });
    if (!v.ok) {
      setError(v.message);
      return;
    }
    setBusy("reference");
    setError(null);
    setNote(null);
    try {
      const row = datasets.find((d) => String(d.datasetId) === datasetId);
      const res = await forexProvidersApi.mt5HfmMifAnalogueReference({
        datasetId,
        tipOpenTimeSec: Number(tipOpenTimeSec),
        version: row?.version != null ? Number(row.version) : undefined,
        lookbackBars: Number(lookbackBars),
        warmupBars: Number(warmupBars),
        eligibilityMode,
      });
      setReference(asRecord(res.reference));
      setNote(`Reference frozen: ${shortId(asRecord(res.reference).referenceId, 24)}`);
    } catch (err) {
      const e = err as Error & { code?: string };
      setError(e.code ? `${e.code}: ${e.message}` : e.message || "Reference build failed.");
      setReference(null);
    } finally {
      setBusy(null);
    }
  }

  async function runSearch() {
    const v = validateAnalogueReferenceInput({
      datasetId,
      tipOpenTimeSec,
      lookbackBars,
      warmupBars,
      eligibilityMode,
    });
    if (!v.ok) {
      setError(v.message);
      return;
    }
    if (busy === "search") return;
    setBusy("search");
    setError(null);
    setNote(null);
    setSelectedAnalogue(null);
    try {
      const row = datasets.find((d) => String(d.datasetId) === datasetId);
      const res = await forexProvidersApi.mt5HfmMifAnalogueSearch({
        datasetId,
        tipOpenTimeSec: Number(tipOpenTimeSec),
        version: row?.version != null ? Number(row.version) : undefined,
        lookbackBars: Number(lookbackBars),
        warmupBars: Number(warmupBars),
        eligibilityMode,
        params: {
          maxResults: Math.min(100, Math.max(1, Number(maxResults) || 10)),
          maxCandidatesScanned: Math.min(50000, Math.max(1, Number(maxCandidates) || 800)),
          stride: Math.max(1, Number(stride) || 4),
          timeoutMs: Math.max(100, Number(timeoutMs) || 12000),
          allowCrossInstrument,
          maxDatasets: 54,
        },
      });
      const s = asRecord(res.search);
      setSearch(s);
      setReference(asRecord(s.reference));
      setNote(
        `Search ${String(s.status)} · results=${Array.isArray(s.analogues) ? s.analogues.length : 0} · ${res.note ?? ANALOGUE_SIMILARITY_LABEL}`,
      );
      await loadOverview();
    } catch (err) {
      const e = err as Error & { code?: string; status?: number };
      if (e.status === 403) {
        setError("Unauthorized or admin token missing — cannot run analogue search.");
      } else {
        setError(e.code ? `${e.code}: ${e.message}` : e.message || "Analogue search failed.");
      }
    } finally {
      setBusy(null);
    }
  }

  async function openSearch(searchId: string) {
    setBusy("history");
    setError(null);
    try {
      const res = await forexProvidersApi.mt5HfmMifAnalogueSearchGet(searchId);
      const s = asRecord(res.search);
      setSearch(s);
      setReference(asRecord(s.reference));
      setSelectedAnalogue(null);
      setNote(`Loaded persisted search ${shortId(searchId, 28)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load search.");
    } finally {
      setBusy(null);
    }
  }

  async function openAnalogue(analogueId: string) {
    const sid = String(search?.searchId ?? "");
    if (!sid) return;
    setBusy("detail");
    setError(null);
    try {
      const res = await forexProvidersApi.mt5HfmMifAnalogueResultGet(sid, analogueId);
      setSelectedAnalogue(asRecord(res.analogue));
    } catch (err) {
      const local = analogues.find((a) => String(a.analogueId) === analogueId) ?? null;
      setSelectedAnalogue(local);
      if (!local) setError(err instanceof Error ? err.message : "Failed to load analogue detail.");
    } finally {
      setBusy(null);
    }
  }

  const detailSim = asRecord(selectedAnalogue?.similarity);
  const detailOutcome = asRecord(selectedAnalogue?.outcome);
  const detailContribs = Array.isArray(detailSim.contributions)
    ? (detailSim.contributions as Array<Record<string, unknown>>)
    : [];
  const detailHorizons = Array.isArray(detailOutcome.horizons)
    ? (detailOutcome.horizons as Array<Record<string, unknown>>)
    : [];

  const limitGroups = {
    archive: ANALOGUE_DOCUMENTED_LIMITATIONS.slice(0, 3),
    matching: ANALOGUE_DOCUMENTED_LIMITATIONS.slice(6, 8),
    cost: ANALOGUE_DOCUMENTED_LIMITATIONS.slice(3, 6),
    probability: ANALOGUE_DOCUMENTED_LIMITATIONS.slice(8, 10),
  };

  return (
    <div className="fxa-page" data-forex-admin-historical-analogue>
      <header className="fxa-page-header fxa-har-page-header">
        <div className="fxa-har-title-row">
          <History size={18} strokeWidth={2} aria-hidden="true" />
          <div>
            <h1>Historical Analogue Research</h1>
            <p className="fxa-muted">
              Phase 5F STEP 2 — HFM_MT5 research archive only. Analytical / read-only.
              {" "}
              <strong>{ANALOGUE_SIMILARITY_LABEL}.</strong>
              {" "}
              Probability calibration is not implemented. No execution controls.
            </p>
          </div>
        </div>
      </header>

      <section className="fxa-card fxa-har-identity">
        <div className="fxa-har-identity-main">
          <Archive size={16} strokeWidth={2} aria-hidden="true" />
          <strong>Analogue Research (HFM_MT5)</strong>
        </div>
        <div className="fxa-har-flags">
          <Badge value="Mode: PRICE_ACTION (v1)" />
          <Badge value="Analytical Only" tone="ok" />
          <Badge value="No Execution" tone="danger" />
          <Badge value="Similarity ≠ Probability" />
          <Badge value="Worker OFF" />
          <Badge value="Export gate OFF" tone="warn" />
        </div>
      </section>

      {apiDown ? (
        <section className="fxa-card fxa-har-api-down">
          <h2>API unavailable</h2>
          <p className="fxa-muted">
            Could not reach research/analogue endpoints. ForexAdmin remains usable; retry when the
            service is healthy. No mock results are shown.
          </p>
          <button type="button" className="fxa-btn" disabled={busy != null} onClick={() => void loadOverview()}>
            <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
            Retry overview
          </button>
        </section>
      ) : null}

      {error ? (
        <div className="fxa-error" role="alert">
          {error}
        </div>
      ) : null}
      {note ? <p className="fxa-muted fxa-har-note">{note}</p> : null}

      <section className="fxa-card fxa-har-toolbar" data-analogue-overview>
        <div className="fxa-har-toolbar-row">
          <label className="fxa-har-field">
            Symbol
            <select
              className="fxa-input"
              value={symbolFilter}
              onChange={(e) => setSymbolFilter(e.target.value)}
              aria-label="Filter datasets by symbol"
            >
              <option value="">All</option>
              {instruments.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="fxa-har-field">
            TF
            <select
              className="fxa-input"
              value={tfFilter}
              onChange={(e) => setTfFilter(e.target.value)}
              aria-label="Filter datasets by timeframe"
            >
              <option value="">All</option>
              {timeframes.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>
          <div className="fxa-har-actions">
            <button type="button" className="fxa-btn-secondary" disabled={busy != null} onClick={() => void loadOverview()}>
              <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
              {busy === "overview" ? "Refreshing…" : "Refresh"}
            </button>
            <button type="button" className="fxa-btn fxa-har-primary" disabled={busy != null} onClick={() => void runSearch()} data-analogue-search-submit>
              <Search size={14} strokeWidth={2} aria-hidden="true" />
              {busy === "search" ? "Searching…" : "Run Search"}
            </button>
            <button type="button" className="fxa-btn-secondary" disabled={busy != null} onClick={scrollToReference}>
              <Lock size={14} strokeWidth={2} aria-hidden="true" />
              Build Reference
            </button>
          </div>
          <span className="fxa-muted fxa-har-refresh-meta">
            Last refresh {lastRefreshAt ? lastRefreshAt.replace("T", " ").replace(/\.\d{3}Z$/, "Z") : "—"}
          </span>
        </div>

        <div className="fxa-har-metrics">
          <article className="fxa-har-metric"><Archive size={14} aria-hidden="true" /><div><span>Archived</span><strong>{cov.archived}</strong></div></article>
          <article className="fxa-har-metric" data-tone="ok"><CheckCircle2 size={14} aria-hidden="true" /><div><span>Complete</span><strong>{cov.complete}</strong></div></article>
          <article className="fxa-har-metric" data-tone="ok"><Zap size={14} aria-hidden="true" /><div><span>Eligible</span><strong>{cov.eligible}</strong></div></article>
          <article className="fxa-har-metric" data-tone="warn"><XCircle size={14} aria-hidden="true" /><div><span>Incomplete</span><strong>{incomplete.length}</strong></div></article>
          <article className="fxa-har-metric"><Database size={14} aria-hidden="true" /><div><span>Cells</span><strong>{cov.cells}</strong></div></article>
          <article className="fxa-har-metric"><History size={14} aria-hidden="true" /><div><span>History</span><strong>{historyTotal}</strong></div></article>
        </div>
        <p className="fxa-muted fxa-har-stats-line">
          Registry datasets{" "}
          {cov.registry > 0 ? cov.registry : datasetsTotal != null ? datasetsTotal : "—"}.
          {" "}Last search:{" "}
          {search ? `${String(search.status)} · ${shortId(search.searchId, 22)}` : "none loaded"}.
          Scanned={String(stats.candidatesScanned ?? "—")} · returned=
          {String(stats.resultsReturned ?? analogues.length)} · suppressed=
          {String(stats.candidatesSuppressed ?? "—")} · durationMs=
          {String(stats.durationMs ?? "—")}.
        </p>
      </section>

      <div className="fxa-har-grid">
        <section className="fxa-card">
          <div className="fxa-har-section-head">
            <h2><CheckCircle2 size={15} aria-hidden="true" /> Complete / Candle-Eligible</h2>
            <Badge value={String(completeView.length)} tone="ok" />
          </div>
          <div className="fxa-har-table-wrap">
            <table className="fxa-har-table">
              <thead>
                <tr>
                  <th>Instrument</th>
                  <th>TF</th>
                  <th>n</th>
                  <th>Dataset</th>
                </tr>
              </thead>
              <tbody>
                {completeView.slice(0, 40).map((d) => (
                  <tr key={String(d.datasetId)}>
                    <td>{String(d.instrument)}</td>
                    <td>{String(d.timeframe)}</td>
                    <td>{String(d.candleCount)}</td>
                    <td>
                      <button type="button" className="fxa-linkish" onClick={() => onPickDataset(String(d.datasetId))} title={String(d.datasetId)}>
                        {shortId(d.datasetId, 18)}
                      </button>
                    </td>
                  </tr>
                ))}
                {!completeView.length ? (
                  <tr><td colSpan={4} className="fxa-muted">No COMPLETE eligible datasets in response.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>

        <section className="fxa-card">
          <div className="fxa-har-section-head">
            <h2><XCircle size={15} aria-hidden="true" /> Incomplete / Excluded</h2>
            <Badge value={String(incompleteView.length)} tone="warn" />
          </div>
          <div className="fxa-har-table-wrap">
            <table className="fxa-har-table">
              <thead>
                <tr>
                  <th>Instrument</th>
                  <th>TF</th>
                  <th>Status</th>
                  <th>Dataset</th>
                </tr>
              </thead>
              <tbody>
                {incompleteView.slice(0, 40).map((d) => (
                  <tr key={`${String(d.datasetId)}:${String(d.version)}`}>
                    <td>{String(d.instrument)}</td>
                    <td>{String(d.timeframe)}</td>
                    <td><Badge value={String(d.status ?? "?")} tone="warn" /></td>
                    <td><TruncId id={d.datasetId} n={18} /></td>
                  </tr>
                ))}
                {!incompleteView.length ? (
                  <tr><td colSpan={4} className="fxa-muted">No INCOMPLETE rows in current page.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="fxa-har-grid">
        <section className="fxa-card" data-analogue-reference id="fxa-har-reference">
          <div className="fxa-har-section-head">
            <h2><Lock size={15} aria-hidden="true" /> Reference State Builder</h2>
            {reference ? <Badge value="FROZEN" tone="ok" /> : <Badge value="Not frozen" tone="warn" />}
          </div>
          <p className="fxa-muted">
            Tip must be a CLOSED candle open-time from an immutable COMPLETE dataset. Reference is
            frozen once built — rebuild to change inputs (no in-place edit).
          </p>
          <div className="fxa-har-form">
            <label className="fxa-har-field">
              Dataset
              <select className="fxa-input" value={datasetId} onChange={(e) => onPickDataset(e.target.value)}>
                <option value="">Select COMPLETE dataset…</option>
                {complete.map((d) => (
                  <option key={String(d.datasetId)} value={String(d.datasetId)}>
                    {String(d.instrument)} {String(d.timeframe)} · n={String(d.candleCount)} · {shortId(d.datasetId, 16)}
                  </option>
                ))}
              </select>
            </label>
            <label className="fxa-har-field">
              Tip openTimeSec
              <input className="fxa-input" value={tipOpenTimeSec} onChange={(e) => setTipOpenTimeSec(e.target.value)} />
            </label>
            <label className="fxa-har-field">
              Lookback
              <input className="fxa-input" value={lookbackBars} onChange={(e) => setLookbackBars(e.target.value)} />
            </label>
            <label className="fxa-har-field">
              Warmup
              <input className="fxa-input" value={warmupBars} onChange={(e) => setWarmupBars(e.target.value)} />
            </label>
            <label className="fxa-har-field fxa-har-field-wide">
              Mode
              <select className="fxa-input" value={eligibilityMode} onChange={(e) => setEligibilityMode(e.target.value)}>
                {ANALOGUE_MODE_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value} disabled={!m.supportedForSearch}>{m.label}</option>
                ))}
              </select>
            </label>
            <button type="button" className="fxa-btn fxa-har-primary" disabled={busy != null} onClick={() => void buildReference()}>
              <Lock size={14} strokeWidth={2} aria-hidden="true" />
              {busy === "reference" ? "Freezing…" : "Freeze Reference"}
            </button>
          </div>
          {reference ? (
            <div className="fxa-har-frozen" data-analogue-reference-frozen>
              <p><TruncId id={reference.referenceId} n={36} /></p>
              <ul className="fxa-har-meta-list">
                <li>{String(reference.instrument)} / {String(reference.timeframe)} · tip {formatUnixSec(reference.tipOpenTimeSec)} ({String(reference.tipOpenTimeSec)})</li>
                <li>dataset <TruncId id={reference.datasetId} n={28} /> v{String(reference.datasetVersion)} · hash <TruncId id={reference.contentHash} n={16} /></li>
                <li>lookback={String(reference.lookbackBars)} warmup={String(reference.warmupBars)} · featureSet {String(reference.featureSetId)}@{String(reference.featureSetVersion)}</li>
                <li>PIT: {(Array.isArray(reference.pitWarnings) ? reference.pitWarnings : []).join("; ") || "—"}</li>
                <li>Cost: {(Array.isArray(reference.costWarnings) ? reference.costWarnings : []).join("; ") || "—"}</li>
                <li>
                  Safety: placesOrders={String(reference.placesOrders)} mutatesBroker=
                  {String(reference.mutatesBroker)} acceptsForExecution=
                  {String(reference.acceptsForExecution)} similarityIsNotProbability=
                  {String(reference.similarityIsNotProbability)}
                </li>
              </ul>
            </div>
          ) : (
            <p className="fxa-muted">No frozen reference yet.</p>
          )}
        </section>

        <section className="fxa-card fxa-har-limitations" data-analogue-limitations>
          <div className="fxa-har-section-head">
            <h2><AlertTriangle size={15} aria-hidden="true" /> Limitations &amp; Data Quality</h2>
          </div>
          <div className="fxa-har-limit-groups">
            <div>
              <h3>Archive coverage</h3>
              <ul>{limitGroups.archive.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
            <div>
              <h3>Matching capability</h3>
              <ul>{limitGroups.matching.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
            <div>
              <h3>Historical cost data</h3>
              <ul>{limitGroups.cost.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
            <div>
              <h3>Probability &amp; prediction</h3>
              <ul>{limitGroups.probability.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
          </div>
          <p className="fxa-muted">
            Live coverage summary above is from GET /research/coverage when available. Documented
            archive-depth notes that are not API fields are labelled as documented limitations, not
            live metrics.
          </p>
          <p className="fxa-muted">
            Safety gates (UI contract): placesOrders=false · mutatesBroker=false · acceptsForExecution=false ·
            Worker OFF · Export gate OFF. Similarity is NOT probability.
          </p>
        </section>
      </div>

      <section className="fxa-card" data-analogue-search>
        <div className="fxa-har-section-head">
          <h2><Search size={15} aria-hidden="true" /> Analogue Search Configuration</h2>
          {search ? (
            <Badge value={String(search.status)} tone={String(search.status) === "COMPLETED" ? "ok" : "warn"} />
          ) : null}
        </div>
        <p className="fxa-muted">
          Synchronous bounded search (no background worker). Submitting again while busy is blocked.
          Cross-instrument matching is same-timeframe ATR-normalized when enabled.
        </p>
        <div className="fxa-har-form fxa-har-search-form">
          <label className="fxa-har-field">
            Max Results
            <input className="fxa-input" value={maxResults} onChange={(e) => setMaxResults(e.target.value)} />
          </label>
          <label className="fxa-har-field">
            Max Candidates
            <input className="fxa-input" value={maxCandidates} onChange={(e) => setMaxCandidates(e.target.value)} />
          </label>
          <label className="fxa-har-field">
            Stride
            <input className="fxa-input" value={stride} onChange={(e) => setStride(e.target.value)} />
          </label>
          <label className="fxa-har-field">
            Timeout (ms)
            <input className="fxa-input" value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value)} />
          </label>
          <label className="fxa-har-check">
            <input type="checkbox" checked={allowCrossInstrument} onChange={(e) => setAllowCrossInstrument(e.target.checked)} />
            Allow cross-instrument (same TF, ATR-normalized)
          </label>
          <button type="button" className="fxa-btn fxa-har-primary" disabled={busy != null} onClick={() => void runSearch()} data-analogue-search-submit>
            <Search size={14} strokeWidth={2} aria-hidden="true" />
            {busy === "search" ? "Searching…" : "Run Search"}
          </button>
        </div>
        {search ? (
          <p className="fxa-muted">
            id=<TruncId id={search.searchId} n={28} /> · reason={String(search.statusReason ?? "—")} · hash=
            <TruncId id={search.searchHash} n={16} />
          </p>
        ) : null}
      </section>

      <div className="fxa-har-grid">
        <section className="fxa-card" data-analogue-results>
          <div className="fxa-har-section-head">
            <h2>Ranked Analogues</h2>
            <Badge value={String(analogues.length)} />
          </div>
          <p className="fxa-muted">
            Order is backend ranking. <strong>{ANALOGUE_SIMILARITY_LABEL}.</strong> Outcomes are historical only — not a forecast.
          </p>
          <div className="fxa-har-table-wrap">
            <table className="fxa-har-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Instrument</th>
                  <th>TF</th>
                  <th>Candidate tip</th>
                  <th>Similarity</th>
                  <th>Coverage</th>
                  <th>Outcome</th>
                  <th>Dataset</th>
                </tr>
              </thead>
              <tbody>
                {analogues.map((a, i) => {
                  const sim = asRecord(a.similarity);
                  const out = asRecord(a.outcome);
                  const horizons = Array.isArray(out.horizons) ? out.horizons : [];
                  const h0 = asRecord(horizons[0]);
                  return (
                    <tr key={String(a.analogueId)}>
                      <td>{i + 1}</td>
                      <td>{String(a.instrument)}</td>
                      <td>{String(a.timeframe)}</td>
                      <td>{formatUnixSec(a.tipOpenTimeSec)}</td>
                      <td>
                        <button type="button" className="fxa-linkish" onClick={() => void openAnalogue(String(a.analogueId))} title={ANALOGUE_SIMILARITY_LABEL}>
                          {formatScore(sim.score)}
                        </button>
                      </td>
                      <td>{formatPct(sim.comparableCoverage, 0)}</td>
                      <td>{h0.completeness ? `${String(h0.completeness)} h${String(h0.bars)}` : "—"}</td>
                      <td><TruncId id={a.datasetId} n={16} /></td>
                    </tr>
                  );
                })}
                {!analogues.length ? (
                  <tr>
                    <td colSpan={8} className="fxa-muted">
                      {search
                        ? "Empty results / insufficient comparable evidence for this search."
                        : "No search loaded. Freeze a reference and run search."}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          {searchRef.instrument ? (
            <p className="fxa-muted">
              Reference {String(searchRef.instrument)}/{String(searchRef.timeframe)} tip{" "}
              {formatUnixSec(searchRef.tipOpenTimeSec)}
            </p>
          ) : null}
        </section>

        <section className="fxa-card" data-analogue-history>
          <div className="fxa-har-section-head">
            <h2><History size={15} aria-hidden="true" /> Historical Search Library</h2>
            <Badge value={String(historyTotal)} />
          </div>
          <div className="fxa-har-pager">
            <button type="button" className="fxa-btn-secondary" disabled={busy != null || historyOffset <= 0} onClick={() => setHistoryOffset((o) => Math.max(0, o - 20))}>
              Prev
            </button>
            <button type="button" className="fxa-btn-secondary" disabled={busy != null || historyOffset + 20 >= historyTotal} onClick={() => setHistoryOffset((o) => o + 20)}>
              Next
            </button>
            <span className="fxa-muted">offset {historyOffset} / total {historyTotal}</span>
          </div>
          <div className="fxa-har-table-wrap">
            <table className="fxa-har-table">
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Status</th>
                  <th>Search ID</th>
                  <th>Hash</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.searchId}>
                    <td className="fxa-muted">{h.createdAt}</td>
                    <td><Badge value={h.status} tone={h.status === "COMPLETED" ? "ok" : "warn"} /></td>
                    <td>
                      <button type="button" className="fxa-linkish" onClick={() => void openSearch(h.searchId)} title={h.searchId}>
                        {shortId(h.searchId, 28)}
                      </button>
                    </td>
                    <td><TruncId id={h.searchHash} n={12} /></td>
                  </tr>
                ))}
                {!history.length ? (
                  <tr><td colSpan={4} className="fxa-muted">No persisted analogue searches yet.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {selectedAnalogue ? (
        <section className="fxa-card" data-analogue-detail>
          <div className="fxa-har-section-head">
            <h2>Analogue Detail</h2>
            <ShieldOff size={14} aria-hidden="true" />
          </div>
          <p><strong>{similarityNeverProbabilityCopy(detailSim.score)}</strong></p>
          <ul className="fxa-har-meta-list">
            <li>
              Candidate {String(selectedAnalogue.instrument)}/{String(selectedAnalogue.timeframe)} tip{" "}
              {formatUnixSec(selectedAnalogue.tipOpenTimeSec)}
            </li>
            <li>
              Dataset {String(selectedAnalogue.datasetId)} v{String(selectedAnalogue.datasetVersion)} ·
              hash {shortId(selectedAnalogue.contentHash, 16)}
            </li>
            <li>
              Feature set {String(detailSim.algorithmId)}@{String(detailSim.algorithmVersion)} · coverage{" "}
              {formatPct(detailSim.comparableCoverage)}
            </li>
            <li>
              Agreeing: {(Array.isArray(detailSim.agreeingFeatures) ? detailSim.agreeingFeatures : []).join(", ") || "—"}
            </li>
            <li>
              Disagreeing:{" "}
              {(Array.isArray(detailSim.disagreeingFeatures) ? detailSim.disagreeingFeatures : []).join(", ") || "—"}
            </li>
            <li>
              Unavailable:{" "}
              {(Array.isArray(detailSim.unavailableFeatures) ? detailSim.unavailableFeatures : []).join(", ") || "—"}
            </li>
            <li>
              Suppressed={String(selectedAnalogue.suppressed)} · reason=
              {String(selectedAnalogue.suppressionReason ?? "—")}
            </li>
            <li>
              PIT: {(Array.isArray(selectedAnalogue.pitWarnings) ? selectedAnalogue.pitWarnings : []).join("; ") || "—"}
            </li>
            <li>
              Cost: {(Array.isArray(selectedAnalogue.costWarnings) ? selectedAnalogue.costWarnings : []).join("; ") || "—"}
            </li>
            <li>
              Outcome sessionUncertainty={String(detailOutcome.sessionUncertainty)} costUncertainty=
              {String(detailOutcome.costUncertainty)} probabilityNotComputed=
              {String(detailOutcome.probabilityNotComputed)}
            </li>
          </ul>
          <h3>Feature contributions</h3>
          <ContributionBars contributions={detailContribs} />
          <h3>Outcome horizons (historical only)</h3>
          <div className="fxa-har-table-wrap">
            <table className="fxa-har-table">
              <thead>
                <tr>
                  <th>Bars</th>
                  <th>Completeness</th>
                  <th>Direction</th>
                  <th>Forward return</th>
                  <th>MFE</th>
                  <th>MAE</th>
                </tr>
              </thead>
              <tbody>
                {detailHorizons.map((h) => (
                  <tr key={String(h.bars)}>
                    <td>{String(h.bars)}</td>
                    <td>{String(h.completeness)}</td>
                    <td>{String(h.direction ?? "—")}</td>
                    <td>{formatPct(h.forwardReturn)}</td>
                    <td>{formatPct(h.mfe)}</td>
                    <td>{formatPct(h.mae)}</td>
                  </tr>
                ))}
                {!detailHorizons.length ? (
                  <tr><td colSpan={6} className="fxa-muted">No outcome horizons on this analogue.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <p className="fxa-muted">{String(asRecord(selectedAnalogue.explanation).disclaimer ?? "")}</p>
        </section>
      ) : null}
    </div>
  );
}
