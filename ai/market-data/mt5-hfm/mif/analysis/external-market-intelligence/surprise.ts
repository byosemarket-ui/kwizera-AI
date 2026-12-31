import type { HfmNumericSurprise } from "./types.js";

function decimal(raw: unknown) {
  if(typeof raw!=="string" || raw.length>64) return null;
  const match=/^([+-]?)(\d+)(?:\.(\d+))?\s*(%|pp|bps?|[kmb]|persons|count|points|USD|GBP|JPY|EUR)?$/i.exec(raw.trim());
  if(!match)return null;
  const [,sign,whole,fraction="",suffix=""]=match;
  if(fraction.length>15 || whole!.length>24)return null;
  const coefficient=BigInt(sign+whole+fraction);
  if(coefficient===-9223372036854775808n*10n**BigInt(fraction.length))return null;
  const unit=suffix.toLowerCase().replace(/^bps$/,"bp");
  return {coefficient,scale:fraction.length,unit};
}
export function parseEconomicNumber(raw:string) {
  const n=decimal(raw);
  if(!n || n.coefficient>9007199254740991n || n.coefficient< -9007199254740991n) return {value:null,unit:null};
  return {value:Number(n.coefficient)/10**n.scale,unit:n.unit||null};
}

export function computeNumericSurprise(forecast:string,actual:string):HfmNumericSurprise {
  const invalid=(note:string):HfmNumericSurprise=>({
    direction:!forecast?.trim?.()||!actual?.trim?.()?"MISSING_VALUES":"NOT_COMPARABLE",
    comparable:false,unit:null,delta:null,note,isDirectionalTradeSignal:false
  });
  const f=decimal(forecast),a=decimal(actual);
  if(!f||!a)return invalid("Missing, sentinel or unsupported decimal");
  const powers:Record<string,number>={k:3,m:6,b:9};
  const convert=f.unit!==a.unit;
  if(convert && !(f.unit in powers && a.unit in powers))return invalid("Incompatible economic units");
  const scale=Math.max(a.scale,f.scale);
  const scaled=(x:NonNullable<typeof f>)=>x.coefficient*10n**BigInt(scale-x.scale+(convert?powers[x.unit]!:0));
  const diff=scaled(a)-scaled(f);
  let digits=diff, places=scale;
  while(places>0 && digits%10n===0n){ digits/=10n;places--; }
  if(digits>9007199254740991n||digits< -9007199254740991n)return invalid("Delta exceeds wire precision");
  const delta=Number(digits)/10**places;
  if(BigInt(delta.toFixed(places).replace(".",""))!==digits)return invalid("Delta cannot round trip");
  return {direction:diff===0n?"IN_LINE":diff>0n?"ABOVE_FORECAST":"BELOW_FORECAST",
    delta,unit:convert?"count":a.unit||null,comparable:true,
    note:a.unit==="%"?"Difference in percentage points":"Actual minus forecast in stated units",isDirectionalTradeSignal:false};
}
