import {buildHfmUnifiedAiAnalysisInput} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/unified-input.js";
import { it, expect } from "vitest";
import * as mif from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import { computeFibLevels, fibAligned, selectLatestAdjacentConfirmedImpulse, validateMifFibonacciPolicy } from "../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/index.js";
import { pressureCurrentContext } from "../../../../ai/market-data/mt5-hfm/mif/analysis/buyer-seller-pressure/assess-buyer-seller-pressure.js";
import { assembleEvidenceFromProduction } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/assemble-from-production.js";
import { buildHfmReasoningSystemPrompt } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/prompts.js";
import { unsafeOutcomeClaim } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/validate-response.js";

const { assessMifFibonacci:fib, assessMifDataIntegrity:integrity, baseCanonicalCandle:base,
  mifInstrumentFromHfmCatalog:instrument, MIF_POLICY_HFM_FIBONACCI:policy } = mif;
const iso=(t:number)=>new Date(1000*t).toISOString(), T=1704067200;
const specs={EURUSD:[110000,5],GBPUSD:[125000,5],USDJPY:[145000,3],XAUUSD:[240000,2]} as const;
const authority={authorityId:'fixture',authorityVersion:'1',isExpectedOpen:()=> 'unknown' as const,listExpectedOpensBetween:()=> 'unsupported' as const};
function make(symbol:keyof typeof specs='EURUSD',tf='H1',n=20,sign=1){
 const [price,digits]=specs[symbol],unit=Number("1e-"+digits)
 const inst=instrument({symbol,description:symbol,digits,point:unit,tickSize:unit,catalogVersion:'fixture'} as Parameters<typeof instrument>[0])
 const step=+tf.slice(1)*({M:60,H:3600,D:86400,W:604800}[tf[0] as 'M'])
 const candles=Array.from({length:n},(_,i)=>{
 const openTimeSec=T+i*step,t=openTimeSec+step
 const x=price+sign*[0,-10,-40,-12,10,40,20,-10,-35,-5,15,50,16,0,-28,0,22,54,20,1][i%20]!
 const p=(v:number)=>Number(((x+v)*unit).toFixed(digits))
 return {...base({providerSymbol:symbol,timeframe:tf,openTimeSec,closeTimeSec:t,open:p(-1),close:p(1),high:p(4),low:p(-4),tickVolume:1,realVolume:null,collapsedVolume:null,spread:null,timezoneOffsetSec:null,brokerTimestampSec:null,volumeType:'tick',candleState:'CLOSED',priceBasis:'bid',timebase:'UTC',receivedAt:iso(t),availableAt:iso(t),availabilityStatus:'KNOWN',sourceDialect:'hfm.historical-bar',sourceProvenance:'controlled',sourceMode:'HISTORICAL',sourceDataQuality:'ok',validation:{status:'ok',errors:[],warnings:[]},instrument:inst} as Parameters<typeof base>[0]),openTimeUtc:openTimeSec,availableAtUtcSec:t,materialRevisionAvailableAtUtcSec:t,materialRevisionId:i+1,revisionAvailabilityAuthority:'SYSTEM_FIRST_SEEN',materialRevisionSource:'SYSTEM_FIRST_SEEN'}
 })
 const args={candles,instrument:inst,providerSymbol:symbol,timeframe:tf,assessmentTimestamp:iso(T+n*step+1),
  evaluation:'HISTORICAL_AS_OF' as const, catalog:{server:"fixture",version:"fixture",knownAt:iso(T),historical:true},
  openSchedule:{providerId:"HFM_MT5" as const,providerSymbol:symbol,timeframe:tf,sourceRecordId:"controlled",timeDomain:"BROKER_SERVER" as const,coverageStartSec:T,coverageEndSec:T+n*step,knownAtUtcSec:T,expectedOpens:candles.map(c=>c.openTimeSec)},
  expectedIntervalAuthority:authority}
 return {...args,quality:{kind:'step1-data-integrity' as const,assessment:integrity(args)}}
}

for(const sym of Object.keys(specs) as (keyof typeof specs)[]) for(const tf of "M1 M3 M5 M15 M30 H1 H2 H4 H6 H12 D1 W1".split(" ")){
 it(sym+" "+tf+" both orientations and independent oracle",()=>{
  for(const sign of [1,-1]){
   const x=make(sym,tf,20,sign), z=fib(x)
   expect(z.evidence?.reasons).toEqual([])
   expect(z.evidence?.eligible).toBe(true)
   expect(z.orientation).toBe(sign===1?"BULLISH":"BEARISH")
   expect(z.evidence?.anchors.map(a=>a.confirmationIndex)).toEqual([16,19])
   const scale=10**specs[sym][1], A=specs[sym][0]-32*sign,B=specs[sym][0]+58*sign
   const levels=[...z.retracements,...z.extensions]
   expect(levels).toHaveLength(10)
   ;[236,382,500,618,786,1272,1414,1618,2000,2618].forEach((r,i)=>{
    const num=i<5?B*(1000-r)+A*r:A*(1000-r)+B*r
    expect(levels[i]!.ratio).toBe(r/1000)
    expect(Math.abs(levels[i]!.price-num/(1000*scale))).toBeLessThan(8*Number.EPSILON*B/scale)
    expect(levels[i]!.tickAligned).toBe(num%1000===0)
   })
  }
 })
}
it("binds admitted prefix, revision, quality, graph and catalog",()=>{
 const x=make(), y=make("EURUSD","H1",17), old=fib(y)
 expect(old.evidence?.eligible).toBe(true)
 expect(fib({...y,candles:x.candles}).assessmentId).toBe(old.assessmentId)
 expect(fib({...x,previous:old}).evidence?.supersedes).toBe(old.assessmentId)
 expect(fib({...x,assessmentId:"request"}).assessmentId).toBe(fib(x).assessmentId)
 const different=structuredClone(x.candles)
 different[17]!.materialRevisionId++
 expect(fib({...x,candles:different}).assessmentId).not.toBe(fib(x).assessmentId)
 for(const patch of [{graph:null},{catalog:null},{instrument:make("GBPUSD").instrument},
   {quality:make("GBPUSD").quality},{evaluation:"LIVE" as const},{openSchedule:{...x.openSchedule,providerSymbol:"GBPUSD"}},
   {candles:x.candles.filter((_,i)=>i!==15)},{candles:[...x.candles,{...x.candles[19]!,high:4}]}]){
   expect(fib({...x,...patch}).evidence?.eligible).toBe(false)
 }
 for(const patch of [{materialRevisionAvailableAtUtcSec:null},{openTimeUtc:null},{revisionAvailabilityAuthority:"COMPARABLE_UTC_CLOSE_FALLBACK"},
    {availableAt:iso(T+22*3600),availableAtUtcSec:T+22*3600,materialRevisionAvailableAtUtcSec:T+22*3600}]){
   expect(fib({...x,candles:x.candles.map((c,i)=>i===19?{...c,...patch}:c)}).evidence?.eligible).toBe(false)
 }
 expect(fib({...make("USDJPY","W1"),openSchedule:undefined}).evidence?.eligible).toBe(false)
})
it("rejects ambiguous D4 and non-finite D5",()=>{
 const swings=[{id:"a",kind:"HIGH",index:1,price:3,time:3,status:"CONFIRMED"},{id:"b",kind:"LOW",index:2,price:1,time:4,status:"CONFIRMED"}]
 for(const patch of [{index:0},{time:3},{index:NaN},{id:"a"},{price:3},{status:"PROVISIONAL"}]){
 const rows=[swings[0],{...swings[1],...patch}]
 for(const v of [rows,rows.slice().reverse()])expect(selectLatestAdjacentConfirmedImpulse(v as never).selected).toBeNull()
 }
 for(const patch of [{high:1},{high:Infinity},{high:Number.MAX_VALUE},{retracementRatios:[0.5,0.5]},{extensionRatios:Array(33).fill(2)},{orientation:"NONE"}])
 expect(()=>computeFibLevels({...policy,orientation:"BULLISH",low:1,high:2,...patch} as never)).toThrow()
 expect(fibAligned(9e9,9e9+1,0.123456,0.00001)).toBe(false)
 expect(fibAligned(9e20,9e20,0,0.00001)).toBeNull()
 expect(validateMifFibonacciPolicy({...policy,requireInstrumentMetadata:1} as never).ok).toBe(false)
})
it("production series → OD → one complete UME proof",()=>{
 const x=make()
 const result=mif.runMifHfmOpportunityPipelineFromSeries({...x,primaryTimeframe:"H1",timeframes:["H1"],fibCatalog:{...x.catalog,historical:false},
 series:[{timeframe:"H1",bars:[],candles:x.candles,freshness:"LIVE",pressureCurrentContext:pressureCurrentContext(x.candles,"LIVE","LIVE")}]},{persist:false})
 const proof=result.timeframeSnapshots[0]?.fibonacciEvidence
 expect(proof?.reasons).toEqual([])
 expect(proof?.eligible).toBe(true)
 const items=assembleEvidenceFromProduction({result}).items.filter(i=>i.fibonacciEvidence)
 expect(items).toHaveLength(1)
 expect(items[0]?.fibonacciEvidence?.assessmentId).toBe(proof?.assessmentId)
 const context=makeContext()
 const {snapshotId,snapshotHash}=context.snapshot
 const pkg=assembleEvidenceFromProduction({result,snapshotId})
 const charts=buildHfmUnifiedAiAnalysisInput({analysisId:"controlled",context,imageRefs:[],
   orchestration:{snapshotId,snapshotHash,providerSymbol:"EURUSD",evidencePackage:pkg,warnings:[],limitations:[]},scenarioPackage:null} as never)
 for(const wire of [charts.json,JSON.stringify(mif.buildMifAiReasoningContext({result}))]){
   expect(wire).toContain(proof!.assessmentId)
   expect(wire).toContain(proof!.graphIdentity)
   expect(wire).toContain("2.618")
   expect(wire).toContain(proof!.anchors[1]!.swingId)
 }
 expect(items[0]?.levels.some(l=>l.note?.includes("2.618"))).toBe(true)
})
it("guards prompt grounding and cross-field claims",()=>{
 const prompt=buildHfmReasoningSystemPrompt()
 for(const phrase of ["availableEvidenceIds","Never claim win probability","directionalFusion"])expect(prompt).toContain(phrase)
 for(const claim of ["High win probability, high win probability",["Fibonacci guarantees","profit"],"returns are assured","Cannot lose"]) expect(unsafeOutcomeClaim(claim)).toBe(true)
 expect(unsafeOutcomeClaim(["ANALYTICAL_DIRECTIONAL_CONVICTION_NOT_WIN_PROBABILITY","NOT_WIN_PROBABILITY"])).toBe(false)
 expect(unsafeOutcomeClaim("NOT_WIN_PROBABILITY. Fibonacci guarantees profit.")).toBe(true)
 expect(unsafeOutcomeClaim("Profits are not guaranteed. Analytical confidence is low.")).toBe(false)
 expect(unsafeOutcomeClaim({
   decision: { summary: "Deterministic directional fusion fallback (BUY). Analytical bias only — not execution authorization." },
   confidenceSemantics: { definition: "Model-reported analytical confidence (0-100). NOT win probability, NOT statistical probability of profit, NOT a calibrated historical success rate, and NOT a guarantee of market outcome." },
 })).toBe(false)
})

const SNAP_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const SNAP_HASH = "b".repeat(64);
const SYMBOL = "EURUSD";

function makeContext(opts?: {
  missingTf?: boolean;
  manyLimitations?: boolean;
}) {
  const mkTf = (tf: string) => {
    const historical = Array.from({ length: 20 }, (_, i) => ({
      symbol: SYMBOL,
      provider: "HFM_MT5" as const,
      timeframe: tf,
      timestamp: 1_700_000_000 + i * 300,
      open: 2000,
      high: 2001,
      low: 1999,
      close: 2000.5,
      tickVolume: 10,
      realVolume: null,
      volumeType: "tick" as const,
      provenance: "native" as const,
      isCurrent: false,
      sourceTimestamp: 1_700_000_000 + i * 300,
      normalizedAt: new Date().toISOString(),
    }));
    return {
      timeframe: tf,
      symbol: SYMBOL,
      historical,
      current: { ...historical[historical.length - 1]!, isCurrent: true },
      candleCount: historical.length,
      oldestTimestamp: historical[0]!.timestamp,
      newestTimestamp: historical[historical.length - 1]!.timestamp,
      freshness: "LIVE" as const,
      connectionStatus: "CONNECTED",
      validationStatus: "ok" as const,
      sourceProvenance: "HFM_MT5",
      errors: [],
    };
  };
  const tfs: Record<string, ReturnType<typeof mkTf>> = {
    H4: mkTf("H4"),
    H1: mkTf("H1"),
    M30: mkTf("M30"),
    M15: mkTf("M15"),
    M5: mkTf("M5"),
  };
  if (opts?.missingTf) delete (tfs as any).M5;

  const limitations = opts?.manyLimitations
    ? Array.from({ length: 40 }, (_, i) => `critical_blocker_code_${i}_missing_required_evidence`)
    : ["ordinary_note"];

  return {
    ok: true,
    state: "COMPLETED",
    job: {
      jobId: "job-1",
      provider: "HFM_MT5",
      symbolAtStart: SYMBOL,
      selectedSymbolVersion: 1,
      chartTimeframeAtStart: "H4",
      analysisTimeframes: ["H4", "H1", "M30", "M15", "M5"],
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      status: "COMPLETED",
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    },
    snapshot: {
      snapshotId: SNAP_ID,
      snapshotHash: SNAP_HASH,
      hashVersion: "hfm-analysis-snapshot-v1",
      provider: "HFM_MT5",
      symbol: SYMBOL,
      capturedAt: new Date().toISOString(),
      chartTimeframeAtStart: "H4",
      timeframes: tfs,
      quote: {
        symbol: SYMBOL,
        bid: 2000,
        ask: 2000.1,
        spread: 0.1,
        brokerTimestamp: 1_700_000_600,
        receiveTimestamp: new Date().toISOString(),
        freshness: "LIVE",
        acquisition: "test",
      },
      dataQuality: {
        status: opts?.missingTf ? "INCOMPLETE" : "VALID",
        approvedForAiReasoning: !opts?.missingTf,
        errors: [],
        warnings: limitations,
        policyNote: "test",
      },
      synchronization: {
        status: opts?.missingTf ? "INCOMPLETE" : "VALID",
        symbol: SYMBOL,
        timeframesPresent: Object.keys(tfs),
        timeframesMissing: opts?.missingTf ? ["M5"] : [],
        latestQuoteTimestamp: 1_700_000_600,
        latestCandleByTf: {},
        warnings: [],
        errors: [],
      },
    },
  } as any;
}


it("closed-only lifecycle, stale votes, graph mismatch and immutable supersession",()=>{
 const x=make(), {candles}=x
 const live={...x,evaluation:"LIVE" as const,currentContext:pressureCurrentContext(candles,"LIVE","LIVE")}
 const good=fib(live)
 expect(good.evidence?.eligible).toBe(true)
 const graph=mif.assessMifMarketStructure({...x,quality:x.quality}).canonicalSwingGraph!
 const cut={...x,assessmentTimestamp:iso(T+19*3600)}
 const prefix=make("EURUSD","H1",19)
 expect(fib({...prefix,candles}).assessmentId).toBe(fib(prefix).assessmentId)
 expect(fib(cut).evidence?.eligible).toBe(false)
 expect(fib({...live,currentContext:{...live.currentContext,seriesFreshness:"STALE"}}).evidence?.eligible).toBe(false)
 expect(fib({...live,graph:{...graph,graphIdentity:"wrong"}}).evidence?.eligible).toBe(false)
 expect(fib({...x,evaluation:"RETROSPECTIVE"}).evidence?.lifecycle).toBe("REFERENCE_ONLY")
 expect(fib({...x,candles:[...candles.slice(0,-1),{...candles[19]!,candleState:"FORMING"}]}).evidence?.eligible).toBe(false)
 expect(fib({...x,structureParams:{swingRight:0}}).evidence?.eligible).toBe(false)
 const earlier=fib(prefix), later=fib({...x,previous:earlier})
 expect(later.evidence?.supersedes).toBe(earlier.assessmentId)
 expect(fib(prefix)).toEqual(earlier)
 expect(fib({...x,policy:{...policy,levelPrecisionMismatchElevatesWarning:false}}).assessmentId).not.toBe(fib(x).assessmentId)
 expect(()=>fib({...x,candles:Array(1201).fill(candles[0])})).toThrow()
})
it("never upgrades a historical reference to current opportunity evidence",()=>{
 const x=make()
 const result=mif.runMifHfmOpportunityPipelineFromSeries({...x,primaryTimeframe:"H1",timeframes:["H1"],fibCatalog:x.catalog,
 series:[{timeframe:"H1",bars:[],candles:x.candles,freshness:"LIVE",pressureCurrentContext:pressureCurrentContext(x.candles,"LIVE","LIVE")}]},{persist:false})
 const refs=result.evidenceRefs!.filter(e=>e.family==="FIBONACCI")
 expect(refs).toHaveLength(4)
 for(const ref of refs)expect(ref.presence).toBe("ABSENT")
 expect(result.persistence?.persisted).not.toBe(true)
})
