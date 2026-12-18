<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount} from 'vue'
import Glyph from './Glyph.vue'
// Fixed demonstration city. No device position is requested.
const temp=ref<number>(),condition=ref(''),at=ref('')
const controller=new AbortController()
let timer:number
async function update(){
  try{
    const res=await fetch('https://api.open-meteo.com/v1/forecast?latitude=39.608&longitude=109.781&current=temperature_2m,weather_code&timezone=Asia%2FShanghai',
      {signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]),referrerPolicy:'no-referrer'})
    if(!res.ok)throw Error()
    const {current}=await res.json()
    const code=current.weather_code
    if(!Number.isFinite(code)||!Number.isFinite(current.temperature_2m))throw Error()
    temp.value=Math.round(current.temperature_2m)
    condition.value=code<=1?'晴':code===2?'多云':code===3?'阴':code<=48?'雾':
      (code>=71&&code<=77)||code===85||code===86?'雪':code>=95?'雷雨':'雨'
    at.value=current.time.slice(11)
  }catch{temp.value=undefined;condition.value='天气暂缺'}
}
onMounted(()=>{void update();timer=window.setInterval(update,900000)})
onBeforeUnmount(()=>{controller.abort();window.clearInterval(timer)})
</script>
<template>
  <a class="weather" target="_blank" rel="noopener noreferrer" href="https://open-meteo.com/" :title="'鄂尔多斯 · Open-Meteo '+at">
    <Glyph :name="condition==='晴'?'sun':'cloud'"/>鄂尔多斯 {{condition}} <span v-if="temp!=null">{{temp}}°C</span>
  </a>
</template>
