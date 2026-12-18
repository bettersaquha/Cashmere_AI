<script setup lang="ts">
import {ref, computed} from 'vue'
import { ArrowUpRight, ScanLine, Monitor, PanelsTopLeft } from 'lucide-vue-next'
import Trace from './Trace.vue'
import Ops from './Ops.vue'
import {regions,screenUrl,showcase} from './api'

const item=new URLSearchParams(location.search).get('item')
const path=showcase?(item?'/preview/'+item:'/ops'):location.pathname.replace(/\/$/,'')
const region=ref('')
const token=ref('G-0286')
const link=computed(()=>'/t/'+encodeURIComponent(token.value.trim().replace(/^[gs]-/,prefix=>prefix.toUpperCase()))+(region.value?'?region='+region.value:''))
if(path==='/screen') location.replace(screenUrl)
</script>
<template>
  <Ops v-if="path==='/ops'" />
  <Trace v-else-if="path.startsWith('/preview/')" :token="path.slice(9)" preview />
  <Trace v-else-if="path" :token="path.startsWith('/t/')?path.slice(3):''" />
  <main v-else class="home">
    <div class="hero"></div>
    <section>
      <div class="brand"><img src="/brand.svg" alt=""><div>芯元织造<small>XINYUAN CASHMERE</small></div></div>
      <h1>羊绒溯源</h1>
      <p>本地联动演示 · 批次与检测数据均为模拟</p>
      <form @submit.prevent="($event.target as HTMLFormElement).querySelector('a')?.click()">
        <div class="fields">
          <label>单件编号<input v-model="token" list="items" maxlength="47"></label>
          <datalist id="items"><option>G-0286</option><option>G-0287</option><option>G-0321</option><option>G-0517</option><option>S-0168</option><option>G-0635</option></datalist>
          <label>模拟地区<select v-model="region"><option value="">未知</option><option v-for="(name,id) in regions" :value="id" :key="id">{{name}}</option></select></label>
        </div>
        <a :href="link"><ScanLine/>扫码查询 <ArrowUpRight/></a>
      </form>
      <a href="/ops"><PanelsTopLeft/>企业管理 <ArrowUpRight/></a>
      <a :href="screenUrl"><Monitor/>大厅看板 <ArrowUpRight/></a>
    </section>
  </main>
</template>
