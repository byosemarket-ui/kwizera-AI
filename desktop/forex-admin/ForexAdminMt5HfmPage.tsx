import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Cable,
  KeyRound,
  LogIn,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  clearForexAdminSessionToken,
  forexProvidersApi,
  getForexAdminSessionToken,
  setForexAdminSessionToken,
  type Mt5HfmDemoStatus,
  type Mt5HfmEnvStatus,
} from "./api";

type EnvTab = "demo" | "live";
type Busy = "auth" | "save" | "clear" | "test" | "login" | "sync" | "refresh" | null;

function emptyDraft() {
  return { login: "", server: "", password: "" };
}

export function ForexAdminMt5HfmPage() {
  const [status, setStatus] = useState<Mt5HfmDemoStatus | null>(null);
  const [tab, setTab] = useState<EnvTab>("demo");
  const [demoDraft, setDemoDraft] = useState(emptyDraft);
  const [liveDraft, setLiveDraft] = useState(emptyDraft);
  const [showPassword, setShowPassword] = useState(false);
  const [adminTokenDraft, setAdminTokenDraft] = useState("");
  const [adminAuthorized, setAdminAuthorized] = useState(false);
  const [adminAuthChecking, setAdminAuthChecking] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const draft = tab === "demo" ? demoDraft : liveDraft;
  const setDraft = tab === "demo" ? setDemoDraft : setLiveDraft;
  const envStatus: Mt5HfmEnvStatus | null = status ? (tab === "demo" ? status.demo : status.live) : null;

  const refresh = useCallback(async () => {
    setBusy("refresh");
    setError(null);
    try {
      const next = await forexProvidersApi.mt5HfmStatus();
      setStatus(next);
      setDemoDraft((prev) => ({
        ...prev,
        server: prev.server || next.demo.server || "",
      }));
      setLiveDraft((prev) => ({
        ...prev,
        server: prev.server || next.live.server || "",
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load HFM MT5 status.");
    } finally {
      setBusy(null);
    }
  }, []);

  const checkAdminAuth = useCallback(async () => {
    if (!getForexAdminSessionToken()) {
      setAdminAuthorized(false);
      return;
    }
    setAdminAuthChecking(true);
    try {
      await forexProvidersApi.mt5HfmAuthCheck();
      setAdminAuthorized(true);
    } catch {
      setAdminAuthorized(false);
    } finally {
      setAdminAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkAdminAuth();
    void refresh();
  }, [checkAdminAuth, refresh]);

  useEffect(() => {
    setShowPassword(false);
    setError(null);
    setNote(null);
  }, [tab]);

  async function unlockAdmin() {
    setBusy("auth");
    setError(null);
    try {
      const token = adminTokenDraft.trim();
      if (!token) throw new Error("Paste KWIZERA_ADMIN_API_TOKEN to authorize.");
      setForexAdminSessionToken(token);
      setAdminTokenDraft("");
      await forexProvidersApi.mt5HfmAuthCheck();
      setAdminAuthorized(true);
      setNote("Admin session authorized for HFM MT5 credential actions.");
      await refresh();
    } catch (err) {
      clearForexAdminSessionToken();
      setAdminAuthorized(false);
      setError(err instanceof Error ? err.message : "Admin authorization failed.");
    } finally {
      setBusy(null);
    }
  }

  function clearAdminSession() {
    clearForexAdminSessionToken();
    setAdminAuthorized(false);
    setNote("Admin session cleared.");
  }

  async function saveCredentials() {
    setBusy("save");
    setError(null);
    setNote(null);
    try {
      const result = await forexProvidersApi.mt5HfmSaveCredentials({
        environment: tab,
        login: draft.login.trim(),
        server: draft.server.trim(),
        password: draft.password,
      });
      setStatus(result.status);
      setDraft((prev) => ({ ...prev, password: "" }));
      setShowPassword(false);
      setNote(result.note ?? `${tab.toUpperCase()} credentials saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setBusy(null);
    }
  }

  async function clearCredentials() {
    const label = tab === "demo" ? "Demo" : "Live";
    if (!window.confirm(`Clear saved HFM MT5 ${label} credentials from the encrypted vault?`)) {
      return;
    }
    setBusy("clear");
    setError(null);
    setNote(null);
    try {
      const result = await forexProvidersApi.mt5HfmClearCredentials({ environment: tab });
      setStatus(result.status);
      setDraft(emptyDraft());
      setNote(result.note ?? `${label} credentials cleared.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Clear failed.");
    } finally {
      setBusy(null);
    }
  }

  async function testConnection() {
    if (tab === "live") {
      setError("Live connection testing is locked. Live credentials may be stored only.");
      setNote(status?.liveGate.note ?? null);
      return;
    }
    setBusy("test");
    setError(null);
    setNote(null);
    try {
      const result = await forexProvidersApi.mt5HfmTestConnection({ environment: "demo" });
      setStatus(result.status);
      setNote(result.note ?? result.probe?.summary ?? "Test finished.");
      if (result.probe && !result.probe.ok) {
        setError(result.probe.summary ?? "Demo network probe failed.");
      }
      if (result.authenticatedLogin === false && result.probe?.ok) {
        setNote(
          (result.note ?? "DNS/TCP reachable.") +
            " Use Demo Login for authenticated MT5 login (agent required).",
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Test connection failed.");
    } finally {
      setBusy(null);
    }
  }

  async function demoLogin() {
    if (tab === "live") {
      setError("Live login is locked.");
      return;
    }
    setBusy("login");
    setError(null);
    setNote(null);
    try {
      const result = await forexProvidersApi.mt5HfmLogin();
      setStatus(result.status);
      setNote(result.note ?? (result.authenticatedLogin ? "Demo login authenticated." : "Demo login attempted."));
      if (!result.authenticatedLogin) {
        setError("Authenticated Demo login not confirmed (agent unavailable or journal unconfirmed).");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login failed.");
    } finally {
      setBusy(null);
    }
  }

  async function syncAccount() {
    if (tab === "live") {
      setError("Live account sync is locked.");
      return;
    }
    setBusy("sync");
    setError(null);
    try {
      const result = await forexProvidersApi.mt5HfmAccountSync();
      setStatus(result.status);
      setNote("Account sync requested from agent.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Account sync failed.");
    } finally {
      setBusy(null);
    }
  }

  const account = tab === "demo" ? status?.demo.account ?? null : null;
  const connectionTone =
    envStatus?.connectionStatus === "demo_network_reachable"
      ? "ok"
      : envStatus?.connectionStatus === "credentials_saved"
        ? "warn"
        : envStatus?.connectionStatus?.includes("unreachable") || envStatus?.connectionStatus?.includes("failed")
          ? "danger"
          : "warn";

  return (
    <div data-forex-admin-mt5-hfm>
      <section className="fxa-card">
        <h2>HFM MT5 Connection Manager</h2>
        <p className="fxa-muted">
          Encrypted Demo + Live credential vault · Live login/trading locked · No order execution
        </p>
      </section>

      {error ? <div className="fxa-error" role="alert">{error}</div> : null}
      {status?.persistenceWarning ? (
        <div className="fxa-error" role="status">{status.persistenceWarning}</div>
      ) : null}

      <section className="fxa-card" data-mt5-admin-access>
        <h3>Admin API Access</h3>
        <p className="fxa-muted">
          Production requires the server Admin API token for Save / Clear / Test.
          Same session token as ForexConnect. Not an HFM trading password.
        </p>
        <ul>
          <li>
            Session:{" "}
            <span className="fxa-badge" data-tone={adminAuthorized ? "ok" : "warn"}>
              {adminAuthChecking ? "Checking…" : adminAuthorized ? "Authorized" : "Not authorized"}
            </span>
          </li>
        </ul>
        {!adminAuthorized ? (
          <div className="fxa-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "end" }}>
            <label>
              Admin API Token
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={adminTokenDraft}
                onChange={(e) => setAdminTokenDraft(e.target.value)}
                placeholder="Paste KWIZERA_ADMIN_API_TOKEN"
                aria-label="Admin API token"
                disabled={busy !== null}
              />
            </label>
            <button type="button" className="fxa-btn" disabled={busy !== null} onClick={() => void unlockAdmin()}>
              {busy === "auth" ? "Checking…" : "Authorize session"}
            </button>
          </div>
        ) : (
          <button type="button" className="fxa-btn" disabled={busy !== null} onClick={clearAdminSession}>
            Clear admin session
          </button>
        )}
      </section>

      <section className="fxa-card" data-mt5-env-tabs>
        <div className="fxa-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="fxa-btn"
            data-tone={tab === "demo" ? "ok" : undefined}
            aria-pressed={tab === "demo"}
            disabled={busy !== null}
            onClick={() => setTab("demo")}
          >
            DEMO{status?.demo.configured ? " · ✓" : ""}
          </button>
          <button
            type="button"
            className="fxa-btn"
            data-tone={tab === "live" ? "warn" : undefined}
            aria-pressed={tab === "live"}
            disabled={busy !== null}
            onClick={() => setTab("live")}
            title="Live credentials may be stored; login remains locked"
          >
            LIVE{status?.live.configured ? " · saved" : ""} · locked
          </button>
        </div>
        <p className="fxa-muted" style={{ marginTop: 8 }}>
          {tab === "demo"
            ? "Demo: vault → AF_UNIX agent → Wine MT5 MCP (read-only). Live login remains locked."
            : (status?.liveGate.note ?? status?.liveNote ?? "Live login and trading are disabled pending explicit owner authorization.")}
        </p>
      </section>

      {tab === "demo" && status?.connectionStates?.length ? (
        <section className="fxa-card" data-mt5-connection-states>
          <h3>Connection states</h3>
          <ul>
            {status.connectionStates.filter((s) => s.active).map((s) => (
              <li key={s.id}>
                <span className="fxa-badge" data-tone={s.tone === "neutral" ? "warn" : s.tone}>
                  {s.label}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="fxa-card" data-mt5-credentials>
        <h3>{tab === "demo" ? "Demo" : "Live"} credentials</h3>
        {tab === "live" ? (
          <p className="fxa-muted" role="status">
            Saving Live credentials does <strong>not</strong> authorize Live login, connection tests, or trading.
          </p>
        ) : null}
        <div className="fxa-row fxa-cred-fields">
          <label>
            {tab === "demo" ? "Demo" : "Live"} account number
            <input
              value={draft.login}
              onChange={(e) => setDraft((prev) => ({ ...prev, login: e.target.value }))}
              autoComplete="off"
              disabled={busy !== null}
              placeholder={envStatus?.loginHint ? `Saved: ${envStatus.loginHint}` : "Account login"}
              aria-label={`HFM ${tab} account number`}
            />
          </label>
          <label>
            {tab === "demo" ? "Demo" : "Live"} server
            <input
              value={draft.server}
              onChange={(e) => setDraft((prev) => ({ ...prev, server: e.target.value }))}
              autoComplete="off"
              list={`mt5-hfm-${tab}-servers`}
              disabled={busy !== null}
              placeholder={
                envStatus?.server
                ?? (tab === "demo" ? "HFMarketsGlobal-Demo" : "HFMarketsGlobal-Live1")
              }
              aria-label={`HFM ${tab} server`}
            />
            <datalist id={`mt5-hfm-${tab}-servers`}>
              {(envStatus?.allowedServers ?? []).map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label>
            Password
            <span className="fxa-row fxa-cred-password">
              <input
                type={showPassword ? "text" : "password"}
                value={draft.password}
                onChange={(e) => setDraft((prev) => ({ ...prev, password: e.target.value }))}
                autoComplete="new-password"
                disabled={busy !== null}
                placeholder={envStatus?.passwordConfigured ? "•••••••• (saved)" : "Password"}
                aria-label={`HFM ${tab} password`}
              />
              <button
                type="button"
                className="fxa-btn fxa-cred-show"
                onClick={() => setShowPassword((v) => !v)}
                disabled={busy !== null}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </span>
          </label>
        </div>

        <div className="fxa-row fxa-cred-actions">
          <button
            type="button"
            className="fxa-btn"
            data-cred-action="replace"
            disabled={busy !== null || !adminAuthorized}
            onClick={() => void saveCredentials()}
          >
            <KeyRound size={14} strokeWidth={2} aria-hidden="true" />
            {busy === "save"
              ? "Saving…"
              : envStatus?.passwordConfigured
                ? "Replace credentials"
                : "Save credentials"}
          </button>
          <button
            type="button"
            className="fxa-btn"
            data-cred-action="clear"
            disabled={busy !== null || !adminAuthorized}
            onClick={() => void clearCredentials()}
          >
            <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
            {busy === "clear" ? "…" : "Clear credentials"}
          </button>
          <button
            type="button"
            className="fxa-btn"
            data-cred-action="test"
            disabled={busy !== null || !adminAuthorized || tab === "live"}
            title={tab === "live" ? "Live connection testing is locked" : undefined}
            onClick={() => void testConnection()}
          >
            <Cable size={14} strokeWidth={2} aria-hidden="true" />
            {busy === "test" ? "Testing…" : tab === "live" ? "Test locked" : "Test connection (TCP)"}
          </button>
          <button
            type="button"
            className="fxa-btn"
            data-cred-action="login"
            disabled={busy !== null || !adminAuthorized || tab === "live"}
            title={tab === "live" ? "Live login locked" : "Requires local MT5 agent"}
            onClick={() => void demoLogin()}
          >
            <LogIn size={14} strokeWidth={2} aria-hidden="true" />
            {busy === "login" ? "Logging in…" : "Demo login"}
          </button>
          <button
            type="button"
            className="fxa-btn"
            data-cred-action="sync"
            disabled={busy !== null || !adminAuthorized || tab === "live"}
            onClick={() => void syncAccount()}
          >
            <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
            {busy === "sync" ? "Syncing…" : "Sync account"}
          </button>
          <button
            type="button"
            className="fxa-btn"
            data-cred-action="refresh"
            disabled={busy !== null}
            onClick={() => void refresh()}
          >
            <Activity size={14} strokeWidth={2} aria-hidden="true" />
            {busy === "refresh" ? "…" : "Refresh status"}
          </button>
        </div>
        <p className="fxa-muted fxa-cred-status">
          Password: {envStatus?.passwordConfigured ? "saved (masked)" : "not saved"}
          {envStatus?.loginHint ? ` · Login: ${envStatus.loginHint}` : ""}
          {envStatus?.server ? ` · Server: ${envStatus.server}` : ""}
        </p>
        {note ? <p className="fxa-muted fxa-cred-note">{note}</p> : null}
      </section>

      <section className="fxa-card" data-mt5-status>
        <h3>{tab === "demo" ? "Demo" : "Live"} connection status</h3>
        <ul>
          <li>
            Environment:{" "}
            <span className="fxa-badge" data-tone={tab === "demo" ? "ok" : "warn"}>
              {tab.toUpperCase()}
            </span>
            {" · "}
            <span className="fxa-badge" data-tone="danger">
              LIVE login locked
            </span>
          </li>
          <li>
            Vault:{" "}
            <span className="fxa-badge" data-tone={status?.vaultUnlocked ? "ok" : "warn"}>
              {status?.storageMode ?? "—"}
            </span>
          </li>
          <li>
            Configured:{" "}
            <span className="fxa-badge" data-tone={envStatus?.configured ? "ok" : "warn"}>
              {envStatus?.configured ? "yes" : "no"}
            </span>
          </li>
          <li>
            Network probe (not MT5 auth):{" "}
            <span className="fxa-badge" data-tone={connectionTone}>
              {envStatus?.connectionStatus ?? "unknown"}
            </span>
          </li>
          {tab === "demo" ? (
            <>
              <li>
                Demo authenticated:{" "}
                <span
                  className="fxa-badge"
                  data-tone={
                    status?.connectionStates?.some((s) => s.id === "DEMO_AUTHENTICATED" && s.active)
                      ? "ok"
                      : "warn"
                  }
                >
                  {status?.connectionStates?.some((s) => s.id === "DEMO_AUTHENTICATED" && s.active)
                    ? "yes"
                    : "not verified"}
                </span>
              </li>
              <li>Last successful auth / probe: {envStatus?.lastAuthAt ?? "—"}</li>
              <li>Last connection error: {envStatus?.lastAuthError ?? "—"}</li>
              <li>Last sync: {envStatus?.lastSyncAt ?? "—"}</li>
              <li>Market-data / probe: {envStatus?.lastProbeSummary ?? "—"}</li>
              <li>MT5 login bridge: {status?.mt5LoginBridge ?? "not_implemented"}</li>
            </>
          ) : (
            <>
              <li>Activation locked: {status?.live.activationLocked ? "yes" : "no"}</li>
              <li>Login enabled: {String(status?.liveGate.loginEnabled ?? false)}</li>
              <li>Connection test enabled: {String(status?.liveGate.connectionTestEnabled ?? false)}</li>
              <li>Order execution enabled: {String(status?.liveGate.orderExecutionEnabled ?? false)}</li>
              <li>Automation enabled: {String(status?.liveGate.automationEnabled ?? false)}</li>
              <li>Credentials updated: {envStatus?.credentialsUpdatedAt ?? "—"}</li>
            </>
          )}
          {tab === "demo" ? <li>Credentials updated: {envStatus?.credentialsUpdatedAt ?? "—"}</li> : null}
        </ul>
      </section>

      <section className="fxa-card" data-mt5-account>
        <h3>{tab === "demo" ? "Demo account information" : "Live account information"}</h3>
        {tab === "live" ? (
          <p className="fxa-muted">
            Live account sync is disabled. Stored Live credentials are never used for login or trading
            until separate explicit owner authorization.
          </p>
        ) : account ? (
          <ul>
            <li>Login: {account.loginHint ?? "—"}</li>
            <li>Server: {account.server ?? "—"}</li>
            <li>Company: {account.company ?? "—"}</li>
            <li>Currency: {account.currency ?? "—"}</li>
            <li>Balance: {account.balance ?? "—"}</li>
            <li>Equity: {account.equity ?? "—"}</li>
            <li>Credit: {account.credit ?? "—"}</li>
            <li>Floating P/L: {account.profit ?? "—"}</li>
            <li>Free margin: {account.freeMargin ?? "—"}</li>
            <li>Used margin: {account.usedMargin ?? "—"}</li>
            <li>Margin level: {account.marginLevel ?? "—"}</li>
            <li>Leverage: {account.leverage ?? "—"}</li>
            <li>Source: {account.source ?? "—"}</li>
            <li>Synced: {account.syncedAt ?? "—"}</li>
            {account.note ? <li>{account.note}</li> : null}
          </ul>
        ) : (
          <p className="fxa-muted">
            No verified Demo account snapshot yet. Use Demo login then Sync account.
            TCP Test Connection alone does not authenticate MT5.
          </p>
        )}
      </section>

      {tab === "demo" ? (
        <section className="fxa-card" data-mt5-market>
          <h3>Demo market data</h3>
          <p className="fxa-muted">
            Source must be HFM_MT5 / mt5_mcp. No silent ForexConnect or Binance fallback.
          </p>
          {status?.market?.quotes?.length ? (
            <ul>
              <li>
                Quotes:{" "}
                <span className="fxa-badge" data-tone={status.market.quotesAvailable ? "ok" : "warn"}>
                  {status.market.quotesAvailable ? "available" : "unavailable"}
                </span>
                {status.market.stale ? (
                  <>
                    {" · "}
                    <span className="fxa-badge" data-tone="warn">stale</span>
                  </>
                ) : null}
              </li>
              <li>Retrieved: {status.market.retrievedAt ?? "—"}</li>
              <li>Provider: {status.market.source ?? "—"}</li>
              {status.market.quotes.slice(0, 12).map((q) => (
                <li key={q.symbol}>
                  {q.symbol}: bid {q.bid ?? "—"} / ask {q.ask ?? "—"} · spread {q.spread ?? "—"}
                  {q.tickTime ? ` · tick ${q.tickTime}` : ""}
                </li>
              ))}
              {status.market.note ? <li>{status.market.note}</li> : null}
            </ul>
          ) : (
            <p className="fxa-muted">
              No verified quotes yet. Authenticate Demo, then refresh status or request market/quotes.
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}
