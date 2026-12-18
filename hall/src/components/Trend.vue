<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {init,use,graphic,type ECharts} from 'echarts/core'
import {LineChart} from 'echarts/charts'
import {GridComponent} from 'echarts/components'
import {CanvasRenderer} from 'echarts/renderers'
import type {Sample} from '../dashboard'

use([GridComponent,LineChart,CanvasRenderer])
const el=ref<HTMLDivElement>()
const props=defineProps<{samples:Sample[]}>()
let chart:ECharts|undefined, observer:ResizeObserver
function render() {
  const data=props.samples
  chart?.setOption({
    animation:false, grid:{left:7,right:7,top:10,bottom:8},
    xAxis:{type:'time',show:false,boundaryGap:false},
    yAxis:{type:'value',show:false,scale:true},
    series:[{
      type:'line',data,step:'end',symbol:'circle',
      symbolSize:(_value:unknown,p:{dataIndex:number})=>p.dataIndex===data.length-1?9:0,
      itemStyle:{color:'#c45719',borderColor:'#fff',borderWidth:1},
      lineStyle:{color:'#c45719',width:2},
      areaStyle:{color:new graphic.LinearGradient(0,0,0,1,[
        {offset:0,color:'#edb483'},{offset:1,color:'#edb48314'}
      ])}
    }]
  })
}
onMounted(()=>{
  chart=init(el.value!,undefined,{devicePixelRatio:Math.min(devicePixelRatio,1.5)})
  render()
  observer=new ResizeObserver(()=>chart?.resize())
  observer.observe(el.value!)
})
watch(()=>props.samples,render)
onBeforeUnmount(()=>{observer.disconnect();chart?.dispose()})
</script>

<template>
  <div ref="el" class="chart" aria-label="本次连接采集的收绒净重趋势"></div>
</template>
