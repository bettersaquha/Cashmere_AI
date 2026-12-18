<script setup lang="ts">
import {ref,onMounted,onUnmounted} from 'vue'
import {ChevronDown, FileCheck2, ArrowLeft, RefreshCw} from 'lucide-vue-next'
import {ApiError,regionNames,request,showcase} from './api'

interface Summary {id:string; type:string; scope:string}
interface Item {
  display_code:string; style:string; finished_lot:string; round:number; version:number
  origin:{input_lots:number; declared:string[]; unknown_lots:number}
  steps:{stage:string; place:string; date:string; lot:string; source:string; description:string; parents?:string[]}[]
  reports:Summary[]
}
interface Report extends Summary {
  date:string; conclusion:string; round:number
  items:{name:string;standard:string;value:string;unit:string;passed:boolean}[]
}

const {token,preview}=defineProps<{token:string; preview?:boolean}>()
const path='/public/items/'+encodeURIComponent(token)
const region=new URLSearchParams(location.search).get('region')||''
const item=ref<Item>(), report=ref<Report>()
const error=ref(''), verification=ref(''), retry=ref(false), active=ref('')
let visit:{event_id:string;session:string;token:string;round:number;region?:string}|undefined
let busy=false
const id=()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16)).join('-')

function session(){
  const key='cashmere:'+token+':'+(Object.hasOwn(regionNames,region)?region:'unknown')
  try{
    const value=sessionStorage.getItem(key)||id()
    sessionStorage.setItem(key,value)
    return value
  }catch{return id()}
}

function eventId(round:number){
  // 重载和历史返回沿用当前历史条目的事件号，即使后端短时去重窗口已经结束。
  const navigation=performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming|undefined
  const saved=history.state?.cashmere
  if((navigation?.type==='reload'||navigation?.type==='back_forward') &&
      saved?.round===round && saved.token===token && saved.region===region && saved.eventId){
    return saved.eventId
  }
  const eventId=id()
  try{history.replaceState({...history.state,cashmere:{eventId,token,round,region}},'')}
  catch{ /* 浏览器限制历史写入时仍可查阅公开资料。 */ }
  return eventId
}

async function count(){
  const current=visit
  retry.value=false
  try { await request('/public/visits',undefined,current) }
  catch { if(visit===current)retry.value=true }
}

async function load(){
  error.value=''
  if(!/^(?:[GS]-\d{4}|XY-[A-Za-z0-9_-]{1,40}-\d{3})$/.test(token)){error.value='未找到衣物编号';return}
  try{
    item.value=await request<Item>(path)
    if(visit?.round!==item.value.round && !preview){
      visit={event_id:eventId(item.value.round),session:session(),token,round:item.value.round,
        ...(Object.hasOwn(regionNames,region)?{region}:{})}
      void count()
    }
  }catch(e){
    const status=e instanceof ApiError?e.status:0
    error.value=status===410?'溯源信息已暂停公开':status===404?'未找到衣物编号':'服务暂时不可用，状态待核实'
  }
}

async function verify(key:string, automatic=false){
  if(busy||!item.value)return
  busy=true
  active.value=key
  if(!automatic) report.value=undefined
  verification.value=''
  try{
    const result=await request<Report>(path+'/reports/'+encodeURIComponent(key))
    if(result.round!==item.value.round)throw new ApiError(409,'请重新查询')
    report.value=result
  }catch(e){
    report.value=undefined
    if(e instanceof ApiError && (e.status===410 || e.status===409)){
      active.value=''
      item.value=undefined
      retry.value=false
      if(e.status===409)visit=undefined
      error.value=e.status===409?'演示已重置，请重新查询':'溯源信息与报告已暂停公开'
    }else verification.value=e instanceof ApiError && e.status===404?'报告已撤回':'报告状态待核实，请重新查询'
  }finally{busy=false}
}

function recheck(){
  if(!document.hidden && report.value) void verify(report.value.id,true)
}
let timer:number
onMounted(()=>{
  void load()
  timer=window.setInterval(recheck,3000)
  document.addEventListener('visibilitychange',recheck)
  window.addEventListener('pageshow',recheck)
})
onUnmounted(()=>{
  clearInterval(timer)
  document.removeEventListener('visibilitychange',recheck)
  window.removeEventListener('pageshow',recheck)
})
</script>

<template>
  <main class="trace">
    <header><a :href="showcase?'../':'/'" aria-label="返回演示入口"><ArrowLeft/></a>芯元织造 <small>{{preview?'企业预览 · ':''}}模拟数据</small></header>
    <article v-if="item">
      <img class="garment" :src="showcase?'./oat.jpg':'/oat.jpg'" alt="羊绒衫示意图">
      <section>
        <div class="between"><h1>{{item.style}}</h1><small>公开版 V{{item.version}}</small></div>
        <div class="codes"><div><small>单件编号</small>{{item.display_code}}</div><div><small>成品批次</small>{{item.finished_lot}}</div></div>
        <h2>这件的来路</h2>
        <p v-if="!item.origin.input_lots">暂无原料投入与产区信息。</p>
        <p v-else>共投入 {{item.origin.input_lots}} 批原料，已声明产区为{{item.origin.declared.join('、')||'未知'}}。<strong v-if="item.origin.unknown_lots">{{item.origin.unknown_lots}} 批产区待核实。</strong></p>
        <details v-for="(step,i) in item.steps" :key="i">
          <summary><div>{{step.stage}}<small>{{step.place ? step.place+' · ' : ''}}{{step.lot}}</small></div><time>{{step.date}}</time><ChevronDown/></summary>
          <p>{{step.description}}<small v-if="step.source">记录来源 · {{step.source}}</small><small v-if="step.parents?.length">上游批次 · {{step.parents.join('、')}}</small></p>
        </details>
        <h2>质检报告</h2>
        <p v-if="!item.reports.length">暂无公开报告</p>
        <div v-for="r in item.reports" :key="r.id">
          <button data-report @click="verify(r.id)"><FileCheck2/><div>{{r.type}}<small>{{r.id}}</small></div>{{report?.id===r.id?'重新核验':'查看报告'}}</button>
          <div v-if="active===r.id" aria-live="polite">
            <p v-if="verification">{{verification}}</p>
            <template v-else-if="report">
              <p>样品范围 · {{report.scope}}<small>签发日期 · {{report.date}}</small></p>
              <div class="between measure" v-for="m in report.items" :key="m.name">
                <div>{{m.name}}<small>标准 · {{m.standard}}</small></div>
                <strong>{{m.value}} {{m.unit}} · {{m.passed?'通过':'未通过'}}</strong>
              </div>
              <p>模拟结论 · {{report.conclusion}}</p>
            </template>
            <p v-else>正在核实报告…</p>
          </div>
        </div>
        <p class="context">
          <a href="https://nmj.ordos.gov.cn/xxgk/fdzdgknr/jytabl/zxta/202606/t20260618_1802187.html" target="_blank" rel="noopener noreferrer">产业背景 · 鄂尔多斯市农牧局 ↗</a>
          <small>公开资料仅供了解当地产业，不作为该样衣的产地凭证。</small>
        </p>
        <small class="note">本页仅供演示，图片为示意图。模拟地区 · {{Object.hasOwn(regionNames,region)?regionNames[region]:'未知'}}</small>
        <button v-if="retry" data-retry-visit @click="count"><RefreshCw/>访问统计未同步，重试</button>
      </section>
    </article>
    <section v-else-if="error">
      <h1>{{error}}</h1>
      <p>请核对吊牌编号，或向购买门店出示吊牌联系售后。</p>
      <button @click="load">重新查询</button>
      <a :href="showcase?'../':'/'">{{showcase?'返回演示首页':'手动输入其他编号'}}</a>
    </section>
    <section v-else>正在查询…</section>
  </main>
</template>
