import geo from '../../shared/geography.json' with {type:'json'}
export interface Region { code:string; name:string; count:number }
export type HeatRow=Omit<Region,'count'> & {count:number|null}
export interface AreaTotal {code:string;name:string;parent_code:string|null;scans:number;sales:number}
export type Hierarchy=Record<'districts'|'cities'|'provinces'|'countries',{
  updated_at:string;business_day:string;period_start?:string;basis:string;sales:number;scans:number;rows:AreaTotal[]
}>
export interface Snapshot {
  hierarchy?:Hierarchy;coarse_scans?:number;unlocated_sales?:number
  business_day?:string;period_start?:string;is_historical?:boolean
  activity?:{business_day:string;is_historical:boolean;feedback:number;kg:number;sales:number;scans:number}
  hourly?:number[];batches?:Record<string,number>;quality?:Record<string,number>
  round:number; seq:number; dataset:'demo'
  scans:number; first_scans:number; sales:number|null; kg:number|string
  feedback:number; unknown:number; regions:HeatRow[]; divisions?:HeatRow[]
  metrics_at:string; heat_at:string
}
export type Sample = [number, number]
export const dayLabel=(s?:Snapshot)=>s?.period_start?'累计':s?.is_historical?'当日':'今日'
export function dailyLabel(s?:Snapshot){
  return s?.activity?.is_historical?s.activity.business_day.slice(5):'今日'
}
export function headline(s?:Snapshot){
  return [
    [dayLabel(s)+'扫码',s?.scans,'次'],
    ['已售首扫',s?.first_scans,'件'],
    ['市区销量',s?.sales,'件'],
    [dayLabel(s)+'收绒',s?.kg,'kg'],
    [(s?.activity?dailyLabel(s):dayLabel(s))+'回访',s?.activity?.feedback??s?.feedback,'次']
  ] as const
}

export function action(prev:Snapshot, next:Snapshot) {
  if (next.round < prev.round || (next.round === prev.round && next.seq <= prev.seq)) return 'ignore'
  if (next.round !== prev.round || next.seq !== prev.seq + 1) return 'reload'
  return 'replace'
}

// Supported country-level aggregates. Never infer a city or assign an unknown to a default location.
// Label anchors for the country polygons, never device or scan coordinates.
const anchors: Record<string,[number,number]> = {
  CN:[105,35], JP:[138,36], US:[-99,39], FR:[2,46], GB:[-2,54], DE:[10,51], AU:[134,-25]
}
export const countries = Object.keys(geo.countries)
export function peak(rows:Region[]){
  const first=rows[0]
  if (!first || !Object.hasOwn(anchors,first.code)) return
  return {name:first.name,count:first.count,anchor:anchors[first.code]}
}
export function ranking(regions:HeatRow[]) {
  return regions.filter((r):r is Region=>countries.includes(r.code) && r.count!=null && r.count>0).sort((a,b)=>b.count-a.count)
}
export function heatTotal(s:Snapshot) {
  return s.regions.reduce((sum,r)=>sum+(r.count??0),s.unknown+(s.coarse_scans??0))
}
const number = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:3})
export function format(value?:number|string|null) {
  return value === undefined ? '—' : value === null ? '未接入' : number.format(Number(value))
}
export const beijingDay = (ms:number) => Math.floor((ms + 8*3600000)/86400000)
export function history(samples:Sample[], next:Snapshot, prev?:Snapshot):Sample[] {
  const time = Date.parse(next.metrics_at)
  const last = samples.at(-1)
  const point:Sample = [time,Number(next.kg)]
  if (!last || (prev && (prev.round !== next.round || prev.business_day !== next.business_day)) || beijingDay(last[0]) !== beijingDay(time)) return [point]
  if (last[0] >= time) return samples
  return [...samples.slice(-59),point]
}

export function isSnapshot(value:unknown): value is Snapshot {
  if (!value || typeof value !== 'object') return false
  const s = value as Snapshot
  const count = (n:number)=>Number.isSafeInteger(n) && n>=0
  const rows=(list:HeatRow[])=>Array.isArray(list) && list.every(r=>!!r && typeof r.name==='string'
      && typeof r.code==='string' && (r.count===null || count(r.count)))
  if(!s.hierarchy || s.metrics_at!==s.heat_at || !count(s.coarse_scans??0) || !count(s.unlocated_sales??0))return false
  if(s.is_historical && !s.business_day)return false
  if(!!s.period_start!==!!s.activity)return false
  if(s.activity && (!s.business_day || !s.period_start || s.period_start>=s.business_day ||
    s.activity.business_day!==s.business_day || s.activity.is_historical!==s.is_historical ||
    ![s.activity.feedback,s.activity.sales,s.activity.scans].every(count) || !Number.isFinite(s.activity.kg)))return false
  for(const key of ['districts','cities','provinces','countries'] as const){
    const layer=s.hierarchy[key]
    if(!layer||!Array.isArray(layer.rows)||!count(layer.sales)||!count(layer.scans)
       ||(s.business_day && layer.business_day!==s.business_day) || layer.period_start!==s.period_start
       ||Date.parse(layer.updated_at)!==Date.parse(s.metrics_at))return false
    const codes=new Set<string>()
    let sales=0,scans=0
    for(const r of layer.rows){
      if(!r||typeof r.code!=='string'||typeof r.name!=='string'||codes.has(r.code)
        ||!count(r.sales)||!count(r.scans))return false
      codes.add(r.code)
      sales+=r.sales
      scans+=r.scans
    }
    if(layer.sales!==sales||layer.scans!==scans)return false
    if(key!=='districts' && (layer.sales!==s.sales||layer.scans+(s.coarse_scans??0)+s.unknown!==s.scans))return false
  }
  return s.dataset==='demo' && [s.round,s.seq,s.scans,s.first_scans,s.feedback,s.unknown].every(count)
    && (s.sales===null || Number.isSafeInteger(s.sales))
    && (Number.isFinite(s.kg) || typeof s.kg==='string' && /^-?\d+(\.\d+)?$/.test(s.kg))
    && [s.metrics_at,s.heat_at].every(t=>typeof t==='string' && Number.isFinite(Date.parse(t)))
    && rows(s.regions) && (s.divisions===undefined || rows(s.divisions))
}
