<script setup lang="ts">
import {onMounted,onUnmounted,ref,watch} from 'vue'
import {init,use,graphic,type ECharts} from 'echarts/core'
import {SVGRenderer} from 'echarts/renderers'
import {LineChart} from 'echarts/charts'
import {TooltipComponent,GridComponent} from 'echarts/components'
import {clock,type Sample} from './ops'
use([SVGRenderer,LineChart,TooltipComponent,GridComponent])
const props=defineProps<{samples:Sample[];past?:Sample}>()
const plot=ref<HTMLDivElement>()
let chart:ECharts, observer:ResizeObserver
function render(){
  const {samples,past}=props
  const scans=past?past.hourly??[]:samples.map(s=>s.scans)
  const first=past?past.hourly_first_scans??[]:samples.map(s=>s.first_scans)
  const times=past?scans.map((_,h)=>String(h).padStart(2,'0')+':00'):samples.map(s=>clock(s.metrics_at))
  chart.setOption({
    animation:false,
    grid:{left:Math.max(32,16+8*String(Math.max(0,...scans)).length),right:32,bottom:28,top:16},
    tooltip:{trigger:'axis',confine:true},
    color:['#2569c5','#53677e'],
    xAxis:{type:'category',data:times,boundaryGap:false,
      axisLine:{show:false},axisTick:{show:false},axisLabel:{color:'#607084',hideOverlap:true,margin:12}},
    yAxis:{type:'value',minInterval:1,axisLabel:{color:'#607084'},splitLine:{lineStyle:{color:'#dce3eb',type:'dashed'}}},
    series:[
      {name:'有效扫码量',type:'line',symbolSize:6,showSymbol:times.length<12,lineStyle:{width:2.5},
       areaStyle:{color:new graphic.LinearGradient(0,0,0,1,[{offset:0,color:'#d9eaff'},{offset:1,color:'#ffffff'}])},
       data:scans},
      {name:'售后首扫量',type:'line',symbol:'rect',symbolSize:6,showSymbol:times.length===1,lineStyle:{type:'dashed',width:2},data:first}
    ]
  })
}
onMounted(()=>{
  chart=init(plot.value!,undefined,{renderer:'svg'})
  render()
  observer=new ResizeObserver(()=>chart.resize())
  observer.observe(plot.value!)
})
watch(()=>[props.samples,props.past],render)
onUnmounted(()=>{observer.disconnect();chart.dispose()})
</script>
<template><div ref="plot" class="plot" aria-label="有效扫码量与售后首扫量"/></template>
