import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as hall from '../src/dashboard.ts'
const updated_at='2026-12-16T15:59:54Z'
const tier=(code)=>({updated_at,scans:3,sales:2,rows:[{code,name:'地区',scans:3,sales:2}]})
const tick = {
  hierarchy:{districts:tier('150624'),cities:tier('150600'),provinces:tier('150000'),countries:tier('CN')},
  round: 1, seq: 5, dataset: 'demo', metrics_at: '2026-12-16T15:59:54Z',
  heat_at: updated_at, scans: 4, first_scans: 1, sales: 2, kg: '23.903',
  feedback: 0, unknown: 1, regions: [
    {code:'CN',name:'中国',count:1}, {code:'FR',name:'法国',count:2}
  ]
}
test('historical dates must agree across the map and headline, live history restarts on a date change',()=>{
  const past={...tick,business_day:'2026-12-15',is_historical:true,hierarchy:Object.fromEntries(
    Object.entries(tick.hierarchy).map(([key,row])=>[key,{...row,business_day:'2026-12-15'}]))}
  assert.equal(hall.isSnapshot(past),true)
  assert.equal(hall.isSnapshot({...past,business_day:'2026-12-14'}),false)
  assert.equal(hall.headline(past)[0][0],'当日扫码')
  assert.equal(hall.history([[Date.parse(updated_at)-2000,25]],{...tick,business_day:'2026-12-16'},past).length,1)
})
test('round totals keep a separate daily breakdown and consistent regional dates',()=>{
  const dates={period_start:'2026-12-16',business_day:'2026-12-17'}
  const sample={...tick,...dates,is_historical:false,feedback:7,
    hierarchy:Object.fromEntries(Object.entries(tick.hierarchy).map(([key,row])=>[key,{...row,...dates}])),
    activity:{business_day:dates.business_day,is_historical:false,feedback:1,kg:0,scans:1,sales:0}}
  assert.equal(hall.isSnapshot(sample),true)
  assert.equal(hall.isSnapshot({...sample,period_start:'2026-12-15'}),false)
  assert.deepEqual(hall.headline(sample)[0],['累计扫码',4,'次'])
  assert.deepEqual(hall.headline(sample)[4],['今日回访',1,'次'])
  assert.deepEqual(hall.headline(sample)[3],['累计收绒','23.903','kg'])
  sample.is_historical=true
  sample.activity.is_historical=true
  assert.equal(hall.headline(sample)[4][0],'12-17回访')
})
test('duplicate, stale and old-round events cannot overwrite newer totals', () => {
  for (const s of [{seq:5},{seq:4},{round:0,seq:100}]) {
    assert.equal(hall.action?.(tick, {...tick,...s}), 'ignore')
  }
})
test('gaps and resets require fetching absolute data, never replaying deltas', () => {
  assert.equal(hall.action?.(tick,{...tick,seq:7}), 'reload')
  assert.equal(hall.action?.(tick,{...tick,round:2,seq:1}), 'reload')
  assert.equal(hall.action?.(tick,{...tick,seq:6}), 'replace')
})
test('map excludes unknown or unlocated scans and ranks known countries only', () => {
  assert.deepEqual(hall.ranking?.([...tick.regions, {code:'ZZ',name:'未知',count:7}]),
    [tick.regions[1],tick.regions[0]])
  assert.deepEqual(hall.ranking?.([]), [])
})
test('reject incomplete, duplicated or mixed-version area summaries', () => {
  assert.equal(hall.heatTotal({...tick,coarse_scans:2}),6)
  const layer=tick.hierarchy.cities
  for(const cities of [null,{...layer,updated_at:'2026-12-16T15:59:48Z'},
      {...layer,rows:[]},{...layer,rows:[...layer.rows,...layer.rows]}]){
    assert.equal(hall.isSnapshot({...tick,hierarchy:{...tick.hierarchy,cities}}),false)
  }
  assert.equal(hall.isSnapshot({...tick,hierarchy:undefined}),false)
  assert.equal(hall.isSnapshot({...tick,sales:9835}),false)
})
test('missing, zero, negative and fractional metrics are distinguishable', () => {
  assert.equal(hall.format?.(undefined),'—')
  assert.equal(hall.format?.(0),'0')
  assert.equal(hall.format?.(null),'未接入')
  assert.equal(hall.format?.(-2),'-2')
  assert.equal(hall.format?.(tick.kg),'23.903')
})
test('never fabricate a trend or mix rounds or days in Beijing time', () => {
  const a = hall.history?.([],tick)
  assert.deepEqual(a,[[Date.parse(tick.metrics_at),23.903]])
  assert.deepEqual(hall.history(a,tick),a)
  const b = hall.history(a,{...tick,metrics_at:'2026-12-16T15:59:57Z',kg:25})
  assert.equal(b.length,2)
  for(const change of [{round:2},{metrics_at:'2026-12-16T16:00:00Z'}]){
    assert.equal(hall.history(b,{...tick,...change},tick).length,1)
  }
})
test('missing or malformed snapshots cannot replace the previous good result',()=>{
  assert.ok(hall.isSnapshot?.(tick))
  for(const s of [null,{}, {...tick,seq:null},{...tick,regions:[null]}, {...tick,kg:''},
      {...tick,metrics_at:null},{...tick,regions:[{...tick.regions[0],count:-1}]}]) {
    assert.equal(hall.isSnapshot(s),false)
  }
})
test('peak label follows the leading region and is absent for unmapped totals',()=>{
  assert.deepEqual(hall.peak?.(hall.ranking(tick.regions)), {name:'法国',count:2,anchor:[2,46]})
  assert.equal(hall.peak([]),undefined)
  assert.equal(hall.peak([{code:'ZZ',count:4,name:'未知'}]),undefined)
})
test('review count uses current feedback snapshot including zero and reset',()=>{
  assert.equal(hall.headline?.(tick)?.[4]?.[1],0)
  assert.deepEqual(hall.headline({...tick,feedback:3})[4],['今日回访',3,'次'])
  assert.equal(hall.headline({...tick,round:2,feedback:0})[4][1],0)
})
