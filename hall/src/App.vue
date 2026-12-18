<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {useDashboard} from './feed'
import {format,dayLabel,dailyLabel} from './dashboard'
import {mapRows,scanText} from './components/map/atlas'
import WorldMap from './components/map/WorldMap.vue'
import Glyph from './components/Glyph.vue'
import Weather from './components/Weather.vue'
import Panels from './components/Panels.vue'
import Landscape from './components/Landscape.vue'

const {latest:s,status}=useDashboard()
const showcase=import.meta.env.MODE==='pages'
const scope=ref('CN')
const metric=ref<'sales'|'scan'>('sales')
const isSales=computed(()=>metric.value==='sales')
const tab=computed(()=>scope.value==='world'?'world':isSales.value?'sales':'scan')
const tabs=[['sales','销售分布'],['scan','扫码热区'],['world','全球视图']] as const
function open(key:typeof tabs[number][0]){
  if(key==='world'){scope.value='world';return}
  scope.value='CN';metric.value=key
}
const regions=computed(()=>mapRows(scope.value,s.value?.hierarchy,isSales.value))
const clock=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
const date=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'})
const now=ref(Date.now())
const state=computed(()=>{
  if(status.value==='retry')return '断线重连中'
  if(!s.value)return '连接中'
  if(showcase)return '演示快照'
  if(now.value-Date.parse(s.value.metrics_at)>6000)return '汇总延迟'
  return '实时'
})
const metrics=computed(()=>[
  {icon:'bag',name:dayLabel(s.value)+'全球销量',value:format(s.value?.sales),daily:s.value?.activity?.sales,unit:'件'},
  {icon:'scan',name:dayLabel(s.value)+'扫码',value:s.value?scanText(s.value.scans):'—',daily:s.value?.activity?.scans,unit:'次'},
  {icon:'wool',name:dayLabel(s.value)+'收绒',value:format(s.value?.kg),daily:s.value?.activity?.kg,unit:'kg'}
])
const full=ref(false)
const onFull=()=>full.value=!!document.fullscreenElement
const toggle=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
let timer:number
onMounted(()=>{timer=window.setInterval(()=>now.value=Date.now(),1000);document.addEventListener('fullscreenchange',onFull)})
onBeforeUnmount(()=>{window.clearInterval(timer);document.removeEventListener('fullscreenchange',onFull)})
</script>
<template>
  <main>
    <Landscape/>
    <header>
      <h1><img src="/brand.svg?v=teal" alt="">芯元织造 <span>羊绒溯源看板</span></h1>
      <nav class="tabs" aria-label="数据分类">
        <button v-for="[key,text] in tabs" :key="key" :aria-pressed="key===tab" @click="open(key)">
          <Glyph :name="key"/>{{text}}
        </button>
      </nav>
      <div class="head-info"><Weather v-if="!showcase"/><time>{{date.format(now).replaceAll('/','.')}} <b>{{clock.format(now)}}</b></time>
        <button @click="toggle" :aria-label="full?'退出全屏':'全屏'" :title="full?'退出全屏':'全屏'"><Glyph :name="full?'exit':'full'"/></button>
      </div>
    </header>
    <div class="board">
      <section class="center">
        <div class="metrics">
          <div v-for="m in metrics" :key="m.name">
            <Glyph :name="m.icon"/><div><span>{{m.name}}</span><div><strong>{{m.value}}</strong> {{m.unit}}</div>
              <small v-if="m.daily!==undefined">{{dailyLabel(s)}} {{format(m.daily)}} {{m.unit}}</small>
            </div>
          </div>
        </div>
        <div class="stat-day">
          <span v-if="s?.period_start">本轮累计 <time>{{s.period_start}} 至 {{s.business_day}}</time></span>
          <span v-else-if="s?.business_day">{{s.is_historical?'最近业务日':'统计日'}} <time>{{s.business_day}}</time></span>
          <div v-if="scope==='world'" class="global-mode"><button :aria-pressed="isSales" @click="metric='sales'">销量</button><button :aria-pressed="!isSales" @click="metric='scan'">扫码量</button></div>
        </div>
        <WorldMap v-model:scope="scope" :sales="isSales" :regions="regions" :status="status" :ready="!!s"/>
        <div class="signature">鄂尔多斯，温暖全世界</div>
      </section>
      <Panels :data="s" :regions="regions" :scope="scope" :sales-view="isSales"/>
    </div>
    <footer>
      <span :class="{warning:state!=='实时'}"><i></i>模拟数据 · {{state==='实时' && s?.is_historical?'历史回看':state}}</span>
      <span>仅计市区已归属销量　·　{{showcase?'快照时间':'每 2 秒更新'}}　·　{{s?clock.format(Date.parse(s.metrics_at)):'等待汇总'}}</span>
      <span><template v-if="!showcase">天气 <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>　 </template>地形 NASA / GEBCO</span>
    </footer>
  </main>
</template>
