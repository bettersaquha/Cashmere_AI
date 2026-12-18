import {computed,onMounted,onUnmounted,ref} from 'vue'
import {ApiError,request,showcase,type Role} from './api'
export interface Sample{
  seq:number;round:number;scans:number;first_scans:number;sales:number;net_sales?:number;coarse_scans?:number;kg:number;feedback:number
  business_day?:string;is_historical?:boolean;hourly?:number[];hourly_first_scans?:number[]
  metrics_at:string;unknown:number;regions:{code:string;name:string;count:number}[]
}
interface Receipt{id:string;source:string;site:string;gross:number;tare:number;net:number;status:string;date:string;operator?:string;handler?:string;proof?:string;reason?:string}
interface RecordRow{id:string;lot:string;order?:string|null;role:string;step?:string;operator?:string;site?:string;description:string;status:string;date:string;items?:string[];kind?:string;reason?:string}
export const staffRoles:Record<string,string>={herder:'牧民',collector:'收绒',factory:'分梳',spinner:'纺纱',garment:'成衣制造',retail:'零售'}
export function recordMenu(row:RecordRow){
  if(row.role==='herder')return '牧场与牧民'
  // 旧工厂员工的岗位现为分梳，原工单仍按当时工序归类。
  if(row.kind==='finished'||row.step==='成衣')return '成衣制造'
  if(row.step==='纺纱')return '纺纱'
  return staffRoles[row.role]
}
interface Lot {lot:string; stage:string;parents:string[];feedback_count:number}
interface Store {id:number;name:string;region:string}
export interface StockItem {
  token:string;lot:string;style:string;store_id:number|null;store:string;order:string|null;sellable:boolean
  state:'warehouse'|'transit'|'available'|'sold'|'returned'|'isolated'
}
export interface RetailData {
  stores:Store[]
  orders:{code:string;store_id:number;store:string;status:'sent'|'received'|'cancelled';items:string[]}[]
  items:StockItem[]
  history:{token:string;store:string;order:string|null;action:string;operator:string;at:string;reason:string}[]
}
export interface Overview{
  round:number; metrics:Sample
  receipts:Receipt[];records:RecordRow[];lots:Lot[]
  publications:{token:string;lot:string;style:string;status:string;version:number;sold:boolean}[]
  inspections?:{lot:string;kind:'purchase'|'finished';published:boolean;status:'pending'|'missing'|'review'|'pass'|'fail';value:number|null;report:string|null;can_test:boolean}[]
  staff?:{name:string;site:string;role:string;enabled:boolean}[]
  retail?:RetailData
  ncr:{id:string;lot:string;reason:string;status:string;result:string}[]
  feedback:{id:string|number;stage:"first"|"year1"|"long_term";token:string;lot:string;answers:string[];date:string}[]
}
export const roles={admin:'企业管理员',reviewer:'业务复核员',quality:'质量负责人'}
export const clock=(time:string)=>time?new Date(time).toLocaleTimeString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'}):'等待汇总'
const statuses:Record<string,string>={rejected:'已退回',returned:'已退货',scrapped:'已报废',restricted:'限制使用',pending:'待审核',approved:'已确认',frozen:'已冻结',published:'已发布',suspended:'已暂停',closed:'已关闭',open:'待处置'}
export const status=(key:string)=>statuses[key]||key
export function useOverview(){
  const data=ref<Overview>(), samples=ref<Sample[]>([])
  const selected=ref(''), message=ref(''), offline=ref(false), saving=ref(false)
  const values=ref<Record<string,string>>({})
  const results=ref<Record<string,string>>({})
  const retries=new Map<string,string>()
  let pending=false, revision=0
  async function refresh(){
    if(pending||saving.value)return
    pending=true
    const start=revision
    try {
      const next=await request<Overview>('/ops','admin')
      if(start!==revision)return
      if(data.value?.round!==next.round){
        retries.clear()
        samples.value=[]
        selected.value=''
        results.value={}
        values.value={}
      }
      if(data.value?.metrics.business_day!==next.metrics.business_day || next.metrics.is_historical) samples.value=[]
      data.value=next
      const last=samples.value.at(-1)
      if(!next.metrics.is_historical && next.metrics.metrics_at && (!last || last.seq<next.metrics.seq)) samples.value=[...samples.value.slice(-99), next.metrics]
      offline.value=false
    }catch{ if(start===revision)offline.value=true }
    finally{if(start===revision)pending=false}
  }

  async function act(path:string,role:Role,label:string,extra:object={}){
    if(showcase){message.value='公开演示为只读模式，本次操作未写入';return}
    if(!data.value||saving.value||offline.value)return
    const round=data.value.round
    if(!window.confirm('将以'+roles[role]+'身份'+label+'，确认继续？'))return
    revision++
    pending=false
    saving.value=true
    const key=JSON.stringify([round,path,extra])
    const body={round,...extra}
    if(path.startsWith('/retail/')){
      // 重试同一笔未确认的请求时沿用原请求号，避免重复创建门店或交接单。
      if(!retries.has(key)){
        const bytes=crypto.getRandomValues(new Uint8Array(16))
        retries.set(key,Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''))
      }
      Object.assign(body,{request_id:retries.get(key)})
    }
    try{
      await request(path,role,body)
      retries.delete(key)
      message.value=label+'成功'
      return true
    }catch(e){message.value=e instanceof ApiError?e.message:'请求未确认，请刷新核对记录'}
    finally{saving.value=false;await refresh()}
  }
  let timer:number
  onMounted(()=>{void refresh();timer=window.setInterval(refresh,3000)})
  onUnmounted(()=>clearInterval(timer))

  // 沿上下游两个方向独立遍历，避免把同一原料的旁支误判成上游。
  const detail=computed(()=>{
    const value=data.value
    if(!value||!selected.value)return
    const ids=new Set([selected.value])
    for(const upstream of [true,false]){
      const stack=[selected.value], seen=new Set<string>()
      while(stack.length){
        const current=stack.pop()!
        if(seen.has(current))continue
        seen.add(current)
        ids.add(current)
        const more=upstream?value.lots.find(l=>l.lot===current)?.parents:
          value.lots.filter(l=>l.parents.includes(current)).map(l=>l.lot)
        if(more)stack.push(...more)
      }
    }
    const published=new Set(value.publications.map(p=>p.token))
    return {
      chain:value.lots.filter(l=>ids.has(l.lot)),
      units:value.publications.filter(p=>ids.has(p.lot)),
      internal:value.records.filter(r=>ids.has(r.lot) && r.items?.length)
        .map(r=>({...r,items:r.items!.filter(code=>!published.has(code))})).filter(r=>r.items.length),
      reviews:value.feedback.filter(f=>ids.has(f.lot)),
      receipts:value.receipts.filter(r=>ids.has(r.id)),
      issues:value.ncr.filter(n=>ids.has(n.lot)),
      records:value.records.filter(r=>ids.has(r.lot) && r.status==='approved')
    }
  })
  return {data,samples,selected,message,offline,saving,results,values,refresh,act,detail}
}
