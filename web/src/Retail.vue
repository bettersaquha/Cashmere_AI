<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {saleAreas,regionNames} from './api'
import type {RetailData,StockItem,Overview,useOverview} from './ops'

const props=defineProps<{
  retail:RetailData
  publications:Overview['publications']
  act:ReturnType<typeof useOverview>['act']
}>()
const emit=defineEmits<{notice:[text:string];trace:[lot:string]}>()
const tabs=['单件库存','交接单','销售与退货','单件流水','门店管理'] as const
const tab=ref<typeof tabs[number]>('单件库存')
const states={warehouse:'在仓',transit:'在途',available:'门店可售',suspended:'暂停销售',sold:'已售',returned:'退货待验',isolated:'已隔离'}
const orderStates={sent:'在途',received:'已签收',cancelled:'已撤销'}
const actions:Record<string,string>={ship:'发货',receive:'签收',cancel:'撤销发货',sell:'销售',return:'退货',restock:'重新入库',isolate:'隔离单件'}
const code=ref(''),store=ref(''),state=ref(''),operator=ref(''),date=ref('')
const destination=ref<number|''>(''),checked=ref<string[]>([])
const storeName=ref(''),region=ref('')
const areas=computed(()=>saleAreas.filter(a=>a.code.startsWith(region.value)||a.name.includes(region.value)).slice(0,30))
const match=(...fields:(string|null)[])=>fields.join(' ').toLowerCase().includes(code.value.toLowerCase())
const byToken=computed(()=>new Map(props.retail.items.map(i=>[i.token,i])))
const publication=computed(()=>new Map(props.publications.map(p=>[p.token,p.status])))
function stockState(i:StockItem){
  return i.state==='available' && i.sellable===false?'suspended':i.state
}
const stock=computed(()=>props.retail.items.filter(i=>
  (!store.value||i.store===store.value)&&(!state.value||stockState(i)===state.value)&&
  (tab.value!=='销售与退货'||['sold','returned','isolated'].includes(i.state))&&match(i.token,i.lot,i.order,i.style)))
const orders=computed(()=>props.retail.orders.filter(o=>
  (!store.value||o.store===store.value)&&(!state.value||o.status===state.value)&&match(o.code,...o.items)))
const time=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium'})
const history=computed(()=>props.retail.history.map(h=>({...h,at:time.format(new Date(h.at))})).filter(h=>
  (!store.value||h.store===store.value)&&(!state.value||h.action===state.value)&&h.operator.includes(operator.value)&&
  h.at.startsWith(date.value)&&match(h.token,h.order,byToken.value.get(h.token)?.lot||'')))
const counts=computed(()=>props.retail.stores.map(s=>{
  const stock=props.retail.items.filter(i=>i.store_id===s.id)
  const count=(state:string)=>stock.filter(i=>stockState(i)===state).length
  return {...s,transit:count('transit'),available:count('available'),sold:count('sold'),returned:count('returned')}
}))
const choices=computed(()=>tab.value==='交接单'?orderStates:tab.value==='单件流水'?actions:
  tab.value==='销售与退货'?{sold:states.sold,returned:states.returned,isolated:states.isolated}:states)
const shippable=computed(()=>new Set(stock.value.filter(i=>i.state==='warehouse'&&publication.value.get(i.token)==='published').map(i=>i.token)))
watch(shippable,available=>{checked.value=checked.value.filter(token=>available.has(token))})
function clearFilters(){
  code.value=store.value=state.value=operator.value=date.value=''
}
watch(tab,()=>{clearFilters();checked.value=[];destination.value='';emit('notice','')})
async function ship(){
  const target=props.retail.stores.find(s=>s.id===destination.value)
  const items=checked.value.filter(t=>shippable.value.has(t)).sort()
  if(!target||!items.length)return
  if(await props.act('/retail/ship','admin','向'+target.name+'发货 '+items.length+' 件（'+items.join('、')+'）',{store_id:target.id,items})){
    checked.value=[]
    destination.value=''
  }
}
function review(action:'cancel'|'restock'|'isolate',id:string){
  const reason=window.prompt('填写'+actions[action]+'原因')?.trim()
  if(!reason)return
  if(reason.length>200){emit('notice','原因最多 200 字');return}
  void props.act('/retail/'+action,'admin',actions[action]+' '+id+'（'+reason+'）',
    action==='cancel'?{order:id,reason}:{token:id,reason})
}
async function createStore(){
  const area=saleAreas.find(a=>a.code===region.value)
  if(!area||!storeName.value){emit('notice','请填写门店名称并从列表选择市区');return}
  if(await props.act('/retail/store','admin','在'+area.name+'新增门店 '+storeName.value,{name:storeName.value,region:area.code})){
    storeName.value=region.value=''
  }
}
</script>

<template>
  <div class="tabs retail-tabs">
    <button v-for="t in tabs" :key="t" :aria-pressed="tab===t" :class="{active:tab===t}" @click="tab=t">{{t}}</button>
  </div>
  <div class="filters" v-if="tab!=='门店管理'">
    <input v-model.trim="code" aria-label="零售查询" :placeholder="tab==='交接单'?'交接单号或单件码':'单件码、批号或单号'">
    <select v-model="store" aria-label="筛选门店">
      <option value="">全部门店</option>
      <option v-for="s in retail.stores" :key="s.id">{{s.name}}</option>
    </select>
    <select v-model="state" aria-label="状态或操作">
      <option value="">{{tab==='单件流水'?'全部操作':'全部状态'}}</option>
      <option v-for="(label,key) in choices" :key="key" :value="key">{{label}}</option>
    </select>
    <template v-if="tab==='单件流水'">
      <input v-model.trim="operator" aria-label="经办人" placeholder="经办人">
      <input type="date" v-model="date" aria-label="业务日期">
    </template>
    <button @click="clearFilters">清空筛选</button>
  </div>
  <div v-else class="filters">
    <input v-model.trim="storeName" aria-label="门店名称" placeholder="门店名称">
    <input v-model.trim="region" list="store-areas" aria-label="门店市区" placeholder="门店市区或编码">
    <datalist id="store-areas"><option v-for="a in areas" :key="a.code" :value="a.code">{{a.name}}</option></datalist>
    <button class="primary" @click="createStore">新增门店</button>
  </div>
  <section v-if="tab==='门店管理'" class="panel table">
    <h2>门店库存</h2>
    <table><thead><tr><th>门店</th><th>所在市区</th><th>在途</th><th>可售</th><th>已售</th><th>退货待验</th></tr></thead>
      <tbody><tr v-for="s in counts" :key="s.id">
        <td>{{s.name}}</td><td>{{regionNames[s.region]||s.region}}</td><td>{{s.transit}}</td>
        <td>{{s.available}}</td><td>{{s.sold}}</td><td>{{s.returned}}</td>
      </tr></tbody>
    </table><p v-if="!counts.length">请先新增收货门店</p>
  </section>
  <section v-else-if="tab==='交接单'" class="panel table">
    <h2>门店交接单</h2>
    <table><thead><tr><th>单号</th><th>收货门店</th><th>件数</th><th>单件编号</th><th>状态</th><th>操作</th></tr></thead>
      <tbody><tr v-for="o in orders" :key="o.code">
        <td class="code">{{o.code}}</td><td>{{o.store}}</td><td>{{o.items.length}}</td><td class="code">{{o.items.join('、')}}</td>
        <td><em :class="o.status">{{orderStates[o.status]}}</em></td>
        <td><button class="return" v-if="o.status==='sent'" @click="review('cancel',o.code)">撤销发货</button></td>
      </tr></tbody>
    </table><p v-if="!orders.length">暂无匹配交接单</p>
  </section>
  <section v-else-if="tab==='单件流水'" class="panel table">
    <h2>单件流水</h2>
    <table><thead><tr><th>时间</th><th>单件编号</th><th>单号</th><th>门店</th><th>操作</th><th>原因</th><th>经办人</th></tr></thead>
      <tbody><tr v-for="(h,i) in history" :key="i">
        <td class="day">{{h.at}}</td><td class="code">{{h.token}}</td><td class="code">{{h.order||'—'}}</td><td>{{h.store||'—'}}</td>
        <td>{{actions[h.action]||h.action}}</td><td>{{h.reason||'—'}}</td><td>{{h.operator}}</td>
      </tr></tbody>
    </table><p v-if="!history.length">暂无匹配流水</p>
  </section>
  <section v-else class="panel table">
    <div class="between">
      <h2>{{tab}} · {{stock.length}} 件</h2>
      <template v-if="tab==='单件库存'">
        <select v-model="destination" aria-label="收货门店">
          <option value="">选择收货门店</option>
          <option v-for="s in retail.stores" :key="s.id" :value="s.id">{{s.name}}</option>
        </select>
        <button class="primary" :disabled="!destination||!checked.length" @click="ship">确认发货（{{checked.length}}）</button>
      </template>
    </div>
    <small v-if="tab==='单件库存'">勾选已发布的在仓单件，按单交接。筛选后只保留当前列表中的勾选。</small>
    <small v-else>按单件查看当前销售和退货状态。历次变动可查单件流水。</small>
    <table><thead><tr><th>单件编号</th><th>成衣批</th><th>款式</th><th>门店</th><th>状态</th><th>销售单号</th><th>操作</th></tr></thead>
      <tbody><tr v-for="i in stock" :key="i.token">
        <td class="code"><input v-if="tab==='单件库存'" type="checkbox" :aria-label="'选择 '+i.token"
          v-model="checked" :value="i.token" :disabled="!shippable.has(i.token)">{{i.token}}</td>
        <td><button class="code" @click="emit('trace',i.lot)">{{i.lot}}</button></td>
        <td>{{i.style}}</td><td>{{i.store||'—'}}</td>
        <td><em :class="stockState(i)">{{states[stockState(i)]}}</em>
          <small v-if="publication.get(i.token)!=='published'">{{publication.has(i.token)?'已暂停发布':'未发布'}}</small>
        </td>
        <td class="code">{{i.order||'—'}}</td>
        <td><template v-if="i.state==='returned'">
          <button @click="review('restock',i.token)">重新入库</button>
          <button class="return" @click="review('isolate',i.token)">隔离单件</button>
        </template><button v-else @click="tab='单件流水'; $nextTick(()=>code=i.token)">查流水</button></td>
      </tr></tbody>
    </table><p v-if="!stock.length">暂无匹配单件</p>
  </section>
</template>
