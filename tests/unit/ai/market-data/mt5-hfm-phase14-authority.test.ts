import {describe,it,expect} from 'vitest'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {EconomicLedger} from '../../../../ai/market-data/mt5-hfm/fundamentals/economic-ledger.js'
import {normalizeSmtEvent} from '../../../../ai/market-data/mt5-hfm/fundamentals/normalize.js'
import {selectEconomicEvents} from '../../../../ai/market-data/mt5-hfm/fundamentals/authority.js'
import {computeNumericSurprise as delta} from '../../../../ai/market-data/mt5-hfm/mif/analysis/external-market-intelligence/surprise.js'
import {assessEventRisk} from '../../../../ai/market-data/mt5-hfm/mif/analysis/external-market-intelligence/event-risk.js'
import {resolveExternalMarketIntelligencePolicy} from '../../../../ai/market-data/mt5-hfm/mif/analysis/external-market-intelligence/policies.js'
const ts=1700000000
const at=(n:number)=>new Date((ts+n)*1000).toISOString()
const event=(n:number,actual='',id='one')=>normalizeSmtEvent({ts,time:at(0),title:'CPI',currency:'USD',id,actual,forecast:'2%',status:actual?'released':'scheduled',impact:'high'},at(n))!
describe('Phase 14 authority',()=>{
 it('never reads later releases or resolves unordered revisions by arrival',()=>{
   const file=join(mkdtempSync(join(tmpdir(),'ledger-')),'test.db')
   const ledger=new EconomicLedger(file)
   const schedule=event(-10),first=event(2,'4%'),later=event(3,'6%')
   for(const e of [schedule,first,first,later])ledger.publish([e],null)
   expect(ledger.at(at(-11))).toBeNull()
   expect(ledger.at(at(1))?.events[0]?.actual).toBe('')
   expect(new EconomicLedger(file).at(at(2))?.events[0]?.actual).toBe('4%')
   expect(ledger.at(at(4))?.events[0]?.qualityWarnings).toContain('REVISION_SOURCE_ORDER_UNKNOWN')
   expect(selectEconomicEvents([{...later,sourceSequence:2},{...first,sourceSequence:1}],at(4))[0]?.actual).toBe('6%')
   expect(ledger.acquire('a',30000)).toBe(true)
   expect(ledger.acquire('b',30000)).toBe(false)
   expect(()=>ledger.publish([later],null,'b')).toThrow('STALE_WRITER')
 })
 it('uses checked signed decimal differences',()=>{
   expect(delta('9007199254740992','9007199254740993').delta).toBe(1)
   expect(delta('0.3%','0.1%').delta).toBe(-0.2)
   expect(delta('1000K','1M').delta).toBe(0)
   for(const s of [null,'-9223372036854775808','1'+'0'.repeat(308),'1,2','Infinity'])expect(delta(s as string,'1').comparable).toBe(false)
 })
 it('governing event survives ordering and presentation limits',()=>{
   const lows=Array.from({length:40},(_,i)=>({...event(-10,'',String(i)),impact:'low'}))
   const high={...event(-10),scheduledAtUtc:at(60),scheduledTs:ts+60}
   for(const events of [[...lows,high],[high,...lows]]) {
     const result=assessEventRisk({events,policy:resolveExternalMarketIntelligencePolicy(),asOfUtc:at(0)})
     expect(result.riskClass).toBe('HIGH_EVENT_RISK')
     expect(result.governingEventId).toBe('smt:one')
   }
 })
})

import {vi} from 'vitest'
import {buildHfmFundamentalsPackageForSnapshot as snapshot, summarizeFundamentalsForUnifiedInput as summary} from '../../../../ai/market-data/mt5-hfm/fundamentals/snapshot-join.js'
import {getHfmFundamentalsStorage as storage, __resetHfmFundamentalsStorageForTests as reset} from '../../../../ai/market-data/mt5-hfm/fundamentals/storage.js'
import {assessMifExternalMarketIntelligence as assess} from '../../../../ai/market-data/mt5-hfm/mif/analysis/external-market-intelligence/assess-external-market-intelligence.js'
import {interpretEconomicEvidence} from '../../../../ai/market-data/mt5-hfm/mif/analysis/external-market-intelligence/technical-fundamental-conflict.js'
import {refreshHfmEconomicCalendar} from '../../../../ai/market-data/mt5-hfm/fundamentals/refresh.js'
import {buildEventImpactSummary} from '../../../../ai/market-data/mt5-hfm/fundamentals/impact.js'

async function isolated(fn:()=>Promise<void>) {
 vi.stubEnv("KWIZERA_STORAGE_ROOT",mkdtempSync(join(tmpdir(),"phase14-")))
 vi.stubEnv("KWIZERA_HFM_ECONOMIC_CALENDAR_ENABLED","1")
 vi.stubEnv("KWIZERA_HFM_ECONOMIC_CALENDAR_LICENSING_CLEARED","1")
 reset()
 try {await storage().ensureReady();await fn()} finally {reset();vi.unstubAllEnvs()}
}

it('replays ten cutoffs with immutable first-seen and unambiguous versions only',()=>isolated(async()=>{
 const times=[-100,-80,-60,0,2,10,20,30,40,50]
 const expected=['','','','','','4%','5%','5%','','']
 const read=(t:number)=>snapshot({symbol:"EURUSD",snapshotId:"s",asOfUtc:at(t),persist:false})
 const prefixes:string[]=[]
 for(const [i,t] of times.entries()){
  const row={...event(t,['','','','','','4%','5%','5%','8%','6%'][i]),forecast:i===0?'':i===1?'2%':'3%',previous:i>=7?'2%':'1%',sourceSequence:i<8?i:undefined}
  storage().ledger.publish([row],{providerId:"SHOWMYTRADES",lastSuccessAtUtc:at(t)} as never)
  prefixes.push((await read(t)).packageId)
 }
 for(const [i,t] of times.entries()){
  const pkg=await read(t)
  expect(pkg.packageId).toBe(prefixes[i])
  expect(pkg.events[0]?.actual).toBe(expected[i])
  expect((summary(pkg).events as any[])[0]?.actual).toBe(expected[i]||null)
  const input={providerSymbol:'EURUSD',assessmentTimestamp:at(t),asOfUtc:at(t),fundamentalsPackage:pkg}
  const a=assess(input)
  expect(a.surprises[0]?.surprise.comparable).toBe(Boolean(expected[i]))
  expect(assess({...input,assessmentId:'forged'}).assessmentId).toBe(a.assessmentId)
  expect(assess({...input,fundamentalsPackage:{...pkg}}).status).toBe('BLOCKED')
 }
 expect((await read(-101)).events).toHaveLength(0)
}))
it('rejects invalid timestamps, unknown sources and unconfirmed results',()=>{
 for(const override of [{scheduledAtUtc:'2024-03-31T02:30:00'},{scheduledAtUtc:'2024-02-30T00:00:00Z'},{scheduledTs:ts*1000},{providerId:'unknown'}])
  expect(selectEconomicEvents([{...event(1,'7%'),...override} as any],at(3))).toEqual([])
 for(const status of ['scheduled','cancelled','unknown','tentative','moved']){
  expect(selectEconomicEvents([{...event(1,'7%'),status} as any],at(3))[0]?.actual).toBe('')
 }
 expect(buildEventImpactSummary({...event(1,'5%'),forecast:'3M'}).surpriseComparable).toBe(false)
})
it('coalesces requests and retains the previous generation on bad refresh',()=>isolated(async()=>{
 const n=Math.floor(Date.now()/1000)
 const row={ts:n,time:new Date(n*1000).toISOString(),title:'CPI',currency:'USD',id:'us',impact:'high',status:'scheduled'}
 const go=(obj:unknown,status=200)=>refreshHfmEconomicCalendar({force:true,fetchImpl:async()=>new Response(status===304?null:JSON.stringify(obj),{status})})
 const fetchImpl=vi.fn(async()=>new Response(JSON.stringify({events:[row],count:1})))
 await Promise.all([1,2,3].map(()=>refreshHfmEconomicCalendar({force:true,fetchImpl})))
 expect(fetchImpl).toHaveBeenCalledTimes(1)
 for(const obj of [{},{events:[]},{events:[row,{}]},{events:[row],count:2},{events:[row],has_more:true}]){
  expect((await go(obj)).ok).toBe(false)
  expect(await storage().loadLatestEvents()).toHaveLength(1)
 }
 for(const status of [429,503]) expect((await go(null,status)).ok).toBe(false)
 expect((await go({events:[row]})).ok).toBe(true)
}))
it('only applies reviewed economic semantics in a compatible controlled scope',()=>{
 const rule={version:'fixture',series:'X',unit:'%',basis:'monthly',regime:'example',currency:'USD',polarity:'SUPPORTIVE'} as const
 const vote={...rule,releaseId:'one',dependency:'series',period:'2024-02',leg:'BASE',eligible:true,direction:'ABOVE_FORECAST'} as const
 expect(interpretEconomicEvidence([vote])).toBe('UNKNOWN')
 expect(interpretEconomicEvidence([vote,vote],[rule])).toBe('BULLISH')
 expect(interpretEconomicEvidence([{...vote,leg:'QUOTE'}],[rule])).toBe('BEARISH')
 expect(interpretEconomicEvidence([{...vote,regime:'other'}],[rule])).toBe('UNKNOWN')
 expect(interpretEconomicEvidence([vote,{...vote,direction:'BELOW_FORECAST'}],[rule])).toBe('MIXED')
})

import { catalogLegs } from '../../../../ai/market-data/mt5-hfm/fundamentals/impact.js'
import { applicableTechnicalDecision, technicalBindingWithheldReasons } from '../../../../ai/market-data/mt5-hfm/mif/analysis/external-market-intelligence/economic-decision.js'

it('binds current evidence to HFM catalog, time, observation and decision authority',()=>{
  for(const symbol of ['EURUSD','USDJPY','GBPUSD','XAUUSD','EURUSD.m'.toUpperCase()]){
    const instrument={providerId:'HFM_MT5',providerSymbol:symbol,catalogVersion:'control',metadataComplete:true,baseCurrency:symbol.slice(0,3),quoteCurrency:symbol.slice(3,6)}
    const dti={providerId:'HFM_MT5',instrument,providerSymbol:symbol,primaryTimeframe:'H1',status:'WARNING',
      inputIdentity:'input',assessmentId:'assessment',decisionIdentity:'decision',sourceObservationDigest:'obs',
      marketFreshness:{currentLiveEvidenceEligible:true},evaluationScope:'LIVE',assessmentTimestamp:at(0),
      decisionTimeAuthority:'KNOWN',decisionUsableTimeSec:ts}
    const check=(change:object)=>applicableTechnicalDecision({symbol,timeframe:'H1',server:'fixture',historical:false,cutoff:at(0),quality:{status:'VALID'},observationDigest:'obs',dti:{...dti,...change} as never})
    expect(check({})?.assessmentId).toBe('assessment')
    for(const change of [{marketFreshness:null},{sourceObservationDigest:'other'},{evaluationScope:'HISTORICAL_AS_OF'},
        {decisionTimeAuthority:'UNKNOWN'},{decisionUsableTimeSec:ts+1},{providerId:'other'},{primaryTimeframe:'W1'},{instrument:null}])
      expect(check(change)).toBeNull()
    expect(catalogLegs(symbol,{...instrument,baseCurrency:'XXX'} as never)).toEqual([])
  }
})

it('keeps a restored material revision selectable without rewriting first sight',()=>{
  const file=join(mkdtempSync(join(tmpdir(),'ledger-restore-')),'test.db')
  const ledger=new EconomicLedger(file)
  const forecast=(n:number,value:string)=>normalizeSmtEvent({ts,time:at(0),title:'CPI',currency:'USD',id:'one',forecast:value,previous:'1%',actual:'',status:'scheduled',impact:'high'},at(n))!
  const first=forecast(1,'2%'), revised=forecast(3,'3%'), restored=forecast(5,'2%')
  for (const row of [first, revised, restored]) ledger.publish([row], null)
  expect(ledger.at(at(1))?.events[0]?.forecast).toBe('2%')
  expect(ledger.at(at(3))?.events[0]?.forecast).toBe('3%')
  const current=new EconomicLedger(file).at(at(5))?.events[0]
  expect(current?.forecast).toBe('2%')
  expect(current?.firstSeenAtUtc).toBe(at(1))
  expect(current?.retrievedAtUtc).toBe(at(5))
  expect(ledger.at(at(3))?.events[0]?.forecast).toBe('3%')
  const cancelled=normalizeSmtEvent({ts,time:at(0),title:'CPI',currency:'USD',id:'two',forecast:'2%',previous:'1%',actual:'',status:'cancelled',impact:'high'},at(3))!
  const scheduled=normalizeSmtEvent({ts,time:at(0),title:'CPI',currency:'USD',id:'two',forecast:'2%',previous:'1%',actual:'',status:'scheduled',impact:'high'},at(1))!
  const again=normalizeSmtEvent({ts,time:at(0),title:'CPI',currency:'USD',id:'two',forecast:'2%',previous:'1%',actual:'',status:'scheduled',impact:'high'},at(5))!
  const other=new EconomicLedger(join(mkdtempSync(join(tmpdir(),'ledger-cancel-')),'test.db'))
  for (const row of [scheduled, cancelled, again]) other.publish([row], null)
  expect(other.at(at(3))?.events[0]?.status).toBe('cancelled')
  expect(other.at(at(5))?.events[0]?.status).toBe('scheduled')
  expect(other.at(at(5))?.events[0]?.firstSeenAtUtc).toBe(at(1))
  const released=event(2,'4%'), corrected=event(4,'6%'), restoredActual=event(6,'4%')
  const actuals=new EconomicLedger(join(mkdtempSync(join(tmpdir(),'ledger-actual-')),'test.db'))
  for (const row of [released, corrected, restoredActual]) actuals.publish([row], null)
  expect(actuals.at(at(6))?.events[0]?.qualityWarnings).toContain('REVISION_SOURCE_ORDER_UNKNOWN')
  expect(actuals.at(at(2))?.events[0]?.actual).toBe('4%')
})

it('names the same-request technical binding withhold without admitting analysis',()=>{
  const instrument={providerId:'HFM_MT5',providerSymbol:'EURUSD',catalogVersion:'control',metadataComplete:true,baseCurrency:'EUR',quoteCurrency:'USD'}
  const dti={providerId:'HFM_MT5',instrument,providerSymbol:'EURUSD',primaryTimeframe:'H1',status:'DEGRADED',
    inputIdentity:'input',assessmentId:'assessment',decisionIdentity:'decision',sourceObservationDigest:'obs',
    marketFreshness:{currentLiveEvidenceEligible:false},evaluationScope:'LIVE',assessmentTimestamp:at(0),
    decisionTimeAuthority:'KNOWN',decisionUsableTimeSec:ts}
  const reasons=technicalBindingWithheldReasons({symbol:'EURUSD',timeframe:'H1',server:'fixture',historical:false,cutoff:at(0),quality:{status:'VALID'},observationDigest:'obs',dti:dti as never})
  expect(applicableTechnicalDecision({symbol:'EURUSD',timeframe:'H1',server:'fixture',historical:false,cutoff:at(0),quality:{status:'VALID'},observationDigest:'obs',dti:dti as never})).toBeNull()
  expect(reasons).toEqual(expect.arrayContaining(['DTI_STATUS_DEGRADED','LIVE_EVIDENCE_INELIGIBLE']))
})

it('retains a committed generation on lease loss and partial invalid writes',()=>isolated(async()=>{
  const a=storage().ledger,b=storage().ledger
  a.publish([event(-10)],null)
  expect(a.acquire('first',10000)).toBe(true)
  expect(b.acquire('second',10000)).toBe(false)
  expect(()=>b.publish([event(0,'2%')],null,'second')).toThrow('STALE_WRITER')
  expect(()=>a.publish([event(0,'2%'),{...event(1),scheduledTs:-1}],null,'first')).toThrow('INVALID_EVENT')
  a.release('first')
  expect(b.at(at(1))?.events[0]?.actual).toBe('')
  expect(b.acquire('second',10000)).toBe(true)
  b.release('second')
}))

it('checks both sides of each proximity boundary over 630 lifecycle combinations',()=>{
  const policy=resolveExternalMarketIntelligencePolicy()
  const t=[0,...[1,7199,7200,7201,86399,86400,86401,259199,259200,259201].flatMap(x=>[x,-x])]
  for(const s of t) for(const impact of ['high','medium','low','holiday','unknown'])
    for(const status of ['scheduled','tentative','moved','released','cancelled','unknown']){
      const e={...event(-300000),impact,status,scheduledTs:ts+s,scheduledAtUtc:at(s)}
      const h=Math.abs(s)/3600
      const expected=['cancelled','unknown'].includes(status)?'NO_RELEVANT_EVENT':
        impact==='unknown'?'UNKNOWN_EVENT_RISK':status==='released'?'LOW_EVENT_RISK':
        impact==='high'&&h<=2?'HIGH_EVENT_RISK':(impact==='high'&&h<=24)||(impact==='medium'&&h<=2)?
        'ELEVATED_EVENT_RISK':impact==='high'&&h<=72?'MODERATE_EVENT_RISK':'LOW_EVENT_RISK'
      expect(assessEventRisk({events:[e as never],asOfUtc:at(0),policy}).riskClass).toBe(expected)
    }
})

it('benchmarks isolated generation reads and joins',()=>isolated(async()=>{
  for (const n of [0,1,10,50,100,500,1000]){
    const events=Array.from({length:n},(_,i)=>event(-1,'',String(i)))
    if(n)storage().ledger.publish(events,{lastSuccessAtUtc:at(-1)} as never)
    const timings:number[]=[]
    const cpu=process.cpuUsage()
    let output=0
    for(let i=0;i<31;i++){
      const start=performance.now()
      const pkg=await snapshot({symbol:'EURUSD',snapshotId:'bench',asOfUtc:at(0)})
      timings.push(performance.now()-start)
      expect(pkg.events.length).toBe(n)
      output=Buffer.byteLength(JSON.stringify(summary(pkg)))
    }
    const cold=timings.shift()
    timings.sort((a,b)=>a-b)
    console.log('P14PERF',JSON.stringify({n,cold,median:(timings[14]!+timings[15]!)/2,p95:timings[28],max:timings[29],rss:process.memoryUsage().rss,cpu:process.cpuUsage(cpu),output,input:Buffer.byteLength(JSON.stringify(events)),reads:31}))
  }
}),120000)

it('does not infer coverage from later observations in either order', () => {
  const observations = [event(0), event(2,'3%')]
  for (const events of [observations, [...observations].reverse()]) {
    for (const t of [-10,-1,0,1,2,3]) {
      const input = {providerSymbol:'EURUSD',assessmentTimestamp:at(t),asOfUtc:at(t)}
      const prefix = events.filter(e => e.retrievedAtUtc <= at(t))
      expect(assess({...input,events})).toEqual(assess({...input,events:prefix}))
      if (t < 0) expect(assess({...input,events}).calendarFreshness).not.toBe('FRESH')
    }
  }
})

it('requires matching catalog metadata for prefixed, suffixed and cross symbols', () => {
  for (const symbol of ['MEURUSD','EURUSD.A','USDEUR','XAUJPY']) {
    const [baseCurrency, quoteCurrency] = symbol === 'XAUJPY' ? ['XAU','JPY'] :
      symbol === 'USDEUR' ? ['USD','EUR'] : ['EUR','USD']
    const row = {providerId:'HFM_MT5',providerSymbol:symbol,baseCurrency,quoteCurrency,
      metadataComplete:true,catalogVersion:'controlled'}
    expect(catalogLegs(symbol,row as never)).toEqual([baseCurrency,quoteCurrency])
    expect(catalogLegs(symbol,{...row,baseCurrency:quoteCurrency} as never)).toEqual([])
    expect(catalogLegs(symbol,null)).toEqual([])
  }
})

it('rejects an unsolicited 304 without a committed validator',()=>isolated(async()=>{
  const result=await refreshHfmEconomicCalendar({force:true,fetchImpl:async()=>new Response(null,{status:304})})
  expect(result.ok).toBe(false)
}))
