const roles = {
  herder:{name:'牧民',kind:'shear',action:'登记抓绒',label:'抓绒批次',unit:'抓绒量',options:['B-16 羊群','B-12 羊群','B-07 羊群'],icon:'Layers'},
  collector:{name:'收绒',kind:'receipt',action:'新建收购单',label:'收购单',icon:'Warehouse',stage:'抓绒'},
  factory:{name:'分梳',kind:'process',action:'分梳投料',label:'分梳工单',unit:'产出量',options:['原绒分梳'],icon:'ClipboardCheck',stage:'收购',steps:['并批','分梳']},
  spinner:{name:'纺纱',kind:'process',action:'纺纱投料',label:'纺纱工单',icon:'Layers',stage:'分梳',steps:['纺纱'],art:'factory'},
  garment:{name:'成衣制造',kind:'finished',action:'成衣下线',label:'成衣工单',icon:'ClipboardCheck',stage:'纺纱',steps:['成衣'],art:'factory'},
  retail:{name:'零售',kind:'sell',action:'确认销售',label:'门店流水',icon:'Warehouse',art:'collector'}
}
const retailActions=['receive','sell','return']
function allowedKind(role,kind){
  return role==='retail'?retailActions.includes(kind):roles[role].kind===kind||
    role==='factory'&&kind==='report'||role==='collector'&&kind===undefined
}
function allowedDraft(profile,draft){
  const {role}=profile
  const {kind,step,inputs,sent,submittedBody:body}=draft
  const report=role==='factory'&&kind===undefined&&!inputs&&Number(draft.option)===0
  if(!draft.request_id||(!report&&!allowedKind(role,kind)))return false
  if(sent&&(!body||body.request_id!==draft.request_id||body.round!==draft.round))return false
  if(role==='retail'){
    if(draft.site!==profile.site||!draft.storeId||
      ![draft.token,draft.order,draft.reason].every(v=>typeof v==='string'))return false
    if(!sent)return true
    return kind==='receive'?body.order===draft.order.trim()&&!body.token:
      body.token===draft.token.trim()&&(kind==='sell'?!body.order:body.order===draft.order.trim()&&body.reason===draft.reason.trim())
  }
  if(typeof draft.site!=='string')return false
  if(kind==='process'||kind==='finished'){
    return roles[role].steps.includes(step)&&Array.isArray(inputs)&&inputs.length>0&&inputs.length<=50&&
      inputs.every(row=>row&&typeof row.lot==='string'&&typeof row.amount==='string')&&
      (!sent||body.details&&body.details.kind===kind&&body.details.step===step&&body.lot===draft.lot.trim())
  }
  return !inputs&&(!sent||(kind==='shear'?body.details&&body.details.kind===kind:!body.details))
}
const statuses={
  pending:'待审核',approved:'已确认',frozen:'已冻结',available:'可用',exhausted:'已耗尽',
  returned:'已退货',scrapped:'已报废',restricted:'限制使用',rejected:'已退回'
}
function request(token,path,data){
  return new Promise((resolve,reject)=>wx.request({
    url:'http://127.0.0.1:8765/api/v1'+path, timeout:6000,
    header:token?{Authorization:'Bearer '+token}:{},method:data?'POST':'GET',data,
    success(res){
      if(res.statusCode>=200 && res.statusCode<300) return resolve(res.data)
      reject(Object.assign(new Error(res.data&&res.data.detail || '服务暂不可用，请稍后重试'),{status:res.statusCode}))
    },
    fail(){reject(new Error('未连接本地服务，请检查网络后重试'))}
  }))
}
function today(){
  const now=new Date()
  return [now.getFullYear(),('0'+(now.getMonth()+1)).slice(-2),('0'+now.getDate()).slice(-2)].join('-')
}
function newDraft(profile,round,kind){
  const {role,site}=profile
  const base={round,request_id:'wx-'+Date.now()+'-'+Math.random().toString(36).slice(2),site}
  const date=today()
  if(role==='retail')return {...base,kind,token:'',order:'',reason:''}
  if(kind==='shear')return {...base,kind,date,lot:'',herd:'',weight:'',proof:'',remark:''}
  if(kind==='receipt')return {...base,kind,date,source:'',source_lot:'',linked:false,operator:'',proof:'',gross:'',tare:'0'}
  if(kind==='process'||kind==='finished'){
    const work={...base,kind,date,lot:'',team:'',order:'',inputs:[{key:0,lot:'',amount:''}],qty:''}
    if(role==='spinner')return {...work,step:'纺纱',loss:'',yarn_count:'',plies:'',color:''}
    return kind==='process'?{...work,step:'分梳',loss:''}:{...work,step:'成衣',style:'',size:'',color:'',weaving:''}
  }
  // 保留原简易报工和旧版草稿格式。
  return role==='collector'
    ? {...base,source:'GZ-'+base.request_id.slice(-10).toUpperCase(),gross:'',tare:'0'}
    : {...base,lot:'',weight:'',option:0,remark:''}
}
function grams(value){
  if(!/^\d{1,8}(\.\d{1,3})?$/.test(value)||Number(value)>99999999) return null
  const [kg,g='']=value.split('.')
  return Number(kg)*1000+Number((g+'000').slice(0,3))
}
function net(draft){
  const gross=grams(draft.gross),tare=grams(draft.tare)
  return gross===null || tare===null || gross<=tare ? '' : ((gross-tare)/1000).toFixed(3)
}
function required(value,label){
  const text=String(value||'').trim()
  if(!text)throw new Error('请填写'+label)
  return text
}
function code(value,label){
  const text=required(value,label)
  if(!/^[A-Za-z0-9_-]{1,40}$/.test(text))throw new Error(label+'限 1–40 位英文字母、数字、横线或下划线')
  return text
}
function operationDate(value){
  const parsed=new Date(value+'T00:00:00Z')
  if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==value)throw new Error('请核对业务日期')
  if(value>today())throw new Error('作业日期不能晚于今天')
  return value
}
function eligible(row,stage){
  return row.status==='available'&&row.unit==='kg'&&row.remaining>0&&row.stage===stage
}
function stockHint(materials,lot,stage){
  const row=materials.find(m=>m.lot===lot.trim())
  if(!row||row.stage!==stage)return '请核对批号，仅可使用已放行的'+stage+'批'
  return [row.stage,row.status==='pending'?'待检':statuses[row.status]||'状态未知','余量 '+row.remaining+' '+row.unit].join(' · ')
}
function checkStock(materials,lot,amount,stage){
  const row=materials.find(m=>m.lot===lot)
  if(!row||!eligible(row,stage))throw new Error(lot+' 不可用，'+stockHint(materials,lot,stage))
  if(!grams(String(row.remaining))||grams(String(row.remaining))<amount)throw new Error(lot+' 余量不足')
}
function workOrder(role,draft,materials){
  const {kind,site,step,date}=draft
  const team=required(draft.team,'班组或设备')
  const order=code(draft.order,'工单号')
  if(order===draft.lot.trim())throw new Error('工单号不能与产出批号相同')
  if(!draft.inputs.length||draft.inputs.length>50)throw new Error('请录入 1–50 个投入批次')
  const seen=new Set()
  let total=0
  const inputs=draft.inputs.map(row=>{
    const lot=code(row.lot,'投入批号')
    if(seen.has(lot))throw new Error('同一批次不能重复投料，请合并用量')
    if(lot===order)throw new Error('工单号不能与投入批号相同')
    if(lot===draft.lot.trim())throw new Error('投入和产出不能使用同一批号')
    seen.add(lot)
    const amount=grams(row.amount)
    if(!amount)throw new Error('投入量必须为正数，最多三位小数')
    checkStock(materials,lot,amount,roles[role].stage)
    total+=amount
    return {lot,amount:row.amount}
  })
  const details={kind,site:site.trim(),date,step,team,order,inputs}
  if(kind==='finished'){
    if(draft.weaving.trim())details.weaving=draft.weaving.trim()
    if(!/^[1-9]\d{0,2}$/.test(draft.qty)||Number(draft.qty)>200)throw new Error('完成件数限 1–200 件')
    return {...details,qty:Number(draft.qty),style:required(draft.style,'款号'),color:required(draft.color,'颜色'),size:required(draft.size,'尺码')}
  }
  if(role==='spinner'){
    details.yarn_count=required(draft.yarn_count,'纱支')
    details.plies=required(draft.plies,'股数')
    details.color=required(draft.color,'色号')
  }
  if(step==='并批'&&inputs.length<2)throw new Error('并批至少需要两批不同的原料')
  const qty=grams(draft.qty),loss=grams(draft.loss)
  if(!qty||loss===null||qty+loss!==total)throw new Error('请核对产出与损耗之和，投入共 '+(total/1000).toFixed(3)+' kg')
  return {...details,qty:draft.qty,loss:draft.loss}
}
function payload(role,draft,materials=[]){
  const {round,request_id}=draft
  const site=draft.site.trim()
  if(!site)throw new Error('请补充站点')
  if(draft.kind)operationDate(draft.date)
  if(role==='collector'){
    const source=draft.linked?code(draft.source_lot,'抓绒批号'):required(draft.source,'来源')
    if(!net(draft))throw new Error('毛重须大于皮重，重量最多保留三位小数')
    const body={round,request_id,site,source,gross:draft.gross,tare:draft.tare}
    if(draft.kind==='receipt'){
      body.operator=required(draft.operator,'交接人')
      body.date=draft.date
      body.proof=required(draft.proof,'凭证编号')
      if(draft.linked){
        checkStock(materials,source,grams(net(draft)),roles[role].stage)
        body.source_lot=source
      }else if(materials.some(row=>row.lot===source)){
        throw new Error('该来源已登记，请选择关联抓绒批')
      }
    }
    return body
  }
  const lot=code(draft.lot,'批次号')
  if(draft.inputs)return {round,request_id,lot,details:workOrder(role,draft,materials)}
  if(!grams(draft.weight))throw new Error('请输入正数重量，最多保留三位小数')
  const {options,unit}=roles[role]
  if(draft.kind==='shear'){
    const herd=required(draft.herd,'羊群或来源说明')
    const proof=required(draft.proof,'凭证编号')
    const {kind,date,weight}=draft
    const remark=draft.remark.trim()
    return {round,request_id,lot,description:[site,herd,unit+' '+weight+' kg',remark].filter(Boolean).join(' · '),
      details:{kind,site,herd,date,weight,proof,remark}}
  }
  if(role!=='factory')throw new Error('仅限工厂员工填写报工记录')
  const description=[site,options[draft.option],unit+' '+draft.weight+' kg',draft.remark.trim()].filter(Boolean).join(' · ')
  return {round,request_id,lot,description}
}
module.exports={roles,request,newDraft,net,payload,allowedKind,allowedDraft,statuses,stockHint,grams,eligible}
