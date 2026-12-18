<!--
  SPDX-License-Identifier: LicenseRef-Summer-Platform-Restriction-1.1
  Copyright (c) 2026 宋夏天Dazzle
  作者全平台ID：宋夏天Dazzle；公众号：送你整个夏天
  Source: https://github.com/songsummer920-dazzle/three-scope-map-skill
-->
<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,shallowRef,watch,nextTick} from 'vue'
import {createMap} from './world'
import {loadLayer} from './layers'
import {pins} from './sales'
import {layout,type Label} from './labels'
import {children,clamp,description,explain,home,level,move,names,parent,scanText,target,title,trail,
  type Camera,type Position} from './atlas'
import type {Region} from '../../dashboard'

const props=defineProps<{regions:Region[];status:string;ready:boolean;sales:boolean}>()
const scope=defineModel<string>('scope',{required:true})
const inset=ref('')
const dots=computed(()=>new Map(props.regions.map((row,i)=>[row.code,pins[i%pins.length]])))
const world=computed(()=>scope.value==='world')
const path=computed(()=>trail(scope.value))
const counts=computed(()=>new Map(props.regions.map(r=>[r.code,r.count])))
const nextAreas=computed(()=>children.get(scope.value)??[])
const canvas=ref<HTMLCanvasElement>(),stage=ref<HTMLDivElement>()
const busy=ref(true),error=ref(''),zoom=ref(1)
const labels=shallowRef<Label[]>([])
const hint=shallowRef<{code:string;left:number;top:number}>()
const views=new Map<string,Camera>()
let map:ReturnType<typeof createMap>|undefined
let controller:AbortController|undefined,observer:ResizeObserver|undefined
let frame=0,hoverFrame=0,view=home(),loaded='',destroyed=false
const pointers=new Map<number,Position>()
let start:Position|undefined,dragged=false
const dragging=ref(false)
const distance=(a:Position,b:Position)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const point=(e:MouseEvent):Position=>{
  const rect=stage.value!.getBoundingClientRect()
  return [e.clientX-rect.left,e.clientY-rect.top]
}
const normalized=([x,y]:Position):Position=>[x/stage.value!.clientWidth-.5,y/stage.value!.clientHeight-.5]
const center=([a,b]:Position[]):Position=>b?[(a[0]+b[0])/2,(a[1]+b[1])/2]:a
function redraw(){
  if(frame||destroyed)return
  frame=requestAnimationFrame(()=>{
    frame=0
    if(!map||!stage.value||loaded!==scope.value)return
    const marks=map.draw(view)
    labels.value=layout(marks,counts.value,stage.value.clientWidth,stage.value.clientHeight,world.value,view.zoom,props.sales)
    zoom.value=view.zoom
  })
}
function clear(){
  cancelAnimationFrame(hoverFrame)
  if(hint.value)map?.highlight()
  hint.value=undefined
}
function change(next:Camera){
  clear()
  view=next
  redraw()
}
function scale(factor:number,at:Position=[0,0]){
  change(move(view,factor,at))
}
function wheel(e:WheelEvent){
  const step=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?200:1)
  scale(Math.exp(clamp(-step*.0018,-.55,.55)),normalized(point(e)))
}
function hit([x,y]:Position){
  return labels.value.find(l=>x>=l.left&&x<=l.left+l.width&&y>=l.top&&y<=l.top+l.height)?.code??map?.pick(x,y)
}
function show(code:string|undefined,[x,y]:Position){
  if(!code||!stage.value)return clear()
  const {clientWidth:w,clientHeight:h}=stage.value
  const left=clamp(x+16,6,w-238)
  const top=y>h-142?Math.max(6,y-136):y+14
  hint.value={code,left,top}
  map?.highlight(code)
}
function down(e:PointerEvent){
  if(e.button!==0||busy.value||error.value||pointers.size>=2)return
  clear()
  stage.value!.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId,point(e))
  dragged=pointers.size>1
  start=point(e)
}
function motion(e:PointerEvent){
  const p=point(e)
  if(!pointers.has(e.pointerId)){
    if(!pointers.size&&!busy.value&&!error.value&&e.pointerType!=='touch'){
      cancelAnimationFrame(hoverFrame)
      hoverFrame=requestAnimationFrame(()=>show(hit(p),p))
    }
    return
  }
  if(!dragged&&start&&distance(start,p)<5)return
  dragged=dragging.value=true
  const prev=[...pointers.values()]
  pointers.set(e.pointerId,p)
  const next=[...pointers.values()]
  const a=normalized(center(prev)),b=normalized(center(next))
  const ratio=next.length===2?distance(next[0],next[1])/Math.max(1,distance(prev[0],prev[1])):1
  change(move(view,ratio,a,[b[0]-a[0],b[1]-a[1]]))
}
function up(e:PointerEvent){
  if(!pointers.delete(e.pointerId))return
  if(!pointers.size)dragging.value=false
  if(e.type!=='pointerup'||dragged||pointers.size||!start||distance(start,point(e))>=5)return
  const p=point(e),code=hit(p)
  const next=code&&target(scope.value,code)
  if(next)go(next)
  else show(code,p)
}
function go(code:string){
  if(scope.value!==code&&names[code])scope.value=code
}
function choose(e:Event){
  const select=e.target as HTMLSelectElement
  go(select.value)
  select.value=''
}
function labelKey(l:Label){
  const next=target(scope.value,l.code)
  if(next)go(next)
  else show(l.code,[l.left+l.width/2,l.top+l.height/2])
}
const source=computed(()=>labels.value.find(l=>l.code==='150000'))
function track(to:Label){
  const from=source.value!
  const bend=Math.min(70,Math.hypot(to.x-from.x,to.y-from.y)*.28)
  return 'M'+from.x+' '+from.y+' Q'+((from.x+to.x)/2)+' '+((from.y+to.y)/2-bend)+' '+to.x+' '+to.y
}
const message=computed(()=>{
  if(!props.ready)return props.status==='retry'?'地区数据连接失败，正在重试':'正在连接地区数据'
  if(!props.regions.length)return props.sales?'暂无市区销量':'暂无数据'
  return ''
})
async function load(){
  const key=scope.value
  controller?.abort()
  controller=new AbortController()
  const {signal}=controller
  clear()
  pointers.clear();dragging.value=false
  if(loaded)views.set(loaded,view)
  loaded='';labels.value=[];busy.value=true;error.value=''
  try{
    if(!map){
      try{ map=createMap(canvas.value!,redraw) }
      catch{ throw Error('无法启动 WebGL 2，请检查浏览器图形加速') }
    }
    const data=await loadLayer(key,signal,props.sales)
    if(signal.aborted)return
    map.layer(data,key==='world',props.sales)
    inset.value=data.inset??''
    loaded=key
    view=views.get(key)??home()
    await nextTick()
    if(signal.aborted)return
    map.update(props.regions)
    redraw()
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
      canvas.value!.animate([{opacity:.25,transform:'scale(.965)'},{opacity:1,transform:'scale(1)'}],
        {duration:280,easing:'ease-out'})
    }
  }catch(err){
    if(!signal.aborted)error.value=err instanceof Error?err.message:'地图不可用'
  }finally{if(!signal.aborted)busy.value=false}
}
watch([scope,()=>props.sales],load)
watch(()=>props.regions,(rows,prev)=>{
  if(rows.length===prev.length&&rows.every((r,i)=>r.code===prev[i].code&&r.count===prev[i].count))return
  if(loaded===scope.value){map?.update(rows);redraw()}
})
onMounted(()=>{
  observer=new ResizeObserver(()=>{clear();redraw()})
  observer.observe(stage.value!)
  void load()
})
onBeforeUnmount(()=>{
  destroyed=true
  observer?.disconnect()
  controller?.abort()
  cancelAnimationFrame(frame);cancelAnimationFrame(hoverFrame)
  map?.dispose()
})
</script>
<template>
  <div class="map-body" :class="{world,distribution:sales}">
    <div class="map-stage" ref="stage" :class="{dragging,canDrill:hint&&target(scope,hint.code)}"
        @pointerdown="down" @pointermove="motion" @pointerup="up" @pointercancel="up"
        @lostpointercapture="up" @pointerleave="$event.pointerType!=='touch'&&clear()" @wheel.prevent="wheel" @keydown.esc="clear">
      <canvas ref="canvas" role="img" :aria-label="names[scope]+(sales?'销量分布':'扫码热力图，'+description(scope))"
        :class="{hidden:busy||error}" @webglcontextlost.prevent="error='图形连接中断，等待恢复'" @webglcontextrestored="load"></canvas>
      <svg v-if="world" class="leaders pin-stems" width="100%" height="100%" aria-hidden="true">
        <g v-for="l in labels" :key="l.code">
          <line :x1="l.left+l.width/2" :y1="l.top+l.height+6" :x2="l.x" :y2="l.y"/>
          <circle :cx="l.x" :cy="l.y" r="2.5"/>
        </g>
      </svg>
      <svg v-else class="leaders" width="100%" height="100%" aria-hidden="true">
        <g v-if="sales&&source">
          <template v-for="l in labels" :key="l.code">
            <g v-if="l.code!==source.code">
              <path class="route" :d="track(l)"/>
              <path class="flow" :d="track(l)"/>
            </g>
          </template>
        </g>
        <template v-for="l in labels" :key="l.code">
          <g v-if="l.count!=null&&!l.compact" :style="{color:sales?dots.get(l.code):'#ff9635'}">
            <line :x1="l.x" :y1="l.y" :x2="l.endX" :y2="l.endY"/>
            <ellipse :cx="l.x" :cy="l.y" rx="13" ry="8" class="halo"/>
            <ellipse :cx="l.x" :cy="l.y" rx="8" ry="5" class="halo"/>
            <circle :cx="l.x" :cy="l.y" r="4.6"/>
          </g>
        </template>
      </svg>
      <button v-for="l in labels" :key="l.code" class="geo-label" :data-code="l.code"
        :aria-label="names[l.code]+'，'+scanText(l.count)" :class="{compact:l.compact,plain:l.plain,pin:world}"
        :style="{left:l.left+'px',top:l.top+'px',width:l.width+'px',height:l.height+'px','--dot':dots.get(l.code)}"
        @click="($event.detail===0)&&labelKey(l)" @focus="show(l.code,[l.left,l.top])" @blur="clear">
        <template v-if="world">{{scanText(l.count)}}</template>
        <template v-else-if="sales"><span>{{names[l.code]}}</span><b>{{scanText(l.count)}} <small>件</small></b></template>
        <template v-else-if="l.compact">•</template>
        <template v-else>{{names[l.code]}}<b v-if="l.count!=null">{{scanText(l.count)}}</b></template>
      </button>
      <div v-if="hint&&!error" class="geo-tip" role="tooltip" :style="{left:hint.left+'px',top:hint.top+'px'}">
        <div v-if="!world">{{names[hint.code]}} <span>{{title[level(hint.code)]}}</span></div>
        <b>{{sales?'销量':'扫码量'}}　{{scanText(counts.get(hint.code))}}{{counts.has(hint.code)?sales?' 件':' 次':''}}</b>
        <div>{{sales?(world?'按省级销量汇总':scope==='CN'?'按市级销量汇总':explain(scope,hint.code).replace('扫码','销售')):explain(scope,hint.code)}}</div>
        <div v-if="target(scope,hint.code)">{{world?'点击进入中国地图':'点击进入'+names[target(scope,hint.code)!]}}</div>
      </div>
    </div>
    <div v-if="busy||error" class="map-status" role="status">
      {{error||'正在加载'+names[scope]+'地图…'}}
      <button v-if="error" @click="load">重试</button>
    </div>
    <template v-else>
      <div class="geo-toolbar" v-if="scope!=='CN'&&!world">
        <nav aria-label="地图层级">
          <template v-for="(code,i) in path" :key="code">
            <span v-if="i" aria-hidden="true">›</span>
            <button :aria-current="code===scope?'location':undefined" @click="go(code)">{{names[code]}}</button>
          </template>
        </nav>
        <button class="back" @click="go(parent(scope))">← 返回上一级</button>
      </div>
      <div v-if="inset" class="islands">
        <svg viewBox="0 0 84 88" aria-label="南海诸岛"><path :d="inset"/></svg>
        南海诸岛
      </div>
      <div class="geo-controls">
        <button aria-label="放大" title="放大" :disabled="zoom>=12" @click="scale(1.35)">+</button>
        <output>{{Math.round(zoom * 100)}}%</output>
        <button aria-label="缩小" title="缩小" :disabled="zoom<=.75" @click="scale(1/1.35)">−</button>
        <button aria-label="重置视图" title="重置视图" @click="change(home())">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path d="M4 4v6h6M4 10a8 8 0 1 1 1 7"/>
          </svg>
        </button>
      </div>
      <div class="geo-foot">
        <select v-if="nextAreas.length" aria-label="选择下级地区" @change="choose">
          <option value="">{{scope==='CN'?'选择省区市':level(scope)==='city'?'选择区旗县':'选择地市'}}</option>
          <option v-for="code in nextAreas" :key="code" :value="code">{{names[code]}}</option>
        </select>
        <div v-if="!sales" class="legend">{{description(scope)}} <span v-if="message">{{message}}</span><template v-else>低<i></i>高</template></div>
        <span v-else>{{message||(world?'国家销量 · 件':scope==='CN'?'省区销量 · 件':description(scope).replace('扫码量','销量')+' · 件')}}</span>
      </div>
    </template>
  </div>
</template>
