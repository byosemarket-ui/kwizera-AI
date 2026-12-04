/**
 * Central Market Data Service — Phase 31.
 * Routes by explicit provider identity. Never silently falls back across providers.
 */
import { createBinanceMarketDataService, type BinanceMarketDataService } from "../binance/service.js";
import { toDisplaySymbol } from "../binance/adapter.js";
import type { SafeForexConnectHistoricalResult } from "../forexconnect/historical-types.js";
import type { SafeForexConnectLiveSeries } from "../forexconnect/live-types.js";
import {
  getForexConnectLiveCandleService,
  type ForexConnectLiveCandleService,
} from "../forexconnect/live-service.js";
import type { SafeFxcmHistoricalResult } from "../fxcm/historical-types.js";
import type { SafeFxcmLiveCandleSeries } from "../fxcm/live-candle-types.js";
import type { SafeFxcmQuoteSnapshot } from "../fxcm/stream-types.js";
import {
  buildMarketIdentity,
  marketDataCacheKey,
  marketIdentityKey,
  normalizeCanonicalSymbol,
  parseMarketProviderId,
  type MarketIdentity,
} from "./identity.js";
import {
  normalizeConnectionState,
  normalizeDataQuality,
  parseCanonicalTimeframe,
  type CanonicalTimeframeId,
  type UnifiedCandle,
  type UnifiedCandleSeries,
  type UnifiedMarketSnapshot,
  type UnifiedProviderHealth,
  type UnifiedQuote,
} from "./contracts.js";
import { createMarketInstrumentRegistry, type MarketInstrumentRegistry } from "./instrument-registry.js";
import {
  createMarketDataProviderRegistry,
  type MarketDataProviderRegistry,
} from "./registry.js";
import { requireExplicitProvider } from "./routing.js";
import type {
  MarketAssetType,
  MarketInstrument,
  MarketProviderHealth,
  MarketProviderId,
} from "./types.js";
import {
  evaluateInstrumentReadiness,
  summarizeInstrumentReadinessCatalog,
  type InstrumentReadinessCatalogSummary,
  type InstrumentReadinessSnapshot,
} from "../instrument-readiness/index.js";
import { resolveForexConnectLiveTimeframe } from "../forexconnect/timeframes.js";
import type { HfmMt5CandleResult } from "../mt5-hfm/provider.js";

export class MarketDataRoutingError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "MarketDataRoutingError";
    this.code = code;
  }
}

export interface HistoricalCandlesRequest {
  provider: MarketProviderId | string;
  symbol: string;
  timeframe: string;
  marketType?: MarketAssetType | string | null;
  startTimeMs?: number | null;
  endTimeMs?: number | null;
  limit?: number | null;
  refresh?: boolean;
}

export interface LiveCandlesRequest {
  provider: MarketProviderId | string;
  symbol: string;
  timeframe: string;
  marketType?: MarketAssetType | string | null;
}

export interface QuoteRequest {
  provider: MarketProviderId | string;
  symbol: string;
  marketType?: MarketAssetType | string | null;
}

export class MarketDataService {
  private readonly registry: MarketDataProviderRegistry;
  private readonly instruments: MarketInstrumentRegistry;
  private readonly binance: BinanceMarketDataService;
  private readonly forexConnectLive: ForexConnectLiveCandleService;
  private readonly historicalCache = new Map<string, { at: number; series: UnifiedCandleSeries }>();
  private readonly HIST_CACHE_MS = 5_000;
  /**
   * True only after a successful full listInstruments() for that provider.
   * A single getInstrument()/snapshot upsert must not count as catalog hydration —
   * otherwise Market Explorer can show only the last selected symbol after live subscribe.
   */
  private readonly catalogHydrated = new Set<MarketProviderId>();

  constructor(options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    registry?: MarketDataProviderRegistry;
    binance?: BinanceMarketDataService;
    instruments?: MarketInstrumentRegistry;
    forexConnectLive?: ForexConnectLiveCandleService;
  }) {
    this.registry = options?.registry ?? createMarketDataProviderRegistry({
      env: options?.env,
      fetchImpl: options?.fetchImpl,
    });
    this.binance = options?.binance ?? createBinanceMarketDataService({ env: options?.env, fetchImpl: options?.fetchImpl });
    this.instruments = options?.instruments ?? createMarketInstrumentRegistry();
    this.forexConnectLive = options?.forexConnectLive
      ?? getForexConnectLiveCandleService();
  }

  getRegistry(): MarketDataProviderRegistry {
    return this.registry;
  }

  getInstrumentRegistry(): MarketInstrumentRegistry {
    return this.instruments;
  }

  listProviders(): MarketProviderId[] {
    return this.registry.listProviderIds();
  }

  /**
   * Phase 56.2.8 — per-instrument readiness (market-agnostic).
   * Live sessions are evaluated independently; catalog rows without a live session
   * report discovered/historical capability without inventing LIVE quotes.
   */
  async getInstrumentReadiness(options: {
    provider: MarketProviderId | string;
    symbols?: string[] | null;
    search?: string | null;
    refreshCatalog?: boolean;
    subscribeLive?: boolean;
    timeframe?: string | null;
    limit?: number;
  }): Promise<InstrumentReadinessCatalogSummary> {
    const provider = this.resolveProvider(options.provider);
    const limit = options.limit ?? 100;
    const requestedSymbols = (options.symbols ?? [])
      .map((s) => String(s ?? "").trim())
      .filter(Boolean);
    // Hydrate a full provider catalog before symbol lookup — never truncate first then miss XAU/USD.
    await this.listInstruments({
      provider,
      search: options.search,
      refresh: options.refreshCatalog,
      limit: requestedSymbols.length > 0 ? 5_000 : Math.max(limit, 500),
    });
    const providerAdapter = this.registry.getProvider(provider);
    const providerInfo = providerAdapter?.getCapabilities();
    let targets: MarketInstrument[] = [];
    if (requestedSymbols.length > 0) {
      for (const raw of requestedSymbols) {
        let hit = this.instruments.findByProviderSymbol(provider, raw)
          ?? this.instruments.findByCanonical(provider, raw);
        if (!hit && providerAdapter) {
          try {
            hit = await providerAdapter.getInstrument(raw);
            if (hit) this.instruments.upsert(hit);
          } catch {
            hit = null;
          }
        }
        if (hit) {
          targets.push(hit);
        } else {
          const compact = normalizeCanonicalSymbol(raw);
          targets.push({
            provider,
            providerSymbol: raw,
            canonicalSymbol: compact || raw,
            displaySymbol: raw,
            marketType: "UNKNOWN",
            baseAsset: null,
            quoteAsset: null,
            status: "unknown",
            capabilities: {
              instruments: false,
              liveQuotes: false,
              streamingQuotes: false,
              historicalPrices: false,
              candles: false,
              liveCandles: false,
              trading: false,
            },
            metadata: {},
          });
        }
      }
    } else if (options.search) {
      targets = this.instruments.search(options.search, { provider, limit });
    } else {
      targets = this.instruments.listByProvider(provider).slice(0, limit);
    }
    targets = targets.slice(0, limit);

    const tf = resolveForexConnectLiveTimeframe(options.timeframe ?? "1m");
    const liveByCanonical = new Map<string, {
      bid: number | null;
      ask: number | null;
      streamState: string;
      priceChangeAgeMs: number | null;
      receiptAgeMs: number | null;
      updateCount: number;
      historicalOnly: boolean;
      eventSource: string | null;
      lastPriceChangeAtMs: number | null;
      lastReceiptAtMs: number | null;
    }>();

    if (provider === "FOREXCONNECT") {
      if (options.subscribeLive && targets.length > 0) {
        // Phase 56.3.1 — match AT verify settle: wait briefly for genuine Offers
        // bid/ask changes without inventing LIVE when the provider is quiet.
        const SETTLE_POLLS = 3;
        const SETTLE_MS = 400;
        for (const row of targets.slice(0, Math.min(8, targets.length))) {
          try {
            let series = await this.forexConnectLive.ensure(row.providerSymbol, tf);
            for (let i = 0; i < SETTLE_POLLS && series.streamState !== "LIVE"; i += 1) {
              await new Promise((r) => setTimeout(r, SETTLE_MS));
              series = await this.forexConnectLive.ensure(row.providerSymbol, tf);
            }
          } catch {
            /* leave as undiscovered live — readiness reports honestly */
          }
        }
      }
      for (const session of this.forexConnectLive.listActiveQuoteSessions()) {
        liveByCanonical.set(session.canonicalSymbol, {
          bid: session.bid,
          ask: session.ask,
          streamState: session.streamState,
          priceChangeAgeMs: session.priceChangeAgeMs,
          receiptAgeMs: session.receiptAgeMs,
          updateCount: session.updateCount,
          historicalOnly: session.updateCount <= 0,
          eventSource: session.eventSource,
          lastPriceChangeAtMs: session.lastPriceChangeAtMs,
          lastReceiptAtMs: session.lastReceiptAtMs,
        });
      }
    }

    const snapshots: InstrumentReadinessSnapshot[] = targets.map((row) => {
      const live = liveByCanonical.get(normalizeCanonicalSymbol(row.canonicalSymbol))
        ?? liveByCanonical.get(normalizeCanonicalSymbol(row.providerSymbol))
        ?? null;
      return evaluateInstrumentReadiness({
        provider,
        instrument: row.status === "unknown" && !row.capabilities.instruments ? null : row,
        providerSymbol: row.providerSymbol,
        canonicalSymbol: row.canonicalSymbol,
        displaySymbol: row.displaySymbol,
        live,
        subscriptionRequested: Boolean(options.subscribeLive),
        historicalCapability: Boolean(
          providerInfo?.historicalPrices || providerInfo?.candles || row.capabilities.historicalPrices,
        ),
      });
    });

    return summarizeInstrumentReadinessCatalog({
      provider,
      snapshots,
      notes: [
        options.subscribeLive
          ? "subscribeLive requested — limited to first 8 symbols; settle polls wait for genuine Offers changes without inventing LIVE."
          : "Catalog readiness without forced subscribe; active live sessions included when present.",
        "Phase 56.3.1 feedDiagnostics expose sessionActive, eventSource, ages, and precise blocker ids.",
      ],
    });
  }

  resolveProvider(provider: MarketProviderId | string): MarketProviderId {
    const required = requireExplicitProvider(provider);
    if (!required.ok) {
      throw new MarketDataRoutingError(required.code, required.message);
    }
    const resolved = this.registry.getProvider(required.provider);
    if (!resolved) {
      throw new MarketDataRoutingError("UNKNOWN_PROVIDER", `Provider ${required.provider} is not registered.`);
    }
    return required.provider;
  }

  async listInstruments(options?: {
    provider?: MarketProviderId | string | null;
    marketType?: MarketAssetType | string | null;
    search?: string | null;
    refresh?: boolean;
    limit?: number;
  }): Promise<MarketInstrument[]> {
    const providerFilter = options?.provider ? this.resolveProvider(options.provider) : null;
    const marketType = options?.marketType
      ? String(options.marketType).trim().toUpperCase() as MarketAssetType
      : null;
    const limit = options?.limit ?? 5_000;

    // Explicit single-provider request: never return a silent empty list when that
    // provider is DISABLED / NOT_CONFIGURED / auth-failed. Never fall back to Binance.
    if (providerFilter) {
      const provider = this.registry.getProvider(providerFilter);
      if (!provider) {
        throw new MarketDataRoutingError("UNKNOWN_PROVIDER", `Provider ${providerFilter} is not registered.`);
      }
      const cached = this.instruments.listByProvider(providerFilter);
      const needsFullCatalog = options?.refresh
        || !this.catalogHydrated.has(providerFilter)
        || cached.length === 0;
      if (needsFullCatalog) {
        // Propagate provider errors (FXCM_DISABLED, FXCM_NOT_CONFIGURED, …).
        // Keep prior rows on failure so a transient discovery error does not erase a valid catalog.
        try {
          const list = await provider.listInstruments({ refresh: options?.refresh });
          this.instruments.removeByProvider(providerFilter);
          this.instruments.upsertMany(list);
          this.catalogHydrated.add(providerFilter);
        } catch (error) {
          // Preserve last good full catalog on transient discovery failure (incl. refresh).
          if (cached.length > 0 && this.catalogHydrated.has(providerFilter)) {
            /* keep prior rows */
          } else {
            throw error;
          }
        }
      }
      if (options?.search) {
        return this.instruments.search(options.search, {
          provider: providerFilter,
          marketType,
          limit: options.limit ?? 200,
        });
      }
      let list = this.instruments.listByProvider(providerFilter);
      if (marketType) list = list.filter((item) => item.marketType === marketType);
      return list.slice(0, limit);
    }

    // All-providers catalog: a single provider failure must not wipe the other.
    const anyUnhydrated = this.registry.listProviderIds().some((id) => !this.catalogHydrated.has(id));
    if (options?.refresh || this.instruments.size() === 0 || anyUnhydrated) {
      if (options?.refresh) {
        this.instruments.clear();
        this.catalogHydrated.clear();
      }
      for (const providerId of this.registry.listProviderIds()) {
        if (!options?.refresh && this.catalogHydrated.has(providerId)) continue;
        const provider = this.registry.getProvider(providerId);
        if (!provider) continue;
        try {
          const list = await provider.listInstruments({ refresh: options?.refresh });
          this.instruments.removeByProvider(providerId);
          this.instruments.upsertMany(list);
          this.catalogHydrated.add(providerId);
        } catch {
          // Keep other providers; explicit ?provider=FXCM path above surfaces FXCM errors.
        }
      }
    }

    if (options?.search) {
      return this.instruments.search(options.search, {
        provider: null,
        marketType,
        limit: options.limit ?? 200,
      });
    }

    let list = this.instruments.listAll();
    if (marketType) {
      list = list.filter((item) => item.marketType === marketType);
    }
    return list.slice(0, limit);
  }

  async getInstrument(input: {
    provider: MarketProviderId | string;
    symbol: string;
    marketType?: MarketAssetType | string | null;
  }): Promise<MarketInstrument | null> {
    const providerId = this.resolveProvider(input.provider);
    const provider = this.registry.getProvider(providerId);
    if (!provider) return null;

    const direct = await provider.getInstrument(input.symbol);
    if (direct) {
      this.instruments.upsert(direct);
      if (input.marketType && direct.marketType !== String(input.marketType).toUpperCase()) {
        return null;
      }
      return direct;
    }

    const marketType = (input.marketType
      ? String(input.marketType).toUpperCase()
      : providerId === "BINANCE" ? "CRYPTO" : "FOREX") as MarketAssetType;

    return this.instruments.findByProviderSymbol(providerId, input.symbol)
      ?? this.instruments.getInstrument({
        provider: providerId,
        marketType,
        canonicalSymbol: normalizeCanonicalSymbol(input.symbol),
      });
  }

  async getHistoricalCandles(request: HistoricalCandlesRequest): Promise<UnifiedCandleSeries> {
    const providerId = this.resolveProvider(request.provider);
    const timeframe = parseCanonicalTimeframe(request.timeframe);
    if (!timeframe) {
      throw new MarketDataRoutingError("UNSUPPORTED_TIMEFRAME", `Unsupported timeframe: ${request.timeframe}`);
    }

    const marketType = (request.marketType
      ? String(request.marketType).toUpperCase()
      : providerId === "BINANCE" ? "CRYPTO" : "FOREX") as MarketAssetType;

    const environment = providerId === "FXCM"
      ? this.registry.getFxcm().getConfig().environment
      : providerId === "FOREXCONNECT"
        ? this.registry.getForexConnect().getBridge().getConfig().environment
        : providerId === "HFM_MT5"
          ? "demo"
          : "public";
    const cacheKey = marketDataCacheKey({
      provider: providerId,
      marketType,
      symbol: request.symbol,
      timeframe,
      kind: "historical",
      environment,
    });
    const cached = this.historicalCache.get(cacheKey);
    if (cached && Date.now() - cached.at < this.HIST_CACHE_MS && !request.refresh) {
      return cached.series;
    }

    if (providerId === "BINANCE") {
      const series = await this.fetchBinanceHistorical(request.symbol, timeframe, request.limit ?? 300);
      this.historicalCache.set(cacheKey, { at: Date.now(), series });
      return series;
    }

    if (providerId === "FOREXCONNECT") {
      // ForexConnect SDK path — never fall back to Binance or FXCM Socket REST.
      const fc = this.registry.getForexConnect();
      // Vault DEMO may still be configured after deploy/sidecar restart wiped the SDK session.
      try {
        const { getForexConnectSessionService, maybeRestoreDemoSession } = await import(
          "../forexconnect/session.js"
        );
        const session = await getForexConnectSessionService();
        await maybeRestoreDemoSession(session);
      } catch {
        /* best-effort restore; bridge will surface CONNECTED/not-connected truthfully */
      }
      const result = await fc.getBridge().getHistoricalCandles({
        symbol: request.symbol,
        timeframe,
        limit: request.limit,
      });
      const series = unifyForexConnectHistorical(result);
      this.historicalCache.set(cacheKey, { at: Date.now(), series });
      return series;
    }

    if (providerId === "HFM_MT5") {
      // HFM-only path — never fall through to FXCM/Binance/ForexConnect.
      const hfm = this.registry.getHfmMt5();
      const mt5Tf = canonicalTimeframeToHfmMt5(timeframe);
      const result = await hfm.getCandles(request.symbol, mt5Tf, request.limit ?? 100);
      const series = unifyHfmMt5Historical(result, timeframe, marketType);
      this.historicalCache.set(cacheKey, { at: Date.now(), series });
      return series;
    }

    if (providerId !== "FXCM") {
      throw new MarketDataRoutingError(
        "CAPABILITY_UNSUPPORTED",
        `Historical candles are not routed for provider ${providerId}.`,
      );
    }

    // FXCM Socket REST only — never fall back to Binance or ForexConnect.
    const fxcm = this.registry.getFxcm();
    const result = await fxcm.getHistoricalCandles({
      symbol: request.symbol,
      timeframe,
      startTimeMs: request.startTimeMs,
      endTimeMs: request.endTimeMs,
      limit: request.limit,
      refresh: request.refresh,
    });
    const series = unifyFxcmHistorical(result);
    this.historicalCache.set(cacheKey, { at: Date.now(), series });
    return series;
  }

  async subscribeLiveCandles(request: LiveCandlesRequest): Promise<UnifiedCandleSeries> {
    const providerId = this.resolveProvider(request.provider);
    const timeframe = parseCanonicalTimeframe(request.timeframe);
    if (!timeframe) {
      throw new MarketDataRoutingError("UNSUPPORTED_TIMEFRAME", `Unsupported timeframe: ${request.timeframe}`);
    }

    if (providerId === "BINANCE") {
      // Browser owns Binance WS live klines; server returns historical REST as HISTORICAL baseline.
      const historical = await this.fetchBinanceHistorical(request.symbol, timeframe, 300);
      return {
        ...historical,
        sourceMode: "HISTORICAL",
        note: "Binance live candles are delivered via the existing browser WebSocket path; REST historical snapshot returned here.",
      };
    }

    if (providerId === "FOREXCONNECT") {
      try {
        const { getForexConnectSessionService, maybeRestoreDemoSession } = await import(
          "../forexconnect/session.js"
        );
        const session = await getForexConnectSessionService();
        await maybeRestoreDemoSession(session);
      } catch {
        /* best-effort restore */
      }
      // ensure() reuses active sessions without refCount leak from 1s HTTP polls.
      const live = await this.forexConnectLive.ensure(request.symbol, timeframe);
      return unifyForexConnectLiveSeries(live);
    }

    if (providerId === "HFM_MT5") {
      throw new MarketDataRoutingError(
        "CAPABILITY_UNSUPPORTED",
        "HFM_MT5 liveCandles are not supported via MarketDataService; use HFM SSE quotes + closed CopyRates bars.",
      );
    }

    if (providerId !== "FXCM") {
      throw new MarketDataRoutingError(
        "CAPABILITY_UNSUPPORTED",
        `Live candles are not routed for provider ${providerId}.`,
      );
    }

    const fxcm = this.registry.getFxcm();
    // Prefer existing live series for poll clients — avoid FXCM refCount accumulation.
    const existingFxcm = this.getLiveCandleSeries({
      provider: providerId,
      symbol: request.symbol,
      timeframe,
      marketType: request.marketType,
    });
    if (existingFxcm) return existingFxcm;
    const live = await fxcm.subscribeLiveCandles(request.symbol, timeframe);
    return unifyFxcmLiveSeries(live);
  }

  async unsubscribeLiveCandles(request: LiveCandlesRequest): Promise<void> {
    const providerId = this.resolveProvider(request.provider);
    const timeframe = parseCanonicalTimeframe(request.timeframe);
    if (!timeframe) return;
    if (providerId === "FOREXCONNECT") {
      await this.forexConnectLive.unsubscribe(request.symbol, timeframe);
      return;
    }
    if (providerId !== "FXCM") return;
    await this.registry.getFxcm().unsubscribeLiveCandles(request.symbol, timeframe);
  }

  getLiveCandleSeries(request: LiveCandlesRequest): UnifiedCandleSeries | null {
    const providerId = parseMarketProviderId(request.provider);
    const timeframe = parseCanonicalTimeframe(request.timeframe);
    if (!timeframe) return null;
    if (providerId === "FOREXCONNECT") {
      const live = this.forexConnectLive.getSeries(request.symbol, timeframe);
      return live ? unifyForexConnectLiveSeries(live) : null;
    }
    if (providerId !== "FXCM") return null;
    const live = this.registry.getFxcm().getLiveCandleSeries(request.symbol, timeframe);
    return live ? unifyFxcmLiveSeries(live) : null;
  }

  async getCurrentQuote(request: QuoteRequest): Promise<UnifiedQuote | null> {
    const providerId = this.resolveProvider(request.provider);
    if (providerId === "BINANCE") {
      return null; // Browser miniTicker path remains authoritative for Binance live quotes.
    }
    if (providerId === "FOREXCONNECT") {
      const state = this.forexConnectLive.getLatestQuoteState(request.symbol);
      if (!state || state.quote.bid == null) return null;
      const quote = state.quote;
      const ageMs = state.lastQuoteAtMs != null ? Date.now() - state.lastQuoteAtMs : null;
      const streamState = state.streamState;
      const isLive = streamState === "LIVE" && state.updateCount > 0
        && (ageMs == null || ageMs <= 15_000);
      const isStale = streamState === "STALE"
        || (state.updateCount > 0 && ageMs != null && ageMs > 15_000);
      const connectionState = isLive ? "LIVE"
        : isStale ? "STALE"
          : streamState === "NO_RECENT_MARKET_UPDATES" ? "NO_RECENT_MARKET_UPDATES"
            : streamState === "MARKET_INACTIVE" ? "MARKET_INACTIVE"
              : streamState === "SUBSCRIBED_WAITING" ? "SUBSCRIBED_WAITING"
                : streamState === "ERROR" || streamState === "SERVICE_UNAVAILABLE" ? "ERROR"
                  : "CONNECTED";
      const dataQuality = isLive ? "LIVE" : isStale ? "STALE" : "VALID";
      // UnifiedQuote.sourceMode is LIVE | SNAPSHOT — never claim LIVE from a seed-only quote.
      const sourceMode = isLive ? "LIVE" as const : "SNAPSHOT" as const;
      return {
        provider: "FOREXCONNECT",
        marketType: "FOREX",
        providerSymbol: quote.providerSymbol,
        canonicalSymbol: quote.canonicalSymbol,
        displaySymbol: quote.displaySymbol,
        // SDK Offers rows do not expose a distinct broker event time; equals sidecar receipt.
        providerTimestamp: quote.sourceTimestampMs
          ? new Date(quote.sourceTimestampMs).toISOString()
          : null,
        normalizedTimestamp: new Date(quote.receivedAtMs).toISOString(),
        bid: quote.bid,
        ask: quote.ask,
        mid: quote.mid,
        last: quote.bid,
        source: "forexconnect-offers",
        dataQuality,
        sourceMode,
        connectionState,
        receivedAt: new Date(quote.receivedAtMs).toISOString(),
      };
    }
    if (providerId === "HFM_MT5") {
      // HFM quotes stay on the dedicated mt5-hfm SSE/REST path — never FXCM Offers.
      return null;
    }
    if (providerId !== "FXCM") {
      throw new MarketDataRoutingError(
        "CAPABILITY_UNSUPPORTED",
        `Current quote routing is not available for provider ${providerId}.`,
      );
    }
    const quotes = this.registry.getFxcm().listQuotes();
    const compact = normalizeCanonicalSymbol(request.symbol);
    const slash = request.symbol.includes("/") ? request.symbol.trim().toUpperCase() : null;
    const match = quotes.find((q) =>
      normalizeCanonicalSymbol(q.canonicalSymbol) === compact
      || normalizeCanonicalSymbol(q.providerSymbol) === compact
      || (slash != null && q.providerSymbol.toUpperCase() === slash),
    );
    return match ? unifyFxcmQuote(match) : null;
  }

  async subscribeQuotes(request: QuoteRequest): Promise<UnifiedQuote | null> {
    const providerId = this.resolveProvider(request.provider);
    if (providerId !== "FXCM") {
      throw new MarketDataRoutingError(
        "CAPABILITY_UNSUPPORTED",
        "Quote subscribe via MarketDataService is FXCM-only; Binance uses the existing live ticker stream.",
      );
    }
    await this.registry.getFxcm().subscribeQuote(request.symbol);
    return this.getCurrentQuote(request);
  }

  async unsubscribeQuotes(request: QuoteRequest): Promise<void> {
    const providerId = this.resolveProvider(request.provider);
    if (providerId !== "FXCM") return;
    await this.registry.getFxcm().unsubscribeQuote(request.symbol);
  }

  async getProviderHealth(provider?: MarketProviderId | string | null): Promise<UnifiedProviderHealth[]> {
    const ids = provider
      ? [this.resolveProvider(provider)]
      : this.registry.listProviderIds();
    const out: UnifiedProviderHealth[] = [];
    for (const id of ids) {
      const p = this.registry.getProvider(id);
      if (!p) continue;
      const health = await p.healthCheck();
      out.push(toUnifiedHealth(health, p.getCapabilities()));
    }
    return out;
  }

  async getSnapshot(input: {
    provider: MarketProviderId | string;
    symbol: string;
    timeframe: string;
    marketType?: MarketAssetType | string | null;
  }): Promise<UnifiedMarketSnapshot> {
    const providerId = this.resolveProvider(input.provider);
    const timeframe = parseCanonicalTimeframe(input.timeframe);
    if (!timeframe) {
      throw new MarketDataRoutingError("UNSUPPORTED_TIMEFRAME", `Unsupported timeframe: ${input.timeframe}`);
    }
    const marketType = (input.marketType
      ? String(input.marketType).toUpperCase()
      : providerId === "BINANCE" ? "CRYPTO" : "FOREX") as MarketAssetType;

    const instrument = await this.getInstrument({
      provider: providerId,
      symbol: input.symbol,
      marketType,
    });

    const environment = providerId === "FXCM"
      ? this.registry.getFxcm().getConfig().environment
      : providerId === "FOREXCONNECT"
        ? this.registry.getForexConnect().getBridge().getConfig().environment
        : "public";
    const identity = buildMarketIdentity({
      provider: providerId,
      marketType: instrument?.marketType ?? marketType,
      providerSymbol: instrument?.providerSymbol ?? input.symbol,
      canonicalSymbol: instrument?.canonicalSymbol ?? normalizeCanonicalSymbol(input.symbol),
      displaySymbol: instrument?.displaySymbol
        ?? (providerId === "BINANCE" ? toDisplaySymbol(normalizeCanonicalSymbol(input.symbol)) : input.symbol),
      environment,
    });

    let series: UnifiedCandleSeries | null = null;
    if (providerId === "FXCM" || providerId === "FOREXCONNECT") {
      // Prefer in-memory live series when Charts/TA already subscribed — never claim LIVE from
      // historical-only get_history while Offers are streaming for the same instrument.
      series = this.getLiveCandleSeries({ provider: providerId, symbol: input.symbol, timeframe })
        ?? await this.getHistoricalCandles({
          provider: providerId,
          symbol: input.symbol,
          timeframe,
          marketType,
        });
    } else {
      series = await this.getHistoricalCandles({
        provider: providerId,
        symbol: input.symbol,
        timeframe,
        marketType,
      });
    }

    const quote = await this.getCurrentQuote({ provider: providerId, symbol: input.symbol, marketType });
    const forming = series?.forming ?? (series?.candles.length
      ? series.candles[series.candles.length - 1]!
      : null);

    // Prefer live series state when present; otherwise keep historical series distinct from quote.
    const connectionState = series?.sourceMode === "HISTORICAL_LIVE" || series?.sourceMode === "LIVE"
      ? (series.connectionState ?? "NO_DATA")
      : (quote?.connectionState ?? series?.connectionState ?? "NO_DATA");
    const dataQuality = series?.sourceMode === "HISTORICAL_LIVE" || series?.sourceMode === "LIVE"
      ? (series.dataQuality ?? "NO_DATA")
      : (quote?.dataQuality === "LIVE" || quote?.dataQuality === "STALE"
        ? quote.dataQuality
        : series?.dataQuality ?? quote?.dataQuality ?? "NO_DATA");

    return {
      identity,
      quote,
      candle: forming,
      series,
      connectionState,
      dataQuality,
      updatedAt: new Date().toISOString(),
    };
  }

  /** Assert two identities do not collide (cross-provider isolation). */
  assertIsolated(a: MarketIdentity, b: MarketIdentity): boolean {
    return marketIdentityKey(a) !== marketIdentityKey(b);
  }

  private async fetchBinanceHistorical(
    symbol: string,
    timeframe: CanonicalTimeframeId,
    limit: number,
  ): Promise<UnifiedCandleSeries> {
    const series = await this.binance.listKlines({ symbol, timeframe, limit });
    const identity = buildMarketIdentity({
      provider: "BINANCE",
      marketType: "CRYPTO",
      providerSymbol: series.symbol,
      canonicalSymbol: series.symbol,
      displaySymbol: toDisplaySymbol(series.symbol),
      environment: "public",
    });
    const candles: UnifiedCandle[] = series.candles.map((c) => ({
      provider: "BINANCE",
      marketType: "CRYPTO",
      providerSymbol: series.symbol,
      canonicalSymbol: series.symbol,
      displaySymbol: identity.displaySymbol,
      timeframe,
      time: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      isClosed: c.closed,
      source: "BINANCE",
      sourceMode: "HISTORICAL",
      dataQuality: "VALID",
    }));
    return {
      identity,
      timeframe,
      source: "BINANCE",
      sourceMode: "HISTORICAL",
      connectionState: candles.length ? "CONNECTED" : "NO_DATA",
      dataQuality: candles.length ? "VALID" : "NO_DATA",
      candles,
      forming: candles.length && !candles[candles.length - 1]!.isClosed
        ? candles[candles.length - 1]!
        : null,
      count: candles.length,
      lastQuoteAt: null,
      updatedAt: new Date().toISOString(),
      note: "Binance Spot REST historical candles.",
      errorCode: null,
      errorMessage: null,
    };
  }
}

function unifyForexConnectLiveSeries(result: SafeForexConnectLiveSeries): UnifiedCandleSeries {
  const identity = buildMarketIdentity({
    provider: "FOREXCONNECT",
    marketType: result.marketType,
    providerSymbol: result.providerSymbol,
    canonicalSymbol: result.canonicalSymbol,
    displaySymbol: result.displaySymbol,
    environment: result.environment,
  });
  const sourceMode = result.mode === "HISTORICAL" ? "HISTORICAL"
    : result.mode === "LIVE" ? "LIVE"
      : "HISTORICAL_LIVE";
  const candles: UnifiedCandle[] = result.candles.map((c) => ({
    provider: "FOREXCONNECT",
    marketType: result.marketType,
    providerSymbol: result.providerSymbol,
    canonicalSymbol: result.canonicalSymbol,
    displaySymbol: result.displaySymbol,
    timeframe: result.timeframe,
    time: c.time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    isClosed: c.closed,
    source: "FOREXCONNECT",
    sourceMode,
    dataQuality: result.streamState === "LIVE" ? "LIVE"
      : result.streamState === "STALE" ? "STALE"
        : result.count > 0 ? "VALID" : "NO_DATA",
  }));
  const forming = result.forming
    ? {
        provider: "FOREXCONNECT" as const,
        marketType: result.marketType,
        providerSymbol: result.providerSymbol,
        canonicalSymbol: result.canonicalSymbol,
        displaySymbol: result.displaySymbol,
        timeframe: result.timeframe,
        time: result.forming.time,
        open: result.forming.open,
        high: result.forming.high,
        low: result.forming.low,
        close: result.forming.close,
        volume: result.forming.volume,
        isClosed: result.forming.closed,
        source: "FOREXCONNECT" as const,
        sourceMode,
        dataQuality: result.streamState === "LIVE" ? "LIVE" as const : "VALID" as const,
      }
    : null;
  const connectionState = result.streamState === "LIVE" ? "LIVE"
    : result.streamState === "STALE" ? "STALE"
      : result.streamState === "NO_RECENT_MARKET_UPDATES" ? "NO_RECENT_MARKET_UPDATES"
        : result.streamState === "MARKET_INACTIVE" ? "MARKET_INACTIVE"
          : result.streamState === "SUBSCRIBED_WAITING" ? "SUBSCRIBED_WAITING"
            : result.streamState === "SUBSCRIBING" ? "CONNECTING"
              : result.streamState === "ERROR" || result.streamState === "SERVICE_UNAVAILABLE"
                ? "ERROR"
                : result.streamState === "DISABLED" || result.streamState === "NOT_CONFIGURED"
                  ? "DISABLED"
                  : candles.length ? "CONNECTED" : "NO_DATA";
  const diag = result.streamDiagnostics;
  return {
    identity,
    timeframe: result.timeframe,
    source: "FOREXCONNECT",
    sourceMode,
    connectionState,
    dataQuality: result.streamState === "LIVE" ? "LIVE"
      : result.streamState === "STALE" ? "STALE"
        : result.streamState === "NO_RECENT_MARKET_UPDATES" ? "VALID"
          : candles.length ? "VALID" : "NO_DATA",
    candles,
    forming,
    count: candles.length,
    lastQuoteAt: result.lastQuoteAt,
    updatedAt: new Date().toISOString(),
    note: result.note,
    errorCode: result.errorCode,
    errorMessage: result.errorMessage,
    streamDiagnostics: {
      streamState: result.streamState,
      // Instrument-specific — peers ticking must not inflate this instrument's updateCount.
      updateCount: Number(result.updateCount ?? 0),
      sidecarUpdateCount: Number(result.sidecarUpdateCount ?? 0),
      pollCycles: Number(diag?.pollCycles ?? 0),
      pollChanges: Number(diag?.pollChanges ?? 0),
      callbackAccepted: Number(diag?.callbackAccepted ?? 0),
      callbackInvocations: Number(diag?.callbackInvocations ?? 0),
      lastQuoteAgeMs: result.lastQuoteAgeMs,
    },
  };
}

function unifyForexConnectHistorical(result: SafeForexConnectHistoricalResult): UnifiedCandleSeries {
  const identity = buildMarketIdentity({
    provider: "FOREXCONNECT",
    marketType: result.marketType,
    providerSymbol: result.providerSymbol,
    canonicalSymbol: result.canonicalSymbol,
    displaySymbol: result.displaySymbol,
    environment: result.environment,
  });
  const candles: UnifiedCandle[] = result.candles.map((c) => ({
    provider: "FOREXCONNECT",
    marketType: result.marketType,
    providerSymbol: result.providerSymbol,
    canonicalSymbol: result.canonicalSymbol,
    displaySymbol: result.displaySymbol,
    timeframe: result.timeframe,
    time: c.time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    isClosed: c.closed,
    source: "FOREXCONNECT",
    sourceMode: "HISTORICAL",
    dataQuality: result.count > 0 ? "VALID" : "NO_DATA",
  }));
  return {
    identity,
    timeframe: result.timeframe,
    source: "FOREXCONNECT",
    sourceMode: "HISTORICAL",
    connectionState: candles.length ? "CONNECTED" : "NO_DATA",
    dataQuality: candles.length ? "VALID" : "NO_DATA",
    candles,
    forming: null,
    count: candles.length,
    lastQuoteAt: null,
    updatedAt: result.fetchedAt,
    note: result.note
      ?? "ForexConnect historical candles (bid OHLC via get_history).",
    errorCode: result.errorCode,
    errorMessage: result.errorMessage,
  };
}

function unifyFxcmHistorical(result: SafeFxcmHistoricalResult): UnifiedCandleSeries {
  const identity = buildMarketIdentity({
    provider: "FXCM",
    marketType: result.marketType,
    providerSymbol: result.providerSymbol,
    canonicalSymbol: result.canonicalSymbol,
    displaySymbol: result.displaySymbol,
    environment: result.environment,
  });
  const candles: UnifiedCandle[] = result.candles.map((c) => ({
    provider: "FXCM",
    marketType: result.marketType,
    providerSymbol: result.providerSymbol,
    canonicalSymbol: result.canonicalSymbol,
    displaySymbol: result.displaySymbol,
    timeframe: result.timeframe,
    time: c.time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    isClosed: c.closed,
    source: "FXCM",
    sourceMode: "HISTORICAL",
    dataQuality: normalizeDataQuality(result.quality.status),
  }));
  return {
    identity,
    timeframe: result.timeframe,
    source: "FXCM",
    sourceMode: "HISTORICAL",
    connectionState: candles.length ? "CONNECTED" : "NO_DATA",
    dataQuality: normalizeDataQuality(result.quality.status),
    candles,
    forming: null,
    count: candles.length,
    lastQuoteAt: null,
    updatedAt: result.fetchedAt,
    note: result.note ?? "FXCM historical candles.",
    errorCode: result.errorCode,
    errorMessage: result.errorMessage,
  };
}

function unifyFxcmLiveSeries(result: SafeFxcmLiveCandleSeries): UnifiedCandleSeries {
  const identity = buildMarketIdentity({
    provider: "FXCM",
    marketType: result.marketType,
    providerSymbol: result.providerSymbol,
    canonicalSymbol: result.canonicalSymbol,
    displaySymbol: result.displaySymbol,
    environment: result.environment,
  });
  const sourceMode = result.mode === "HISTORICAL" ? "HISTORICAL"
    : result.mode === "LIVE" ? "LIVE"
      : "HISTORICAL_LIVE";
  const candles: UnifiedCandle[] = result.candles.map((c) => ({
    provider: "FXCM",
    marketType: result.marketType,
    providerSymbol: result.providerSymbol,
    canonicalSymbol: result.canonicalSymbol,
    displaySymbol: result.displaySymbol,
    timeframe: result.timeframe,
    time: c.time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    isClosed: c.closed,
    source: "FXCM",
    sourceMode,
    dataQuality: normalizeDataQuality(result.quality.status),
  }));
  const forming = result.forming
    ? {
        provider: "FXCM" as const,
        marketType: result.marketType,
        providerSymbol: result.providerSymbol,
        canonicalSymbol: result.canonicalSymbol,
        displaySymbol: result.displaySymbol,
        timeframe: result.timeframe,
        time: result.forming.time,
        open: result.forming.open,
        high: result.forming.high,
        low: result.forming.low,
        close: result.forming.close,
        volume: result.forming.volume,
        isClosed: result.forming.closed,
        source: "FXCM" as const,
        sourceMode,
        dataQuality: normalizeDataQuality(result.quality.status),
      }
    : null;
  return {
    identity,
    timeframe: result.timeframe,
    source: "FXCM",
    sourceMode,
    connectionState: normalizeConnectionState(result.streamState),
    dataQuality: normalizeDataQuality(result.quality.status),
    candles,
    forming,
    count: candles.length,
    lastQuoteAt: result.lastQuoteAt,
    updatedAt: new Date().toISOString(),
    note: result.note,
    errorCode: result.errorCode,
    errorMessage: result.errorMessage,
  };
}

function unifyFxcmQuote(q: SafeFxcmQuoteSnapshot): UnifiedQuote {
  const normalizedTimestamp = q.receivedAt
    ?? q.sourceTimestamp
    ?? new Date().toISOString();
  return {
    provider: "FXCM",
    marketType: q.marketType,
    providerSymbol: q.providerSymbol,
    canonicalSymbol: q.canonicalSymbol,
    displaySymbol: q.displaySymbol,
    providerTimestamp: q.sourceTimestamp,
    normalizedTimestamp,
    bid: q.bid,
    ask: q.ask,
    mid: q.mid,
    last: q.last ?? q.mid,
    source: "FXCM",
    dataQuality: normalizeDataQuality(q.dataQuality),
    receivedAt: q.receivedAt,
    sourceMode: "LIVE",
    connectionState: normalizeConnectionState(q.state),
  };
}

function toUnifiedHealth(
  health: MarketProviderHealth,
  caps: { instruments: boolean; liveQuotes: boolean; streamingQuotes: boolean; historicalPrices: boolean; candles: boolean; liveCandles: boolean; trading: boolean },
): UnifiedProviderHealth {
  const connection = normalizeConnectionState(
    health.liveStreamEnabled && health.connectionState === "CONNECTED"
      ? "LIVE"
      : health.connectionState,
  );
  return {
    provider: health.provider,
    authentication: health.authenticated
      ? "AUTHENTICATED"
      : health.configured
        ? String(health.status)
        : "NOT_CONFIGURED",
    connection,
    data: !health.enabled
      ? "DISABLED"
      : health.liveStreamEnabled
        ? "STREAMING"
        : health.reachable
          ? "READY"
          : connection,
    lastEventAt: null,
    lastDataAt: health.checkedAt,
    latencyMs: null,
    capabilities: {
      instrumentDiscovery: caps.instruments,
      historical: caps.historicalPrices,
      quotes: caps.liveQuotes,
      streaming: caps.streamingQuotes,
      candles: caps.candles,
      liveCandles: caps.liveCandles,
      trading: false,
    },
    environment: health.environmentLabel,
    notes: health.notes,
    diagnostics: {
      enabled: health.enabled,
      configured: health.configured,
      reachable: health.reachable,
      status: health.status,
      errorCode: health.errorCode,
      tradingEnabled: false,
    },
  };
}

/** Unified canonical TF → HFM MQL CopyRates key (never invent unsupported periods). */
export function canonicalTimeframeToHfmMt5(tf: CanonicalTimeframeId): string {
  switch (tf) {
    case "1m":
      return "M1";
    case "5m":
      return "M5";
    case "15m":
      return "M15";
    case "30m":
      return "M30";
    case "1h":
      return "H1";
    case "4h":
      return "H4";
    case "1d":
      return "D1";
    case "1w":
      return "W1";
    default:
      return String(tf).toUpperCase();
  }
}

/**
 * Map HFM_MT5 historical candles into the cross-provider UnifiedCandleSeries shape.
 *
 * Timestamp domain: `candle.time` remains HFM broker-server CopyRates open seconds.
 * This function does not convert those values to UTC and does not attach Engine 3
 * provenance fields (brokerOpenTime / openTimeUtc / offset / normalization status).
 */
function unifyHfmMt5Historical(
  result: HfmMt5CandleResult,
  timeframe: CanonicalTimeframeId,
  marketType: MarketAssetType,
): UnifiedCandleSeries {
  const symbol = String(result.symbol || "").toUpperCase();
  const identity = buildMarketIdentity({
    provider: "HFM_MT5",
    marketType,
    providerSymbol: symbol,
    canonicalSymbol: symbol,
    displaySymbol: symbol,
    environment: "demo",
  });
  const candles: UnifiedCandle[] = (result.candles ?? [])
    .map((c) => {
      const time = typeof c.time === "number" ? c.time : Number(c.time);
      if (!Number.isFinite(time) || !Number.isFinite(c.open) || !Number.isFinite(c.high)
        || !Number.isFinite(c.low) || !Number.isFinite(c.close)) {
        return null;
      }
      return {
        provider: "HFM_MT5" as const,
        marketType,
        providerSymbol: symbol,
        canonicalSymbol: symbol,
        displaySymbol: symbol,
        timeframe,
        time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.tickVolume,
        isClosed: true,
        source: "HFM_MT5" as const,
        sourceMode: "HISTORICAL" as const,
        dataQuality: "VALID" as const,
      };
    })
    .filter((c): c is UnifiedCandle => c != null);

  return {
    identity,
    timeframe,
    source: "HFM_MT5",
    sourceMode: "HISTORICAL",
    connectionState: result.available && candles.length ? "CONNECTED" : "NO_DATA",
    dataQuality: result.available && candles.length ? "VALID" : "NO_DATA",
    candles,
    forming: null,
    count: candles.length,
    lastQuoteAt: null,
    updatedAt: result.retrievedAt ?? new Date().toISOString(),
    note: result.available
      ? "HFM_MT5 CopyRates historical candles (Demo read-only)."
      : (result.unavailableReason ?? "HFM_MT5 historical candles unavailable."),
    errorCode: result.available ? null : "HFM_CANDLES_UNAVAILABLE",
    errorMessage: result.available ? null : (result.unavailableReason ?? "unavailable"),
  };
}

let singleton: MarketDataService | null = null;

export function getMarketDataService(): MarketDataService {
  singleton ??= new MarketDataService();
  return singleton;
}

export function createMarketDataService(options?: ConstructorParameters<typeof MarketDataService>[0]): MarketDataService {
  return new MarketDataService(options);
}

export function resetMarketDataServiceForTests(): void {
  singleton = null;
}
