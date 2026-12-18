<script setup lang="ts">
import {computed} from 'vue'
import {dailyLabel,type Snapshot,type Region} from '../dashboard'
import {palette} from './map/sales'
import {description,scanText} from './map/atlas'
import Glyph from './Glyph.vue'
const props=defineProps<{data?:Snapshot;regions:Region[];scope:string;salesView:boolean}>()
const globalScans=computed(()=>!props.salesView&&props.scope==='world')
const ranking=computed(()=>globalScans.value?props.regions:props.regions.slice(0,4))
const shareRows=computed(()=>{
  if(!globalScans.value)return props.regions
  return [
    {code:'known',name:'市区已知',count:located.value},
    {code:'coarse',name:'仅省或国家',count:props.data?.coarse_scans??0},
    {code:'unknown',name:'地区未知',count:props.data?.unknown??0}
  ].sort((a,b)=>b.count-a.count)
})
const total=computed(()=>shareRows.value.reduce((sum,r)=>sum+r.count,0))
const pieces=computed(()=>{
  const list=shareRows.value.slice(0,4)
  if(shareRows.value.length>4)list.splice(3,1,{code:'other',name:'其他',count:total.value-list.slice(0,3).reduce((a,r)=>a+r.count,0)})
  let start=0
  return list.map((r,i)=>{
    const ratio=r.count/(total.value||1)*100,offset=start
    start+=ratio
    return {...r,offset,ratio,color:palette[i]}
  })
})
const units=computed(()=>props.salesView?'件':'次')
const kinds=[['shear','抓绒'],['purchase','收购'],['process','加工'],['finished','成衣']]
const batchMax=computed(()=>Math.max(1,...Object.values(props.data?.batches??{})))
const quality=computed(()=>{
  const q=props.data?.quality
  const pass=q?.pass??0,fail=q?.fail??0
  return {pass,fail,waiting:(q?.testing??0)+(q?.review??0),ratio:pass+fail?100*pass/(pass+fail):null}
})
const hourly=computed(()=>props.data?.hourly??[])
const max=computed(()=>Math.max(2,Math.ceil(Math.max(...hourly.value)/2)*2))
const day=computed(()=>props.data?.period_start?'本轮累计':props.data?.is_historical?props.data.business_day?.slice(5):'今日')
const hour=computed(()=>props.data?.period_start||props.data?.is_historical?23:props.data?(new Date(props.data.metrics_at).getUTCHours()+8)%24:0)
const points=computed(()=>hourly.value.slice(0,hour.value+1).map((n,i)=>({x:24+i*10.6,y:103-87*n/max.value,n,i})))
const line=computed(()=>points.value.map(p=>p.x+','+p.y).join(' '))
const interactions=computed(()=>[
  ['first',props.data?.activity?'累计首扫':'售后首扫',scanText(props.data?.first_scans),'件'],
  ['reply',props.data?.activity?dailyLabel(props.data)+'回访':'穿着回访',scanText(props.data?.activity?.feedback??props.data?.feedback),'次'],
  ['sale',props.data?.activity?'累计销量':'市区销量',props.data?.sales===null?'未接入':scanText(props.data?.sales),props.data?.sales==null?'':'件']
])
const located=computed(()=>props.data?.regions.reduce((a,b)=>a+(b.count??0),0)??0)
const rate=computed(()=>located.value/(props.data?.scans||1)*100)
</script>
<template>
  <section class="stack left">
    <article>
      <h2>{{salesView?'销量排行':globalScans?'扫码地区统计':'扫码量排行'}}<small>{{globalScans?'国家':salesView&&scope==='CN'?'省区':description(scope).replace('扫码量','')}} · {{units}}</small></h2>
      <div class="ranks" :class="{'country-ranks':globalScans}" v-if="ranking.length">
        <div v-for="(r,i) in ranking" :key="r.code">
          <span class="number">{{String(i+1).padStart(2,'0')}}</span><span class="region-name" :title="r.name">{{r.name}}</span>
          <b>{{scanText(r.count)}}</b>
          <div class="bar"><i :style="{width:r.count/(ranking[0].count||1)*100+'%'}"></i></div>
        </div>
      </div>
      <div v-else class="empty">暂无地区数据</div>
    </article>
    <article>
      <h2>扫码时段分布<small>{{day}} · 次</small></h2>
      <svg v-if="points.length" class="plot" viewBox="0 0 285 128" role="img" :aria-label="day+'各小时扫码次数（北京时间）'">
        <defs><linearGradient id="aqua" x2="0" y2="1"><stop stop-color="#10b7a3" stop-opacity=".44"/><stop offset="1" stop-color="#10b7a3" stop-opacity=".025"/></linearGradient></defs>
        <g v-for="(y,i) in [16,59.5,103]" :key="y">
          <line x1="24" x2="271" :y1="y" :y2="y" class="guide"/><text x="16" :y="y+4" text-anchor="end">{{max*(2-i)/2}}</text>
        </g>
        <text v-for="h in [0,6,12,18,23]" :key="h" :x="24+h*10.6" y="123" text-anchor="middle">{{('0'+h).slice(-2)}}时</text>
        <polygon :points="'24,103 '+line+' '+points.at(-1)!.x+',103'" fill="url(#aqua)"/>
        <polyline :points="line" fill="none" stroke="#069d91" stroke-width="2.2" stroke-linejoin="round"/>
        <g v-for="p in points" :key="p.i">
          <circle v-if="p.n||p.i===hour" :cx="p.x" :cy="p.y" r="3.4" stroke="white" stroke-width="1.4" fill="#079f93"/>
          <rect :x="p.x-5" y="4" width="10" height="104" fill="transparent"><title>{{p.i}} 时 · {{p.n}} 次</title></rect>
        </g>
      </svg>
      <div v-else class="empty">等待小时汇总</div>
    </article>
    <article>
      <h2>生产批次分布<small>本轮 · 批</small></h2>
      <div class="columns" v-if="data?.batches">
        <div v-for="[code,name] in kinds" :key="code">
          <div class="pillar" :style="{height:(data.batches[code]||0)/batchMax*76+'%'}"><b>{{data.batches[code]||0}}</b></div>
          <span>{{name}}</span>
        </div>
      </div>
      <div v-else class="empty">等待批次汇总</div>
    </article>
  </section>
  <section class="stack right">
    <article>
      <h2>{{salesView?'销量占比':'扫码量占比'}}<small>{{units}}</small></h2>
      <div class="share" v-if="total">
        <div class="donut">
          <svg viewBox="0 0 110 110" aria-hidden="true">
            <circle v-for="r in pieces" :key="r.code" cx="55" cy="55" r="45" transform="rotate(-90 55 55)" pathLength="100"
              fill="none" :stroke="r.color" stroke-width="14" :stroke-dasharray="Math.max(.01,r.ratio-(pieces.length>1 ? .55 : 0))+' 100'" :stroke-dashoffset="-r.offset"/>
          </svg>
          <div><b>{{scanText(total)}}</b>合计</div>
        </div>
        <div class="shares">
          <div v-for="r in pieces" :key="r.code">
            <i :style="{background:r.color}"></i><span :title="r.name">{{r.name}}</span><b>{{r.ratio.toFixed(1)}}%</b>
          </div>
        </div>
      </div>
      <div v-else class="empty">暂无地区数据</div>
    </article>
    <article>
      <h2>质量检验<small>本轮 · 项</small></h2>
      <div class="quality" v-if="data?.quality">
        <div class="gauge">
          <svg viewBox="0 0 200 110">
            <defs><linearGradient id="quality"><stop stop-color="#46c5b6"/><stop offset="1" stop-color="#058c87"/></linearGradient></defs>
            <path v-for="(c,i) in ['#dcece9','url(#quality)']" :key="i" d="M16 99 A84 84 0 0 1 184 99" :stroke="c" fill="none" stroke-width="15" stroke-linecap="round" pathLength="100" :stroke-dasharray="(i?quality.ratio??0:100)+' 101'"/>
            <path d="M31 99 A69 69 0 0 1 169 99" fill="none" stroke="#66a5a1" stroke-width="5" stroke-dasharray="1 6"/>
          </svg>
          <div><b>{{quality.ratio==null?'—':quality.ratio.toFixed(1)+'%'}}</b>合格率</div>
        </div>
        <div class="results"><span>合格 <b>{{quality.pass}}</b></span><span>不合格 <b>{{quality.fail}}</b></span><span>检验中 <b>{{quality.waiting}}</b></span></div>
      </div>
      <div v-else class="empty">等待质检汇总</div>
    </article>
    <article>
      <h2>扫码与回访<small>{{data?.activity?'北京时间':day}}</small></h2>
      <div class="visits">
        <div v-for="[icon,name,n,unit] in interactions" :key="icon">
          <Glyph :name="icon"/>{{name}}<b>{{n}}</b>{{unit}}
        </div>
        <div class="coverage"><span>市区已知 {{located}}</span><span>市区未知 {{(data?.unknown??0)+(data?.coarse_scans??0)}}</span></div>
        <div class="bar"><i :style="{width:rate+'%'}"></i></div>
      </div>
    </article>
  </section>
</template>
