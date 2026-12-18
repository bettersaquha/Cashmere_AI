<script setup lang="ts">
import {computed,ref,onMounted,onUnmounted,defineAsyncComponent,watch} from 'vue'
import {LayoutDashboard,ClipboardCheck,Mountain,Warehouse,Factory,Spool,Shirt,Store,Layers,ShieldCheck,QrCode,MessagesSquare,
  ChartSpline,Settings,PanelLeft,Search,Maximize,Bell,RefreshCw,Monitor,
  CircleAlert,ChevronRight,UserRound,X,FileSearch,Download,CalendarDays} from 'lucide-vue-next'
import {clock,status,useOverview,staffRoles,recordMenu} from './ops'
import {screenUrl,saleAreas,showcase,traceUrl} from './api'
import Retail from './Retail.vue'
import qrcode from 'qrcode-generator'
const saleRegion=ref('')
const matchesRegion=computed(()=>{
  const q=saleRegion.value.trim()
  return saleAreas.filter(a=>a.code.startsWith(q)||a.name.includes(q)).slice(0,30)
})
function trade(token:string,sold:boolean){
  const region=saleRegion.value.trim()
  const area=saleAreas.find(r=>r.code===region)
  if(!sold&&region&&!area){
    message.value='请从列表选择销售市区，或清空地区后确认未归属销售'
    return
  }
  const place=area?.name??'未选择市区，不计入地图销量'
  void act('/sales/'+token+(sold?'/return':'/confirm'),'admin',
    sold?'确认退货 '+token:'确认销售 '+token+'（'+place+'）',sold?{}:{region:area?.code})
}
const Trend=defineAsyncComponent(()=>import('./Trend.vue'))
const groups=[
  {title:'工作空间',links:[['工作台',LayoutDashboard],['审批中心',ClipboardCheck],['统计分析',ChartSpline],['系统设置',Settings]]},
  {title:'生产管理',links:[['牧场与牧民',Mountain],['收绒管理',Warehouse],['分梳',Factory],['纺纱',Spool],['成衣制造',Shirt]]},
  {title:'质量与服务',links:[['批次追溯',Layers],['质量检验',ShieldCheck],['溯源码管理',QrCode],['零售管理',Store],['客户反馈',MessagesSquare]]}
] as const
const shortcutHints:Partial<Record<typeof groups[number]['links'][number][0],string>>={
  收绒管理:'核对收绒单与净重',批次追溯:'追查上下游批次',质量检验:'录入与复核结果',
  溯源码管理:'查看吊牌与报告',零售管理:'管理库存与退货',客户反馈:'查看穿着回访'
}
const shortcuts=groups.flatMap(group=>[...group.links]).filter(([name])=>shortcutHints[name])
const page=ref('工作台'), collapsed=ref(false), search=ref<HTMLInputElement>(), query=ref('')
const {data,samples,selected,message,offline,saving,results,values,refresh,act,detail}=useOverview()
const tagToken=ref('')
const tagImage=computed(()=>{
  const token=tagToken.value
  if(!token||!data.value?.publications.some(r=>r.token===token&&r.status==='published'))return ''
  const qr=qrcode(0,'M')
  qr.addData(showcase?new URL(traceUrl(token),location.href).href:token,'Byte')
  qr.make()
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(qr.createSvgTag(10,40))
})
watch(()=>data.value?.round,()=>tagToken.value='')
const kindLabel:Record<string,string>={shear:'抓绒入库',process:'加工 · 审核扣料',finished:'成衣 · 审核扣料',note:'仅登记，不扣料'}
function reject(kind:'records'|'receipts',id:string){
  const reason=window.prompt('填写退回原因，提交人可在采集小程序中查看')?.trim()
  if(!reason)return
  if(reason.length>200){message.value='原因最多 200 字';return}
  void act('/'+kind+'/'+id+'/reject','reviewer','退回 '+id,{reason})
}
const m=computed(()=>data.value?.metrics)
const dayPrefix=computed(()=>m.value?.is_historical?'当日':'今日')
const metrics=computed(()=>[
  {name:dayPrefix.value+'收绒量',value:m.value?.kg,unit:'kg',hint:'审核确认净重'},
  {name:dayPrefix.value+'净销量',value:m.value?.net_sales??m.value?.sales,unit:'件',hint:'销售扣除退货'},
  {name:dayPrefix.value+'回访量',value:m.value?.feedback,unit:'条',hint:'有效穿着反馈'},
  {name:dayPrefix.value+'扫码量',value:m.value?.scans,unit:'次',hint:'售后首扫 '+(m.value?.first_scans??'—')+' 件'}
])
const pendingReceipts=computed(()=>data.value?.receipts.filter(r=>r.status==='pending')??[])
const pendingRecords=computed(()=>data.value?.records.filter(r=>r.status==='pending')??[])
const approvals=computed(()=>pendingReceipts.value.length+pendingRecords.value.length)
const tasks=computed(()=>[
  {name:'收绒单待审核',n:pendingReceipts.value.length,key:'审批中心',icon:ClipboardCheck},
  {name:'生产记录待审核',n:pendingRecords.value.length,key:'审批中心',icon:FileSearch},
  {name:'不合格待处置',urgent:true,n:data.value?.ncr.filter(r=>r.status==='open').length||0,key:'质量检验',icon:CircleAlert},
  {name:'已暂停溯源码',urgent:true,n:data.value?.publications.filter(r=>r.status==='suspended').length||0,key:'溯源码管理',icon:QrCode}
])
const stage=ref(''), windowSize=ref(20)
const stages=computed(()=>Array.from(new Set(data.value?.lots.map(r=>r.stage))))
const matches=(...args:string[])=>args.join(' ').toLowerCase().includes(query.value.trim().toLowerCase())
const lots=computed(()=>data.value?.lots.filter(r=>(!stage.value||stage.value===r.stage)&&
  matches(r.lot,r.stage,...r.parents,...tokens(r.lot)))||[])
const home=computed(()=>page.value==='工作台')
const stats=computed(()=>page.value==='统计分析')
const productionPage=computed(()=>['牧场与牧民','分梳','纺纱','成衣制造'].includes(page.value))
const emptyFilter=()=>({number:'',operator:'',date:'',status:''})
const filter=ref(emptyFilter())
watch([page,()=>data.value?.round],()=>{filter.value=emptyFilter()})
function matchesRecord(r:{id:string;operator?:string;handler?:string;date:string;status:string;lot?:string;source?:string;order?:string|null}){
  const f=filter.value
  return [r.id,r.lot,r.source,r.order].some(v=>v?.toLowerCase().includes(f.number.toLowerCase())) &&
    [r.handler,r.operator].join(' ').includes(f.operator)&&(!f.date||r.date===f.date)&&(!f.status||r.status===f.status)
}
const list=computed(()=>(page.value==='审批中心'?pendingReceipts.value:data.value?.receipts)?.filter(matchesRecord))
const records=computed(()=>(page.value==='审批中心'?pendingRecords.value:
  data.value?.records.filter(r=>recordMenu(r)===page.value))?.filter(matchesRecord))
function tokens(lot:string){
  if(!data.value)return []
  return Array.from(new Set([...data.value.publications.filter(p=>p.lot===lot).map(p=>p.token),
    ...data.value.records.filter(r=>r.lot===lot).flatMap(r=>r.items||[])]))
}
function tokenSummary(lot:string){
  const codes=tokens(lot)
  return codes.length>3?codes[0]+' 等 '+codes.length+' 件':codes.join('、')||'—'
}
const feedbackStages={first:'首穿',year1:'一年',long_term:'长期'}
const inspectionStates={pending:'待检验',missing:'待补录',review:'待复核',pass:'合格',fail:'不合格'}
function submitResult(lot:string){
  const value=values.value[lot]?.trim()||''
  if(value && !/^-?\d{1,8}(?:\.\d{1,8})?$/.test(value)){
    message.value='请输入数字或留空，整数和小数部分各不超过 8 位'
    return
  }
  const note=!value?'空值，转为待补录':Number(value)<0||Number(value)>10?
    value+' 分，超限将冻结该批并生成不合格单':value+' 分，提交复核'
  void act('/inspections/'+encodeURIComponent(lot)+'/results','quality','登记 '+lot+' '+note,{value})
}
function go(name:string){
  page.value=name
  message.value=query.value=selected.value=stage.value=''
  if(innerWidth<961)collapsed.value=false
}
function shortcut(e:KeyboardEvent){
  if((e.ctrlKey||e.metaKey)&&e.key==='k'){e.preventDefault();search.value?.focus()}
  if(e.key==='Escape')selected.value=tagToken.value=''
}
function full(){if(document.fullscreenElement)void document.exitFullscreen();else void document.documentElement.requestFullscreen()}
function download(){
  const day=m.value?.business_day??''
  const rows=metrics.value.map(r=>[day,r.name,r.value,r.unit])
  const file=new Blob(['\uFEFF统计日,指标,数值,单位\r\n',rows.map(r=>r.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'})
  const a=document.createElement('a')
  a.href=URL.createObjectURL(file);a.download='芯元织造-模拟指标-'+day+'.csv';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
onMounted(()=>document.addEventListener('keydown',shortcut))
onUnmounted(()=>document.removeEventListener('keydown',shortcut))
</script>

<template>
<div class="ops" :class="{collapsed}">
  <aside>
    <a :href="showcase?'../':'/'" target="_top" class="brand" title="返回演示首页"><img :src="showcase?'./brand.svg':'/brand.svg'" alt=""><div>芯元织造<small>XINYUAN CASHMERE</small></div></a>
    <nav v-for="group in groups" :key="group.title" :aria-label="group.title">
      <small>{{group.title}}</small>
      <button v-for="[name,icon] in group.links" :key="name" :title="name" :aria-current="name===page?'page':undefined" :class="{active:name===page}" @click="go(name)">
        <component :is="icon"/><span>{{name}}</span>
        <em v-if="name==='审批中心' && approvals" class="pending">{{approvals}}</em>
      </button>
    </nav>
    <div class="profile"><UserRound/><span>演示工作台<small>多角色模拟</small></span></div>
  </aside>

  <main>
    <header>
      <button title="切换侧栏" @click="collapsed=!collapsed"><PanelLeft/></button>
      <span>鄂尔多斯 · 芯元织造</span><em>{{showcase?'模拟数据 · 只读':'演示环境'}}</em>
      <label class="find"><Search/><input ref="search" v-model="query" type="search" aria-label="搜索批次号、溯源码" placeholder="搜索批次号、溯源码" @input="page='批次追溯';stage=''"><kbd>Ctrl K</kbd></label>
      <button class="wide" title="全屏" @click="full"><Maximize/></button>
      <a class="wide" :href="screenUrl" target="_top" title="大厅看板"><Monitor/></a>
      <button title="审批中心" @click="go('审批中心')"><Bell/></button>
    </header>
    <div class="title">
      <h1>{{page}}</h1>
      <small v-if="m">更新于 {{clock(m.metrics_at)}}</small>
      <button title="立即刷新" @click="refresh"><RefreshCw/></button>
      <span v-if="stats && m?.business_day" class="date stat-day"><CalendarDays/>{{m.is_historical?'最近业务日':'统计日'}} {{m.business_day}}</span>
      <span class="date" v-else-if="m?.metrics_at"><CalendarDays/>{{new Date(m.metrics_at).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})}}</span>
      <button class="primary" v-if="stats && m" @click="download"><Download/>导出报表</button>
    </div>
    <p v-if="offline" class="warn" role="alert">暂时无法连接，已暂停写入。每 3 秒自动重试。</p>
    <button class="notice" v-if="message" @click="message=''" role="status">{{message}}<X/></button>
    <div class="workspace" :key="page" v-if="data">
      <template v-if="page==='零售管理'">
        <Retail v-if="data.retail" :key="data.round" :retail="data.retail" :publications="data.publications"
          :act="act" @notice="message=$event" @trace="selected=$event"/>
        <p v-else>当前轮次未提供零售数据。</p>
      </template>
      <template v-if="stats || home">
        <section v-if="stats" class="panel metrics">
          <div v-for="s in metrics" :key="s.name">
            <div>{{s.name}}</div>
            <div class="reading"><strong>{{s.value??'—'}}</strong> {{s.unit}}</div>
            <small>{{s.hint}}</small>
          </div>
        </section>
        <section class="mid" :class="{workbench:home}">
          <div v-if="home" class="panel quick-panel">
            <div class="between"><h2>常用功能</h2><button @click="go('统计分析')">统计分析<ChevronRight/></button></div>
            <div class="shortcuts">
              <button v-for="[name,icon] in shortcuts" :key="name" @click="go(name)">
                <component :is="icon"/>
                <span>{{name}}<small>{{shortcutHints[name]}}</small></span>
              </button>
            </div>
          </div>
          <div v-else class="panel">
            <div class="between"><h2>溯源码访问趋势</h2>
              <small v-if="m?.is_historical">按小时统计 · 北京时间</small>
              <div v-else class="tabs"><button v-for="n in [20,40,100]" :key="n" :aria-pressed="windowSize===n" :class="{active:windowSize===n}" @click="windowSize=n">近 {{n}} 次</button></div>
            </div>
            <small class="legend">有效扫码量 <span>售后首扫量</span><b v-if="!m?.is_historical">本页采样 · 每 3 秒刷新</b></small>
            <Trend :samples="samples.slice(-windowSize)" :past="m?.is_historical?m:undefined"/>
          </div>
          <div class="panel work-tasks">
            <div class="between"><h2>待办事项</h2><button @click="go('审批中心')">前往审批<ChevronRight/></button></div>
            <button v-for="t in tasks" :key="t.name" class="task" :class="{attention:t.n,urgent:t.n && t.urgent}" @click="go(t.key)"><component :is="t.icon"/>{{t.name}}<strong>{{t.n}}</strong><ChevronRight/></button>
          </div>
        </section>
      </template>

      <section v-if="home || page==='批次追溯'" class="panel table" :class="{preview:home}">
        <div class="between"><h2>溯源批次</h2>
          <select v-model="stage" aria-label="业务环节"><option value="">全部环节</option><option v-for="s in stages" :key="s">{{s}}</option></select>
          <button v-if="home" @click="go('批次追溯')">查看全部<ChevronRight/></button>
        </div>
        <table><thead><tr><th>批次编号</th><th>业务环节</th><th>上游投入</th><th>关联单件</th><th class="numeric">反馈数</th><th>操作</th></tr></thead>
          <tbody><tr v-for="r in lots.slice(0,home?4:undefined)" :key="r.lot">
            <td class="code">{{r.lot}}</td><td>{{r.stage}}</td><td class="code">{{r.parents.join('、')||'—'}}</td>
            <td class="code">{{tokenSummary(r.lot)}}</td><td class="numeric">{{r.feedback_count}}</td>
            <td><button @click="selected=r.lot">查看详情</button></td>
          </tr></tbody>
        </table>
        <p v-if="!lots.length">未找到匹配批次</p>
      </section>

      <div v-if="productionPage||['审批中心','收绒管理'].includes(page)" class="filters">
        <input v-model.trim="filter.number" aria-label="批号或单号" :placeholder="page==='收绒管理'?'批号或单号':'批号、工单号或记录号'">
        <input v-model.trim="filter.operator" aria-label="经办人" placeholder="经办人">
        <input type="date" v-model="filter.date" aria-label="业务日期">
        <select v-if="page!=='审批中心'" v-model="filter.status" aria-label="单据状态">
          <option value="">全部状态</option>
          <option v-for="s in ['pending','approved','rejected','frozen','returned','restricted','scrapped']" :key="s" :value="s">{{status(s)}}</option>
        </select>
        <button @click="filter=emptyFilter()">清空筛选</button>
      </div>
      <section v-if="['审批中心','收绒管理'].includes(page)" class="panel table">
        <h2>收绒单</h2>
        <table><thead><tr><th>单号</th><th>来源 / 站点</th><th class="numeric">毛重 / 皮重</th><th class="numeric">净重</th><th>日期</th><th>状态</th><th>操作</th></tr></thead>
          <tbody><tr v-for="r in list" :key="r.id">
            <td class="code">{{r.id}}</td><td>{{r.source}} / {{r.site}}
              <small v-if="r.handler">经办人 {{r.handler}}</small>
              <small v-if="r.operator || r.proof">交接人 {{r.operator}} · 凭证 {{r.proof}}</small>
            </td><td class="numeric">{{r.gross}} / {{r.tare}} kg</td><td class="numeric">{{r.net}} kg</td>
            <td class="day">{{r.date}}</td><td><em :class="r.status">{{status(r.status)}}</em><small class="reason" v-if="r.reason">退回原因　{{r.reason}}</small></td>
            <td><template v-if="r.status==='pending'">
              <button @click="act('/receipts/'+r.id+'/approve','reviewer','确认收绒单 '+r.id+' 的净重 '+r.net+' kg')">审核通过</button>
              <button class="return" @click="reject('receipts',r.id)">退回</button>
            </template><button v-else-if="r.status!=='rejected'" @click="selected=r.id">查看详情</button></td>
          </tr></tbody>
        </table><p v-if="!list?.length">暂无收绒单</p>
      </section>

      <section v-if="productionPage||page==='审批中心'" class="panel table">
        <h2>生产记录</h2>
        <table><thead><tr><th>记录号</th><th>经办人 / 站点</th><th>批次</th><th>登记内容</th><th>日期</th><th>状态</th><th>操作</th></tr></thead>
          <tbody><tr v-for="r in records" :key="r.id">
            <td class="code">{{r.id}}<small v-if="r.order">工单号 {{r.order}}</small></td><td>{{r.operator||'—'}}<small>{{r.site||'—'}}</small></td><td class="code">{{r.lot}}</td>
            <td><small>{{r.role==='factory' && (recordMenu(r)!=='分梳'||!r.step||r.kind==='note')?'历史记录 · ':''}}{{r.step||staffRoles[r.role]}} · {{kindLabel[r.kind||'note']}}</small>{{r.description}}</td>
            <td class="day">{{r.date}}</td><td><em :class="r.status">{{status(r.status)}}</em><small class="reason" v-if="r.reason">退回原因　{{r.reason}}</small></td>
            <td><template v-if="r.status==='pending'">
              <button @click="act('/records/'+r.id+'/approve','reviewer','批准 '+r.lot+'（'+kindLabel[r.kind||'note']+'）')">审核通过</button>
              <button class="return" @click="reject('records',r.id)">退回</button>
            </template><button v-else-if="r.status==='approved'" @click="selected=r.lot">查看详情</button></td>
          </tr></tbody>
        </table><p v-if="!records?.length">暂无生产记录</p>
      </section>

      <section v-if="page==='质量检验'" class="panel table">
        <h2>批次检验</h2>
        <small>DEMO-01 演示评分范围为 0–10 分，含边界。留空待补，超限冻结。收购批复核后放行，成衣批复核后需另行批准公开自检报告与单件码。</small>
        <table>
          <thead><tr><th>批次</th><th class="numeric">实测值（分）</th><th>检验状态</th><th>报告编号</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="r in data.inspections" :key="r.lot">
              <td class="code"><button @click="selected=r.lot">{{r.lot}}</button><small>{{r.kind==='finished'?'成衣':'收购'}}</small></td>
              <td class="numeric">
                <input v-if="r.can_test" class="score" v-model="values[r.lot]" inputmode="decimal"
                  :aria-label="r.lot+' 实测值'" placeholder="留空待补" @keyup.enter="submitResult(r.lot)">
                <span v-else>{{r.value??'—'}}</span>
              </td>
              <td><em :class="r.status">{{inspectionStates[r.status]}}</em></td>
              <td class="code">{{r.report||'—'}}</td>
              <td>
                <button v-if="r.can_test" @click="submitResult(r.lot)">提交检验</button>
                <button v-else-if="r.status==='review'" @click="act('/inspections/'+encodeURIComponent(r.lot)+'/approve','reviewer','复核 '+r.lot+' 并签发内部自检报告')">复核通过</button>
                <button v-else-if="r.kind==='finished' && r.status==='pass' && r.published===false"
                  @click="act('/publications/'+encodeURIComponent(r.lot)+'/publish','quality','批准发布 '+r.lot+' 的自检报告及全部单件查询码')">批准发布</button>
                <button v-else-if="r.published" @click="go('溯源码管理')">管理发布</button>
                <span v-else>—</span>
              </td>
            </tr>
          </tbody>
        </table><p v-if="!data.inspections?.length">暂无检验任务</p>
      </section>

      <section v-if="page==='质量检验'" class="panel table">
        <h2>不合格处置</h2>
        <table><thead><tr><th>单号</th><th>批次</th><th>冻结原因</th><th>状态</th><th>处置结果</th><th>操作</th></tr></thead>
          <tbody><tr v-for="r in data.ncr" :key="r.id">
            <td class="code">{{r.id}}</td><td class="code"><button @click="selected=r.lot">{{r.lot}}</button></td><td>{{r.reason}}</td><td><em :class="r.status">{{status(r.status)}}</em></td>
            <td v-if="r.status==='open'"><select v-model="results[r.id]" aria-label="处置结果"><option :value="undefined" disabled>请选择</option><option v-for="v in ['退货','降级','让步','报废']" :key="v">{{v}}</option></select></td>
            <td v-else>{{r.result}}</td>
            <td><button v-if="r.status==='open'" :disabled="!results[r.id]" @click="act('/ncr/'+r.id+'/close','quality','关闭 '+r.id+' 并登记'+results[r.id],{result:results[r.id]})">确认处置</button></td>
          </tr></tbody>
        </table><p v-if="!data.ncr.length">暂无不合格记录</p>
      </section>

      <section v-if="page==='溯源码管理'" class="panel table">
        <h2>单件发布与销售</h2>
        <table><thead><tr><th>单件编号</th><th>款式</th><th>成品批</th><th>版本</th><th>发布状态</th><th>销售状态</th><th>操作</th></tr></thead>
          <tbody><tr v-for="r in data.publications" :key="r.token">
            <td class="code">{{r.token}}</td><td>{{r.style}}</td><td class="code"><button @click="selected=r.lot">{{r.lot}}</button></td>
            <td>V{{r.version}}</td><td><em :class="r.status">{{status(r.status)}}</em></td><td>{{r.sold?'已售':'未售'}}</td>
            <td>
              <button v-if="r.status==='published'" class="tag-button" @click="tagToken=r.token">吊牌码</button>
              <a :href="traceUrl(r.token)" target="_blank" rel="noopener">预览报告</a>
              <button v-if="r.status==='published'" @click="act('/publications/'+r.token+'/suspend','quality','暂停发布批次 '+r.lot+'（'+tokens(r.lot).join('、')+'）')">暂停发布</button>
              <button v-else @click="act('/publications/'+r.token+'/restore','quality','恢复发布批次 '+r.lot+'（'+tokens(r.lot).join('、')+'）')">恢复发布</button>
              <template v-if="r.token==='G-0321'">
                <input v-if="!r.sold" v-model="saleRegion" list="sale-areas" aria-label="销售市区" placeholder="销售市区或编码" style="width:128px">
                <datalist id="sale-areas"><option v-for="a in matchesRegion" :key="a.code" :value="a.code">{{a.name}}</option></datalist>
                <button @click="trade(r.token,r.sold)">{{r.sold?'确认退货':'确认销售'}}</button>
              </template>
            </td>
          </tr></tbody>
        </table>
      </section>

      <section v-if="page==='客户反馈'" class="panel table">
        <h2>穿着回访</h2>
        <table><thead><tr><th>单件编号</th><th>成品批</th><th>回访阶段</th><th>内容</th><th>日期</th><th>操作</th></tr></thead>
          <tbody><tr v-for="r in data.feedback" :key="r.id"><td class="code">{{r.token}}</td><td class="code">{{r.lot}}</td><td>{{feedbackStages[r.stage]||'—'}}</td><td>{{r.answers.join('、')}}</td><td class="day">{{r.date}}</td><td><button @click="selected=r.lot">批次回查</button></td></tr></tbody>
        </table><p v-if="!data.feedback.length">当前轮次暂无回访</p>
      </section>
      <section v-if="page==='统计分析' && m" class="panel">
        <h2>模拟地区扫码量</h2>
        <p v-for="r in m.regions" :key="r.code">{{r.name}} · {{r.count}} 次</p><p>仅国家或省区 · {{m.coarse_scans??0}} 次</p><p>地区未知 · {{m.unknown}} 次</p>
      </section>
      <section v-if="page==='系统设置'" class="panel table">
        <h2>员工与岗位授权</h2>
        <small>账号开通、岗位与站点绑定、登录码管理通过本机命令完成。</small>
        <table><thead><tr><th>员工</th><th>岗位</th><th>站点</th><th>状态</th></tr></thead>
          <tbody><tr v-for="(r,i) in data.staff" :key="i">
            <td>{{r.name}}</td><td>{{staffRoles[r.role]||r.role}}</td><td>{{r.site}}</td>
            <td><em :class="{approved:r.enabled}">{{r.enabled?'已启用':'已停用'}}</em></td>
          </tr></tbody>
        </table><p v-if="!data.staff?.length">暂无授权记录</p>
      </section>
      <section v-if="page==='系统设置'" class="panel">
        <h2>第 {{data.round}} 轮演示</h2>
        <p>所有终端将进入新一轮演示，恢复预置批次并从零统计。旧轮次的单据和反馈保留在数据库中。</p>
        <button class="primary" @click="act('/demo/reset','admin','结束当前轮次并重置演示')">重置演示</button>
      </section>
    </div>
    <p v-else-if="!offline">正在连接…</p>
    <div v-if="tagImage" class="veil" @click.self="tagToken=''">
      <section role="dialog" aria-modal="true" aria-label="单件吊牌二维码" class="panel item-tag">
        <div class="between"><h2>单件吊牌码</h2><button aria-label="关闭吊牌码" @click="tagToken=''"><X :size="18"/></button></div>
        <img :src="tagImage" :alt="tagToken+' 吊牌二维码'">
        <strong class="code">{{tagToken}}</strong>
        <p>请用零售或消费者小程序内的扫一扫识别。</p>
        <a :href="tagImage" :download="tagToken+'.svg'"><Download :size="16"/> 下载二维码</a>
      </section>
    </div>
    <div v-if="saving" class="veil">正在提交…</div>
    <div v-if="detail" class="veil" @click.self="selected=''">
      <section role="dialog" aria-modal="true" aria-labelledby="lot-title" class="panel drawer">
        <div class="between"><h2 id="lot-title"><span class="code">{{selected}}</span> · 批次回查</h2><button aria-label="关闭" @click="selected=''"><X/></button></div>
        <h3>关联批次</h3>
        <div class="node" v-for="r in detail.chain" :key="r.lot">
          <button @click="selected=r.lot"><span class="code">{{r.lot}}</span> · {{r.stage}}</button>
          <small>投入 {{r.parents.join('、')||'—'}}　关联反馈 {{r.feedback_count}} 条</small>
        </div>
        <p v-for="r in detail.receipts" :key="r.id">{{r.id}} · {{r.source}} · {{r.net}} kg · {{status(r.status)}}</p>
        <p v-for="r in detail.records" :key="r.id">{{r.lot}} · {{r.description}} · {{status(r.status)}}</p>
        <p v-for="r in detail.issues" :key="r.id">{{r.lot}} · {{r.reason}} · {{r.result||status(r.status)}}</p>
        <h3>关联单件</h3>
        <div class="node" v-for="u in detail.units" :key="u.token"><a :href="traceUrl(u.token)" target="_blank" rel="noopener">{{u.token}} · 预览报告</a> · {{u.lot}} · {{status(u.status)}} V{{u.version}}</div>
        <div class="node" v-for="r in detail.internal" :key="r.id">
          {{r.lot}} · 内部单件 {{r.items?.length}} 件 · 未公开
          <p style="overflow-wrap:anywhere">{{r.items?.join('、')}}</p>
        </div>
        <p v-if="!detail.units.length && !detail.internal.length">暂无关联单件</p>
        <h3>客户反馈</h3>
        <p v-for="r in detail.reviews" :key="r.id">{{r.token}} · {{feedbackStages[r.stage]||'—'}} · {{r.answers.join('、')}}</p>
        <p v-if="!detail.reviews.length">暂无反馈</p>
      </section>
    </div>
  </main>
</div>
</template>
