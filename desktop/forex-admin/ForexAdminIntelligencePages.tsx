import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  BookOpen,
  Brain,
  ClipboardList,
  Cpu,
  Database,
  History,
  Info,
  KeyRound,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { forexIntelligenceApi, forexOpenAiApi, forexProvidersApi } from "./api";

function Badge({ value, tone }: { value: string; tone?: "ok" | "warn" | "danger" }) {
  return <span className="fxa-badge" data-tone={tone}>{value}</span>;
}

function Cap({ label, on }: { label: string; on: boolean }) {
  return (
    <span className="fxa-cap" data-on={on ? "true" : "false"}>
      <span className="fxa-cap-dot" aria-hidden="true" />
      {label}: {String(on)}
    </span>
  );
}

type OpenAiModelRow = {
  id: string;
  created: number | null;
  ownedBy: string | null;
  eligible: boolean;
  source?: string | null;
  gpt6Family?: boolean;
};

export function ForexAdminAiConfigurationPage() {
  const [readOnly, setReadOnly] = useState<Record<string, unknown> | null>(null);
  const [settings, setSettings] = useState<{
    knowledgeRagEnabled: boolean;
    memoryRetrievalEnabled: boolean;
    memoryMaxExamples: number;
    compactPromptMode: boolean;
    promptCharBudget: number;
  } | null>(null);
  const [audit, setAudit] = useState<Array<Record<string, unknown>>>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [providers, setProviders] = useState<Array<{ info: Record<string, unknown>; health: Record<string, unknown> }>>([]);
  const [unifiedNote, setUnifiedNote] = useState<string>("");
  const [openAiStatus, setOpenAiStatus] = useState<{
    configured: boolean;
    vaultUnlocked: boolean;
    model: string;
    modelEligible?: boolean;
    updatedAt: string | null;
    lastValidatedAt: string | null;
    lastValidationStatus: string | null;
    verificationDisplay?: string;
    lastVerificationNote?: string | null;
    modelsDiscoveredAt?: string | null;
    eligibleModelCount?: number | null;
    note: string;
  } | null>(null);
  const [openAiKey, setOpenAiKey] = useState("");
  const [openAiModel, setOpenAiModel] = useState("gpt-4o-mini");
  const [openAiBusy, setOpenAiBusy] = useState(false);
  const [openAiMessage, setOpenAiMessage] = useState<string | null>(null);
  const [modelRows, setModelRows] = useState<OpenAiModelRow[]>([]);
  const [modelFilter, setModelFilter] = useState("");
  const [modelsStale, setModelsStale] = useState(true);
  const [modelsDiscoveredAt, setModelsDiscoveredAt] = useState<string | null>(null);
  const [manualModel, setManualModel] = useState(false);

  const filteredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return modelRows;
    return modelRows.filter((m) => m.id.toLowerCase().includes(q));
  }, [modelRows, modelFilter]);

  const load = () => {
    void forexIntelligenceApi.configuration()
      .then((res) => {
        setReadOnly(res.readOnly);
        setSettings(res.configurable);
        setAudit(res.audit);
        setNote(res.note);
      })
      .catch((err: Error) => setError(err.message));
    void forexProvidersApi.list()
      .then((res) => setProviders(res.providers))
      .catch(() => setProviders([]));
    void forexProvidersApi.unifiedStatus()
      .then((res) => setUnifiedNote(res.note ?? `Phase ${res.phase} unified market-data health.`))
      .catch(() => setUnifiedNote(""));
    void forexOpenAiApi.status()
      .then((res) => {
        setOpenAiStatus(res.status);
        setOpenAiModel(res.status.model || res.defaultModel || "gpt-4o-mini");
      })
      .catch(() => setOpenAiStatus(null));
    void forexOpenAiApi.listModels()
      .then((res) => {
        setModelRows(res.models ?? []);
        setModelsStale(Boolean(res.stale));
        setModelsDiscoveredAt(res.discoveredAt);
        if (res.selectedModel) setOpenAiModel(res.selectedModel);
      })
      .catch(() => {
        /* cache may be empty before first refresh */
      });
  };

  useEffect(() => { load(); }, []);

  if (error) return <div className="fxa-error" role="alert">{error}</div>;
  if (!readOnly || !settings) return <p className="fxa-muted">Loading AI configuration…</p>;

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await forexIntelligenceApi.updateConfiguration(settings);
      setSettings(res.settings as typeof settings);
      setMessage(res.changed.length ? `Saved ${res.changed.length} change(s).` : "No changes.");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-forex-admin-ai-configuration>
      <section className="fxa-card fxa-ai-overview">
        <h2>
          <Settings2 size={16} strokeWidth={2} aria-hidden="true" />
          AI Configuration
        </h2>
        <p className="fxa-muted">
          Control panel for existing Forex AI infrastructure. External memory + knowledge only.
        </p>
        <div className="fxa-ai-status-row">
          <Badge value="MODEL TRAINING: Not active" tone="warn" />
          <Badge value="MEMORY LEARNING: Active" tone="ok" />
          <Badge value="KNOWLEDGE RETRIEVAL: Active" tone="ok" />
        </div>
      </section>

      <section className="fxa-card fxa-ai-readonly">
        <h3>
          <Info size={15} strokeWidth={2} aria-hidden="true" />
          Read-only system information
        </h3>
        <p className="fxa-muted">{note}</p>
        <div className="fxa-info-grid">
          <div className="fxa-info-tile"><span>Provider</span><strong>{String(readOnly.provider)}</strong></div>
          <div className="fxa-info-tile"><span>Model ID</span><strong>{String(readOnly.modelId)}</strong></div>
          <div className="fxa-info-tile"><span>Preferred model</span><strong>{String(readOnly.preferredModel)}</strong></div>
          <div className="fxa-info-tile"><span>Model status</span><strong>{String(readOnly.modelStatus)}</strong></div>
          <div className="fxa-info-tile"><span>Ollama exposure</span><strong>{String(readOnly.ollamaExposure)}</strong></div>
          <div className="fxa-info-tile"><span>Ollama host</span><strong>{String(readOnly.ollamaHostDisplay)}</strong></div>
          <div className="fxa-info-tile"><span>Prompt version</span><strong>{String(readOnly.promptVersion)}</strong></div>
          <div className="fxa-info-tile"><span>Decision engines</span><strong>scenario / confirmation / invalidation / risk — ACTIVE</strong></div>
        </div>
      </section>

      <section className="fxa-card fxa-openai-config" data-forex-admin-openai-config>
        <h3>
          <Brain size={15} strokeWidth={2} aria-hidden="true" />
          OpenAI provider (Phase 44A)
        </h3>
        <p className="fxa-muted fxa-openai-lead">
          Server-side encrypted API key for independent snapshot analysis. The key is never returned by GET,
          never shown after save, and never stored in browser storage.
        </p>
        <div className="fxa-openai-badges">
          <Badge
            value={openAiStatus?.configured ? "KEY CONFIGURED" : "KEY NOT CONFIGURED"}
            tone={openAiStatus?.configured ? "ok" : "warn"}
          />
          <Badge
            value={openAiStatus?.vaultUnlocked ? "VAULT UNLOCKED" : "VAULT LOCKED"}
            tone={openAiStatus?.vaultUnlocked ? "ok" : "danger"}
          />
          <Badge
            value={
              openAiStatus?.modelEligible === false
                ? `MODEL ${openAiStatus?.model || openAiModel} (INELIGIBLE)`
                : `MODEL ${openAiStatus?.model || openAiModel}`
            }
            tone={openAiStatus?.modelEligible === false ? "warn" : undefined}
          />
          <Badge
            value={openAiStatus?.verificationDisplay || "NOT VERIFIED"}
            tone={
              openAiStatus?.verificationDisplay === "VERIFIED"
                ? "ok"
                : openAiStatus?.verificationDisplay === "VERIFICATION_FAILED"
                  ? "danger"
                  : "warn"
            }
          />
        </div>
        <p className="fxa-muted">{openAiStatus?.note || "Loading OpenAI status…"}</p>
        {openAiStatus?.lastVerificationNote ? (
          <p className="fxa-muted fxa-openai-verify-note" data-openai-verify-note="true">
            {openAiStatus.lastVerificationNote}
          </p>
        ) : null}

        <div className="fxa-openai-form">
          <div className="fxa-openai-field">
            <label htmlFor="fxa-openai-key">
              <KeyRound size={13} strokeWidth={2} aria-hidden="true" />
              API key (write-only)
            </label>
            <input
              id="fxa-openai-key"
              type="password"
              autoComplete="off"
              value={openAiKey}
              onChange={(e) => setOpenAiKey(e.target.value)}
              placeholder={openAiStatus?.configured ? "•••••••• (enter to replace)" : "sk-…"}
              aria-label="OpenAI API key"
              className="fxa-openai-input"
            />
            <div className="fxa-openai-actions">
              <button
                type="button"
                className="fxa-btn"
                disabled={openAiBusy || !openAiKey.trim()}
                onClick={() => {
                  setOpenAiBusy(true);
                  setOpenAiMessage(null);
                  void forexOpenAiApi.saveKey({
                    apiKey: openAiKey.trim(),
                    model: openAiModel.trim() || undefined,
                  })
                    .then((res) => {
                      setOpenAiKey("");
                      setOpenAiStatus(res.status as typeof openAiStatus);
                      setOpenAiMessage(res.message);
                      load();
                    })
                    .catch((err: Error) => setOpenAiMessage(err.message))
                    .finally(() => setOpenAiBusy(false));
                }}
              >
                <Save size={14} strokeWidth={2} aria-hidden="true" />
                {openAiBusy ? "Saving…" : "Save encrypted key"}
              </button>
              <button
                type="button"
                className="fxa-btn-secondary"
                data-openai-verify-btn="true"
                disabled={
                  openAiBusy
                  || !openAiStatus?.configured
                  || openAiStatus?.vaultUnlocked === false
                }
                title="Bounded Chat Completions JSON ping using the saved encrypted key"
                onClick={() => {
                  setOpenAiBusy(true);
                  setOpenAiMessage(null);
                  void forexOpenAiApi.verify({ model: openAiModel.trim() || undefined })
                    .then((res) => {
                      setOpenAiStatus(res.status as typeof openAiStatus);
                      setOpenAiMessage(
                        `Verified ${res.model}${res.returnedModel ? ` (provider ${res.returnedModel})` : ""} · ${res.latencyMs} ms`,
                      );
                    })
                    .catch((err: Error & { payload?: { status?: typeof openAiStatus; error?: { message?: string }; note?: string } }) => {
                      if (err.payload?.status) setOpenAiStatus(err.payload.status);
                      setOpenAiMessage(err.payload?.error?.message || err.message || "Verification failed");
                      load();
                    })
                    .finally(() => setOpenAiBusy(false));
                }}
              >
                <ShieldCheck size={14} strokeWidth={2} aria-hidden="true" />
                Verify connection
              </button>
              <button
                type="button"
                className="fxa-btn-danger"
                disabled={openAiBusy || !openAiStatus?.configured}
                onClick={() => {
                  if (!window.confirm("Clear the stored OpenAI API key? Model selection is kept.")) return;
                  setOpenAiBusy(true);
                  setOpenAiMessage(null);
                  void forexOpenAiApi.clearKey()
                    .then((res) => {
                      setOpenAiKey("");
                      setOpenAiStatus(res.status as typeof openAiStatus);
                      setOpenAiMessage(res.message);
                    })
                    .catch((err: Error) => setOpenAiMessage(err.message))
                    .finally(() => setOpenAiBusy(false));
                }}
              >
                <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
                Clear key
              </button>
            </div>
          </div>

          <div className="fxa-openai-field">
            <div className="fxa-openai-model-head">
              <label htmlFor="fxa-openai-model-search">
                <Cpu size={13} strokeWidth={2} aria-hidden="true" />
                Model
              </label>
              <button
                type="button"
                className="fxa-btn-secondary fxa-openai-refresh"
                disabled={
                  openAiBusy
                  || !openAiStatus?.configured
                  || openAiStatus?.vaultUnlocked === false
                }
                title={
                  !openAiStatus?.configured
                    ? "Configure an API key before discovering models"
                    : "Fetch available models from OpenAI (server-side)"
                }
                onClick={() => {
                  setOpenAiBusy(true);
                  setOpenAiMessage(null);
                  void forexOpenAiApi.refreshModels()
                    .then((res) => {
                      setModelRows(res.models ?? []);
                      setModelsStale(false);
                      setModelsDiscoveredAt(res.discoveredAt);
                      setOpenAiStatus(res.status as typeof openAiStatus);
                      setOpenAiModel(res.selectedModel || openAiModel);
                      const gpt6Found = (res.gpt6Candidates ?? []).filter((c) => c.found).map((c) => c.id);
                      const gpt6Msg = gpt6Found.length
                        ? ` GPT-6 accessible: ${gpt6Found.join(", ")}.`
                        : " No GPT-6 candidates accessible to this key.";
                      setOpenAiMessage(
                        (res.selectedModelInDiscovery
                          ? `Refreshed ${res.models.length} eligible model(s) (listed ${res.listedCount ?? "?"}). Saved model is in the list.`
                          : `Refreshed ${res.models.length} eligible model(s) (listed ${res.listedCount ?? "?"}). Saved model was not replaced.`)
                        + gpt6Msg,
                      );
                    })
                    .catch((err: Error) => setOpenAiMessage(err.message))
                    .finally(() => setOpenAiBusy(false));
                }}
              >
                <RefreshCw size={13} strokeWidth={2} aria-hidden="true" />
                Refresh models
              </button>
            </div>
            <input
              id="fxa-openai-model-search"
              type="search"
              className="fxa-openai-input"
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value)}
              placeholder="Search models…"
              aria-label="Filter OpenAI models"
              disabled={modelRows.length === 0 && !manualModel}
            />
            {manualModel ? (
              <input
                type="text"
                className="fxa-openai-input"
                value={openAiModel}
                onChange={(e) => setOpenAiModel(e.target.value)}
                aria-label="OpenAI model manual entry"
                placeholder="gpt-4o-mini"
              />
            ) : (
              <select
                className="fxa-openai-select"
                value={
                  modelRows.some((m) => m.id === openAiModel)
                    ? openAiModel
                    : openAiModel
                      ? `__keep__:${openAiModel}`
                      : ""
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v.startsWith("__keep__:")) setOpenAiModel(v.slice("__keep__:".length));
                  else setOpenAiModel(v);
                }}
                aria-label="OpenAI model"
                disabled={modelRows.length === 0 && !openAiModel}
              >
                {!modelRows.some((m) => m.id === openAiModel) && openAiModel ? (
                  <option value={`__keep__:${openAiModel}`}>
                    {openAiModel} (saved — not in last discovery)
                  </option>
                ) : null}
                {modelRows.length === 0 ? (
                  <option value={openAiModel || ""}>
                    {openAiModel || "Refresh models after saving a key"}
                  </option>
                ) : null}
                {filteredModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}{m.gpt6Family ? " · gpt-6" : ""}{m.source === "probe" ? " · probed" : ""}
                  </option>
                ))}
              </select>
            )}
            <p className="fxa-muted fxa-openai-hint">
              {modelsDiscoveredAt
                ? `Last discovery ${modelsDiscoveredAt}${modelsStale ? " (stale)" : ""}. `
                : "No discovery yet. "}
              Saved model is authoritative for analysis. List membership ≠ Forex suitability.
              {" "}
              <button
                type="button"
                className="fxa-linkish"
                onClick={() => setManualModel((v) => !v)}
              >
                {manualModel ? "Use dropdown" : "Manual entry"}
              </button>
            </p>
            <div className="fxa-openai-actions">
              <button
                type="button"
                className="fxa-btn"
                disabled={openAiBusy || !openAiModel.trim()}
                onClick={() => {
                  setOpenAiBusy(true);
                  setOpenAiMessage(null);
                  void forexOpenAiApi.setModel(openAiModel.trim())
                    .then((res) => {
                      setOpenAiStatus(res.status as typeof openAiStatus);
                      setOpenAiModel(String((res.status as { model?: string }).model || openAiModel));
                      setOpenAiMessage(res.message);
                    })
                    .catch((err: Error) => setOpenAiMessage(err.message))
                    .finally(() => setOpenAiBusy(false));
                }}
              >
                <Save size={14} strokeWidth={2} aria-hidden="true" />
                Save model
              </button>
            </div>
          </div>
          {openAiMessage ? <p className="fxa-openai-msg" role="status">{openAiMessage}</p> : null}
        </div>
      </section>

      <section className="fxa-card" data-forex-admin-market-providers>
        <h3>
          <Database size={15} strokeWidth={2} aria-hidden="true" />
          Market Data Providers
        </h3>
        <p className="fxa-muted">
          Phase 31 unified registry — BINANCE + FXCM. Trading disabled. No cross-provider fallback.
          {unifiedNote ? ` ${unifiedNote}` : ""}
        </p>
        {providers.length === 0 ? (
          <p className="fxa-muted">Loading provider status…</p>
        ) : (
          <div className="fxa-provider-grid">
            {providers.map((p) => {
              const info = p.info;
              const health = p.health;
              const caps = (info.capabilities as Record<string, boolean>) ?? {};
              const isFxcm = String(info.provider) === "FXCM";
              return (
                <article
                  key={String(info.provider)}
                  className="fxa-provider-card"
                  data-provider={String(info.provider)}
                >
                  <header className="fxa-provider-head">
                    <strong>
                      <Activity size={14} strokeWidth={2} aria-hidden="true" />
                      {String(info.displayName ?? info.provider)}
                    </strong>
                    <div className="fxa-provider-meta">
                      <Badge
                        value={String(health.status)}
                        tone={health.status === "CONNECTED" ? "ok" : health.status === "NOT_CONFIGURED" || health.status === "DISABLED" ? "warn" : "danger"}
                      />
                      <span className="fxa-provider-env">{String(health.environmentLabel ?? "")}</span>
                    </div>
                  </header>
                  <div className="fxa-cap-grid">
                    <Cap label="instruments" on={Boolean(caps.instruments)} />
                    <Cap label="liveQuotes" on={Boolean(caps.liveQuotes)} />
                    <Cap label="streamingQuotes" on={Boolean(caps.streamingQuotes)} />
                    <Cap label="historicalPrices" on={Boolean(caps.historicalPrices)} />
                    <Cap label="candles" on={Boolean(caps.candles)} />
                    <Cap label="liveCandles" on={Boolean(caps.liveCandles)} />
                    <Cap label="trading" on={Boolean(caps.trading)} />
                    {isFxcm ? (
                      <>
                        <Cap label="authenticated" on={Boolean(health.authenticated)} />
                        <Cap label="liveStreamEnabled" on={Boolean(health.liveStreamEnabled)} />
                        <span className="fxa-cap fxa-cap-note">CONNECTED ≠ LIVE</span>
                      </>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="fxa-card fxa-ai-settings">
        <h3>
          <Settings2 size={15} strokeWidth={2} aria-hidden="true" />
          Configurable settings
        </h3>
        <div className="fxa-settings-grid">
          <label className="fxa-check">
            <input
              type="checkbox"
              checked={settings.knowledgeRagEnabled}
              onChange={(e) => setSettings({ ...settings, knowledgeRagEnabled: e.target.checked })}
            />
            <BookOpen size={13} strokeWidth={2} aria-hidden="true" />
            Knowledge RAG enabled
          </label>
          <label className="fxa-check">
            <input
              type="checkbox"
              checked={settings.memoryRetrievalEnabled}
              onChange={(e) => setSettings({ ...settings, memoryRetrievalEnabled: e.target.checked })}
            />
            <Brain size={13} strokeWidth={2} aria-hidden="true" />
            Memory retrieval enabled
          </label>
          <label className="fxa-check">
            <input
              type="checkbox"
              checked={settings.compactPromptMode}
              onChange={(e) => setSettings({ ...settings, compactPromptMode: e.target.checked })}
            />
            Compact prompt mode
          </label>
          <label className="fxa-num">
            Max memory examples
            <input
              className="fxa-input"
              type="number"
              min={0}
              max={3}
              value={settings.memoryMaxExamples}
              onChange={(e) => setSettings({
                ...settings,
                memoryMaxExamples: Math.min(3, Math.max(0, Number(e.target.value) || 0)),
              })}
            />
          </label>
          <label className="fxa-num">
            Prompt budget
            <input
              className="fxa-input"
              type="number"
              min={1600}
              max={2800}
              value={settings.promptCharBudget}
              onChange={(e) => setSettings({
                ...settings,
                promptCharBudget: Math.min(2800, Math.max(1600, Number(e.target.value) || 2800)),
              })}
            />
          </label>
          <button type="button" className="fxa-btn" disabled={saving} onClick={() => void save()}>
            <Save size={14} strokeWidth={2} aria-hidden="true" />
            {saving ? "Saving…" : "Save safe settings"}
          </button>
        </div>
        {message ? <p className="fxa-muted">{message}</p> : null}
      </section>

      <section className="fxa-card fxa-ai-audit">
        <h3>
          <History size={15} strokeWidth={2} aria-hidden="true" />
          Configuration audit
        </h3>
        {audit.length === 0 ? <p className="fxa-muted">No configuration changes yet.</p> : (
          <div className="fxa-audit-wrap">
            <table className="fxa-audit-table">
              <thead>
                <tr>
                  <th>
                    <ClipboardList size={12} strokeWidth={2} aria-hidden="true" />
                    Timestamp
                  </th>
                  <th>Setting</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {audit.slice(0, 20).map((a) => (
                  <tr key={String(a.id)}>
                    <td>{String(a.timestamp)}</td>
                    <td>{String(a.setting)}</td>
                    <td>
                      <span className="fxa-audit-old">{String(a.oldValue)}</span>
                      <span className="fxa-audit-arrow" aria-hidden="true">→</span>
                      <span className="fxa-audit-new">{String(a.newValue)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function ForexAdminRetrievalDiagnosticsPage() {
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [diagnostic, setDiagnostic] = useState<Record<string, unknown> | null>(null);
  const [ollama, setOllama] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const build = async () => {
    setBusy(true);
    setError(null);
    setOllama(null);
    try {
      const res = await forexIntelligenceApi.buildContext({
        symbol,
        timeframes: ["4h", "1h", "30m", "15m", "5m"],
      });
      setDiagnostic(res.diagnostic);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const testOllama = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await forexIntelligenceApi.testOllama();
      setOllama(res.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-forex-admin-retrieval-diagnostics>
      <section className="fxa-card">
        <h2>Retrieval Diagnostics</h2>
        <p className="fxa-muted">
          BUILD CONTEXT does not call Ollama. TEST OLLAMA probes internal inference only.
        </p>
        <div className="fxa-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <input
            className="fxa-input"
            style={{ maxWidth: 160 }}
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.trim().toUpperCase())}
          />
          <button type="button" className="fxa-btn" disabled={busy} onClick={() => void build()}>
            Build Context
          </button>
          <button type="button" className="fxa-btn-secondary" disabled={busy} onClick={() => void testOllama()}>
            Test Ollama
          </button>
        </div>
        {error ? <div className="fxa-error" role="alert">{error}</div> : null}
      </section>

      {diagnostic ? (
        <>
          <section className="fxa-card">
            <h3>CURRENT MARKET STATE</h3>
            <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", margin: 0 }}>
              {String(diagnostic.currentMarketContext ?? "")}
            </pre>
            <p className="fxa-muted">{String(diagnostic.mtfSummary ?? "")}</p>
            <p className="fxa-muted">{String(diagnostic.decisionState ?? "")}</p>
          </section>
          <section className="fxa-card">
            <h3>KNOWLEDGE CONTEXT</h3>
            <ul>
              {((diagnostic.knowledgeResults as Array<Record<string, unknown>>) ?? []).length === 0
                ? <li className="fxa-muted">No knowledge hits</li>
                : ((diagnostic.knowledgeResults as Array<Record<string, unknown>>)).map((k) => (
                  <li key={String(k.documentId)}>
                    <Badge value="METHODOLOGY" tone="ok" /> {String(k.title)} · {String(k.documentId)}
                  </li>
                ))}
            </ul>
          </section>
          <section className="fxa-card">
            <h3>MEMORY CONTEXT</h3>
            <ul>
              {((diagnostic.memoryResults as Array<Record<string, unknown>>) ?? []).length === 0
                ? <li className="fxa-muted">No memory hits</li>
                : ((diagnostic.memoryResults as Array<Record<string, unknown>>)).map((m) => (
                  <li key={String(m.memoryId)}>
                    <Badge value="HISTORICAL" tone="warn" /> {String(m.symbol)} · {String(m.scenario)} · {String(m.outcome)}
                    {" · "}{String(m.memoryId)}
                  </li>
                ))}
            </ul>
          </section>
          <section className="fxa-card">
            <h3>FINAL COMPACT CONTEXT</h3>
            <p className="fxa-muted">
              chars={String(diagnostic.promptChars)} / budget={String(diagnostic.promptBudget)}
              {" · "}withinBudget={String(diagnostic.withinBudget)}
              {" · "}calledOllama={String(diagnostic.calledOllama)}
            </p>
            <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", margin: 0, maxHeight: 360, overflow: "auto" }}>
              {String(diagnostic.finalCompactContext ?? "")}
            </pre>
          </section>
        </>
      ) : null}

      {ollama ? (
        <section className="fxa-card">
          <h3>Ollama test</h3>
          <ul>
            <li>ready: {String(ollama.ready)}</li>
            <li>code: {String(ollama.code)}</li>
            <li>model: {String(ollama.model)}</li>
            <li>latencyMs: {String(ollama.latencyMs)}</li>
            <li>exposure: {String(ollama.exposure)}</li>
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function ForexAdminSystemHealthPage() {
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await forexIntelligenceApi.health(true);
      setHealth(res.health);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  if (error) return <div className="fxa-error" role="alert">{error}</div>;
  if (!health) return <p className="fxa-muted">Loading system health…</p>;

  const model = (health.model as Record<string, unknown>) ?? {};
  const ollama = (health.ollama as Record<string, unknown>) ?? {};
  const knowledge = (health.knowledge as Record<string, unknown>) ?? {};
  const memory = (health.memory as Record<string, unknown>) ?? {};
  const aiPerf = (health.aiPerformance as Record<string, unknown>) ?? {};

  return (
    <div data-forex-admin-system-health>
      <section className="fxa-card">
        <div className="fxa-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <h2>System Health</h2>
          <button type="button" className="fxa-btn" disabled={busy} onClick={() => void refresh()}>
            Refresh AI Health
          </button>
        </div>
        <div className="fxa-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Badge value="MODEL TRAINING: Not active" tone="warn" />
          <Badge value="MEMORY LEARNING: Active" tone="ok" />
          <Badge value="KNOWLEDGE RETRIEVAL: Active" tone="ok" />
          <Badge value="Trading performance: NOT AVAILABLE" />
        </div>
      </section>

      <section className="fxa-grid">
        <article className="fxa-card fxa-stat">
          <strong>{String(model.modelId)}</strong>
          <span>Model · {String(model.status)}</span>
        </article>
        <article className="fxa-card fxa-stat">
          <strong>{String(ollama.exposure)}</strong>
          <span>Ollama · latency {ollama.latencyMs == null ? "—" : `${ollama.latencyMs} ms`}</span>
        </article>
        <article className="fxa-card fxa-stat">
          <strong>{String(knowledge.published)}/{String(knowledge.documents)}</strong>
          <span>Published / documents</span>
        </article>
        <article className="fxa-card fxa-stat">
          <strong>{String(memory.totalAnalyses)}</strong>
          <span>Memory analyses</span>
        </article>
      </section>

      <section className="fxa-card">
        <h3>AI performance (not trading PnL)</h3>
        <ul>
          <li>sampleSize: {String(aiPerf.sampleSize)}</li>
          <li>averageLatencyMs: {aiPerf.averageLatencyMs == null ? "—" : String(Math.round(Number(aiPerf.averageLatencyMs)))}</li>
          <li>fallbackRate: {aiPerf.fallbackRate == null ? "—" : Number(aiPerf.fallbackRate).toFixed(2)}</li>
          <li>statisticalConfidence: {String(aiPerf.statisticalConfidence)}</li>
          <li>{String(aiPerf.note)}</li>
        </ul>
      </section>
    </div>
  );
}
