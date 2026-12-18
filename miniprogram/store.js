// 演示中的购买归属仅由预置订单决定。浏览和扫描都没有写入权限。
const original = [
  {id:'G-0517', sale:'local-0517', photo:'blue', name:'高领羊绒衫', color:'雾霾蓝', size:'L', batch:'C-17', sold:'2025.12.16'},
  {id:'S-0168', sale:'local-0168', photo:'scarf', name:'流苏羊绒围巾', color:'酒红', size:'180 × 35 cm', batch:'C-12', sold:'2024.12.18'},
  {id:'G-0286', sale:'DEMO-A-1', photo:'oat', name:'圆领羊绒衫', color:'燕麦白', size:'M', batch:'C-09', sold:'2024.11.02'},
  {id:'G-0321', photo:'oat', name:'圆领羊绒衫', color:'燕麦白', size:'L', batch:'C-25', sold:''}
]
const demo=[
  original[2],
  {...original[2],id:'G-0287',sold:'',sale:''},
  {...original[3],name:'高领羊绒衫',photo:'blue',color:'雾霾蓝'}
]
// 与后端 WARDROBE 历史订单一致。只读云预览仍按无订单样衣展示。
const swatches=[
  [original[0],'羊绒衫','2025-10-17','高领与袖口采用罗纹收边。'],
  [original[1],'围巾','2024-10-12','织片经拉绒整理，围巾两端留出流苏。'],
  [{id:'G-0635',sold:'2026.10.18',sale:'local-0635',photo:'pine',name:'V 领羊绒开衫',color:'松针绿',size:'M',batch:'C-35'},'开衫','2026-09-18','缝合前后衣片，完成门襟、扣袢和牛角扣。']
].map(([p,category,date,finish])=>({
  ...p,category,date,finish
}))

const stages=[{key:'first',label:'首穿'},{key:'year1',label:'满一年'},{key:'long',label:'两至三年'}]
function eligible(p,round=0){
  if(!p||!p.sold)return []
  // 联机按北京时间计算购买周年，离线样本保持快照日期。
  const today=round?new Date(Date.now()+8*3600000).toISOString().slice(0,10).replace(/-/g,''):'20261216'
  const age=Number(today)-Number(p.sold.replace(/\./g,''))
  return stages.filter(s=>age>=(s.key==='long'?20000:s.key==='year1'?10000:0))
}
// 演示订单中每个单件只对应一笔购买，联机仍由服务端核对有效销售明细。
function catalog(round=0){
  const target=cloudTarget()
  const products=target?demo:[...demo,...swatches]
  const owned=products.filter(p=>p.sold)
  const lookup=id=>products.find(p=>p.id===id)
  // Keep only the identifier. A reopened record must check publication again.
  const recentItem=id=>lookup(id)||(round&&isItemCode(id)?{id,name:'单件溯源'}:null)
  const key=(target?'wx-'+target.env+'-'+target.service+'-':'')+(round?'xy-connected-'+round:'xy-demo-1')
  function state(){
    const saved=wx.getStorageSync(key)||{}
    const notes=[],seen=new Set()
    for(const row of saved.notes||[]){
      const p=lookup(row.id),stage=row.stage||'long',s=stages.find(x=>x.key===stage)
      if(!p||!p.sold||!s)continue
      const sale=p.sale,uid=sale+'-'+stage
      if(seen.has(uid))continue
      seen.add(uid)
      notes.push({...row,sale,uid,stage,stageName:s.label,batch:p.batch,revision:row.revision||1,history:row.history||[]})
    }
    return {recent:saved.recent||[],flat:!!saved.flat,notes}
  }
  function update(patch){
    try{wx.setStorageSync(key,{...state(),...patch});return true}
    catch(e){wx.showToast({title:'保存失败，请检查设备空间',icon:'none'});return false}
  }
  function remember(id){
    if(recentItem(id))update({recent:[id,...state().recent.filter(x=>x!==id)].slice(0,10)})
  }
  function coupons(){
    const seen=new Set()
    return state().notes.filter(n=>{
      if(!n.coupon||seen.has(n.sale))return false
      seen.add(n.sale);return true
    })
  }
  function submit(id,answers,remark='',stage='long'){
    const p=lookup(id)
    if(!eligible(p,round).some(s=>s.key===stage)||!Array.isArray(answers)||answers.length!==questions.length||
       !questions.every((q,i)=>q.options.includes(answers[i]))||typeof remark!=='string'||remark.length>120)return false
    const notes=state().notes,sale=p.sale,uid=sale+'-'+stage,prev=notes.find(n=>n.uid===uid)
    remark=remark.trim()
    if(prev&&prev.answers.every((x,i)=>answers[i]===x)&&(prev.remark||'')===remark)return false
    const prior=notes.find(n=>n.sale===sale&&n.coupon)
    const history=prev?[...prev.history,{answers:prev.answers,remark:prev.remark||'',date:prev.date,revision:prev.revision}]:[]
    const d=new Date()
    const date=round?[d.getFullYear(),d.getMonth()+1,d.getDate()].join('.'):'2026.12.16'
    const entry={id,sale,uid,stage,date,batch:p.batch,answers:answers.slice(),remark,
      coupon:prior?prior.coupon:'XY'+id.replace('-',''),revision:prev?prev.revision+1:1,history}
    return update({notes:[entry,...notes.filter(n=>n.uid!==uid)]})
  }
  const wardrobe=owned.map(p=>({...p,category:p.category||'羊绒衫'}))
  if(target)wardrobe.push(...swatches.map(p=>({...p,sale:'',sold:'',sample:true})))
  return {round,products,owned,wardrobe,lookup,recentItem,state,update,remember,submit,coupons}
}
const questions=[
  {label:'起球情况怎么样？',options:['几乎没有','轻微','明显']},
  {label:'掉绒多吗？',options:['几乎没有','少量','较多']},
  {label:'还愿意买同款吗？',options:['愿意','再想想','不愿意']},
  {label:'累计穿了多少天？',options:['30 天内','31 至 60 天','更多','记不清']},
  {label:'大约清洗过几次？',options:['没洗过','1 至 3 次','更多','记不清']}
]
// 独立演示快照。未披露的工序和产地不能从编号推断。
function trace(p){
  const records=p.batch==='C-09'?[
    ['抓绒','2024-04-20','GZ-01、GZ-02','B-07 羊群的 GZ-01 有鄂托克旗产区声明。GZ-02 产区待确认。','模拟供应商声明'],
    ['原绒收购','2024-04-21','SG-01、SG-02','GZ-01 对应 SG-01，净重 6 kg。GZ-02 对应 SG-02，净重 4 kg。','模拟收购单'],
    ['并批与加工','2024-05-16','M-01 → D-07','投入 10 kg，产出 9.6 kg，损耗 0.4 kg。投入比例不能用作单件纤维含量。','并批工单 M-01','SG-01、SG-02'],
    ['织造','2024-07-22','W-18 → T-18','加工批 D-07 经织造工单 W-18 关联织造批 T-18。','模拟织造工单','D-07'],
    ['成衣','2024-09-08','F-09 → C-09','成品批 C-09，单件编号 '+p.id+'。同批衣物共用成品批抽样范围。','模拟成衣工单','T-18']
  ]:[['成品批次',p.date||(p.batch==='C-25'?'2026-09-08':'日期待确认'),p.batch,'没有可公开的上游工单或原料产区。','本地演示绒柜']]
  return records.map(([name,date,code,description,source,upstream=''])=>({name,date,code,description,source,upstream}))
}
function open(page,query=''){wx.navigateTo({url:'/pages/'+page+'/index'+query})}
function detail(e){
  const {id,sample}=e.currentTarget.dataset
  open('detail','?id='+id+(Number(sample)===1?'&sample=1':''))
}
function wallet(){wx.switchTab({url:'/pages/wallet/index'})}
function scan(){open('scan')}
function library(e){open('library','?type='+e.currentTarget.dataset.type)}
function isItemCode(id){return typeof id==='string'&&/^XY-[A-Za-z0-9_-]{1,40}-\d{3}$/.test(id)}
function parseCode(raw){
  let value
  try{value=decodeURIComponent(String(raw||'')).trim()}catch(e){return ''}
  const id=value.replace(/^(?:scene=|https?:\/\/(?:127\.0\.0\.1|localhost):5173\/t\/)/i,'')
  if(isItemCode(id))return id
  return /^[GS]-\d{4}$/i.test(id)?id.toUpperCase():''
}
function cloudTarget(){
  const app=typeof getApp==='function'&&getApp()
  return app&&app.globalData&&app.globalData.cloud
}
function request(path,method='GET',data){
  return new Promise((resolve,reject)=>{
    const target=cloudTarget()
    const offline=()=>reject(Object.assign(new Error('连接中断，发布状态待核实'),{offline:!target,status:503}))
    function success(res){
      if(res.statusCode>=200&&res.statusCode<300)return resolve(res.data)
      reject(Object.assign(new Error((res.data&&res.data.detail)||'服务暂不可用，请稍后重试'),{status:res.statusCode}))
    }
    if(target){
      if(method==='PUT')return reject(new Error('云端测试版暂未开放穿着回访'))
      if(!wx.cloud||!wx.cloud.callContainer||!target.env||!target.service)return offline()
      return wx.cloud.callContainer({config:{env:target.env},path:'/api/v1'+path,method,data,
        header:{'X-WX-SERVICE':target.service,'content-type':'application/json'},success,fail:offline})
    }
    if(!wx.request)return offline()
    wx.request({url:'http://127.0.0.1:8765/api/v1'+path,method,data,timeout:5000,
      header:method==='PUT'?{'X-Demo-Role':'customer'}:{},success,fail:offline})
  })
}
async function connect(){
  try{return catalog((await request('/demo')).round)}
  catch(err){return catalog()}
}
const randomId=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)
const session=randomId()
function visitEvent(token,round){
  return {token,round,session,event_id:randomId(),entry:'wx'}
}
async function visit(data){
  try{await request('/public/visits','POST',data)}
  catch(err){
    if(!err.offline&&!(err.status>=500))throw err
    await request('/public/visits','POST',data)
  }
}
module.exports={...catalog(),catalog,connect,cloudTarget,request,visit,visitEvent,parseCode,isItemCode,questions,stages,eligible,trace,open,detail,wallet,scan,library}
