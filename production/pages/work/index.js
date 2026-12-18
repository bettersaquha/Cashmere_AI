const {roles,request,newDraft,net,payload,allowedKind,allowedDraft,statuses,stockHint,grams,eligible}=require('../../records')
const {storeData,scanToken,preview,retailBody}=require('../../retail')
const tokenKey='xy-staff-token'
const draftKey=profile=>'xy-staff-draft-'+profile.id+'-'+profile.role
const unauthorized=err=>err.status===401||err.status===403
function validProfile(profile){
  return profile&&Number.isInteger(profile.id)&&Object.keys(roles).includes(profile.role)&&profile.name&&profile.site
}
const titles={receive:'整单签收',sell:'确认销售',return:'原单退货'}
function draftSummary(draft,materials,role,shop){
  if(role==='retail')return preview(shop,draft)
  const {stage,steps=[]}=roles[role]
  const hint=lot=>lot?stockHint(materials,lot,stage):''
  const rows=draft&&draft.inputs||[]
  const total=rows.reduce((sum,row)=>sum+(grams(row.amount)||0),0)
  return {
    steps,available:materials.filter(row=>eligible(row,stage))
      .map(row=>({...row,title:row.lot+' · '+row.stage+' · '+row.remaining+' kg'})),
    stepIndex:draft?steps.indexOf(draft.step):-1,
    sourceHint:draft&&draft.linked?hint(draft.source_lot):'',
    inputHints:rows.map(row=>hint(row.lot)),total:(total/1000).toFixed(3)
  }
}

function initialState(){
  const now=new Date()
  return {
    code:'',loginError:'',signingIn:false,restoring:false,profile:null,role:'',job:null,
    tab:'home',filter:'',keyword:'',records:[],visible:[],pending:0,approved:0,
    online:false,round:null,draft:null,editing:false,busy:false,error:'',notice:'',
    net:'',date:now.getFullYear()+' 年 '+(now.getMonth()+1)+' 月 '+now.getDate()+' 日',
    refreshing:false,steps:[],titles,materials:[],available:[],stepIndex:-1,
    shop:null,piece:null,shipment:null,confirmation:'',stockList:[],events:[],
    expandedId:null,expandedItems:[],inputHints:[],sourceHint:'',total:''
  }
}

Page({
  data:initialState(),
  onLoad(){
    const token=wx.getStorageSync(tokenKey)
    this.session=token?{token}:null
    this.setData({...initialState(),restoring:!!token})
    if(token)return this.refresh()
  },
  onUnload(){this.session=null;this.fetchKey=null},
  onHide(){this.hidden=true},
  onShow(){if(this.hidden){this.hidden=false;if(this.session)return this.refresh()}},
  async onPullDownRefresh(){
    try{await this.refresh()}finally{wx.stopPullDownRefresh()}
  },
  inputCode(e){this.setData({code:e.detail.value,loginError:''})},
  async login(){
    if(this.session||this.data.signingIn)return
    const code=this.data.code.trim()
    if(!code)return this.setData({loginError:'请输入个人登录码'})
    const session=this.session={}
    this.setData({signingIn:true,loginError:''})
    try{
      const result=await request(null,'/staff/login',{code})
      if(this.session!==session)return
      if(!result.token||!validProfile(result.profile))throw new Error('暂时无法确认员工身份')
      wx.setStorageSync(tokenKey,result.token)
      session.token=result.token
      this.setData({signingIn:false,code:'',restoring:true})
      await this.refresh()
    }catch(err){
      if(this.session===session)this.lock(err.message)
    }
  },
  lock(loginError=''){
    this.session=null
    this.fetchKey=null
    this.setData({...initialState(),loginError})
    wx.removeStorageSync(tokenKey)
  },
  async logout(){
    const session=this.session
    this.lock()
    if(!session||!session.token)return
    try{await request(session.token,'/staff/logout',{})}
    catch(err){
      if(!this.session&&!unauthorized(err))this.setData({loginError:'本机已退出，服务端暂未确认退出。'})
    }
  },
  async refresh(){
    const session=this.session
    if(!session||!session.token)return
    const key=this.fetchKey={}
    this.setData({refreshing:true})
    try{
      const result=await request(session.token,'/records')
      if(this.session!==session||this.fetchKey!==key)return
      const profile=result.profile
      if(!validProfile(profile))return this.lock('员工身份无效，请重新登录')
      const {role}=profile
      const previous=this.data.profile
      const shop=role==='retail'?storeData(profile,result.retail):null
      const changed=!previous||draftKey(previous)!==draftKey(profile)||previous.site!==profile.site||
        (shop&&this.data.shop.store.id!==shop.store.id)
      if(changed&&previous)this.session={token:session.token}
      let draft=changed?wx.getStorageSync(draftKey(profile))||null:this.data.draft
      let notice=''
      if(changed&&draft&&(!allowedDraft(profile,draft)||shop&&draft.storeId!==shop.store.id)){
        const name=draftKey(profile)
        wx.setStorageSync(name+'-legacy',draft)
        wx.removeStorageSync(name)
        draft=null
        notice='旧草稿与当前岗位不符，已单独保存在本机，请核对历史记录后重新登记'
      }
      const records=shop?[]:result.records.filter(r=>r.role===role).map(r=>({...r,items:r.items||[],label:statuses[r.status]||r.status}))
      const materials=shop?[]:result.materials||[]
      this.setData({...(changed?initialState():{}),profile,role,job:roles[role],draft,
        round:result.round,records,online:true,notice,materials,restoring:false,shop,
        confirmation:changed||this.data.round!==result.round?'':this.data.confirmation,
        ...draftSummary(draft,materials,role,shop),
        pending:records.filter(r=>r.status==='pending').length,
        approved:records.filter(r=>r.status==='approved').length})
      this.filterList()
      return true
    }catch(err){
      if(this.session!==session||this.fetchKey!==key)return
      if(unauthorized(err))return this.lock('登录已失效，请重新输入个人登录码')
      this.setData({online:false,notice:err.message})
    }finally{
      if(this.fetchKey===key)this.setData({refreshing:false})
    }
  },
  navigate(e){
    const {tab,filter=''}=e.currentTarget.dataset
    this.setData({tab,filter,keyword:''})
    this.filterList()
    wx.pageScrollTo({scrollTop:0,duration:0})
  },
  search(e){this.setData({keyword:e.detail.value});this.filterList()},
  filterList(){
    const {records,keyword,filter,tab}=this.data
    const {shop}=this.data
    if(shop){
      const match=values=>values.join(' ').toLowerCase().includes(keyword.trim().toLowerCase())
      const stockList=shop.items.filter(r=>(filter==='available'?r.sellable:!filter||r.state===filter)&&match([r.lot,r.style,r.token,r.order,r.label]))
      const events=shop.history.filter(r=>match([r.token,r.order,r.operator,r.label,r.reason]))
      return this.setData({stockList,events})
    }
    const visible=records.filter(r=>(!filter||r.status===filter) &&
      (r.lot+' '+r.description+' '+(r.reason||'')+' '+r.items.join(' ')).toLowerCase().includes(keyword.trim().toLowerCase()))
    this.setData({visible:tab==='home'?visible.slice(0,3):visible,expandedId:null,expandedItems:[]})
  },
  toggleItems(e){
    const id=e.currentTarget.dataset.id
    const record=this.data.visible.find(r=>r.id===id)
    if(!record||this.data.expandedId===id)return this.setData({expandedId:null,expandedItems:[]})
    this.setData({expandedId:id,expandedItems:record.items})
  },
  persist(draft){
    const profile=this.data.profile
    if(!profile)return false
    this.setData({draft,error:'',net:draft&&this.data.role==='collector'?net(draft):'',
      ...draftSummary(draft,this.data.materials,profile.role,this.data.shop)})
    try{
      if(draft)wx.setStorageSync(draftKey(profile),draft)
      else wx.removeStorageSync(draftKey(profile))
      return true
    }catch(err){
      this.setData({error:'无法保存草稿，请检查设备空间'})
      return false
    }
  },
  create(e){
    const {draft,profile,round,shop,busy}=this.data
    if(!profile||busy)return
    const data=e&&e.currentTarget.dataset||{}
    const kind=data.kind||(profile.role==='collector'?undefined:roles[profile.role].kind)
    if(!allowedKind(profile.role,kind))return
    const next=draft||newDraft(profile,round,kind)
    if(shop&&!draft)Object.assign(next,{storeId:shop.store.id,token:data.token||'',order:data.order||''})
    this.persist(next)
    this.setData({editing:true})
  },
  edit(e){
    const {draft,busy}=this.data
    if(!draft||busy||draft.sent)return
    const field=e.currentTarget.dataset.field
    if(!Object.prototype.hasOwnProperty.call(draft,field)||['kind','request_id','round','storeId','inputs','sent','submittedBody'].includes(field))return
    if(field==='step'&&this.data.role!=='factory')return
    const value=field==='step'&&this.data.steps[e.detail.value]||e.detail.value
    this.persist({...draft,[field]:value})
  },
  switchSource(e){
    const {draft,busy}=this.data
    if(!draft||draft.sent||busy)return
    this.persist({...draft,linked:e.currentTarget.dataset.mode==='linked'})
  },
  editInput(e){
    const {index,field}=e.currentTarget.dataset
    this.setInput(Number(index),field,e.detail.value)
  },
  setInput(index,field,value){
    const {draft,busy}=this.data
    if(!draft||draft.sent||busy)return
    if(draft.kind==='receipt')return this.persist({...draft,linked:true,source_lot:value})
    const inputs=draft.inputs.map((row,i)=>index===i?{...row,[field]:value}:row)
    this.persist({...draft,inputs})
  },
  pickLot(e){
    const selected=this.data.available[e.detail.value]
    if(selected)this.setInput(Number(e.currentTarget.dataset.index),'lot',selected.lot)
  },
  addInput(){
    const {draft,busy}=this.data
    if(!draft||draft.sent||busy)return
    if(draft.inputs.length>=50)return this.setData({error:'最多添加 50 个投入批次'})
    const key=draft.inputs[draft.inputs.length-1].key+1
    this.persist({...draft,inputs:[...draft.inputs,{key,lot:'',amount:''}]})
  },
  removeInput(e){
    const {draft,busy}=this.data
    if(!draft||draft.sent||busy||draft.inputs.length<2)return
    const inputs=draft.inputs.filter((_,i)=>i!==Number(e.currentTarget.dataset.index))
    this.persist({...draft,inputs})
  },
  close(){if(!this.data.busy)this.setData({editing:false,error:''})},
  discard(){
    const session=this.session
    wx.showModal({title:'丢弃本机草稿？',content:'已发出的请求可能已提交，请先核对记录。此操作不会撤销服务端单据。',success:r=>{
      if(this.session===session&&r.confirm&&!this.data.busy&&this.persist(null))this.close()
    }})
  },
  scan(e){
    const session=this.session
    const {draft,editing,role,busy}=this.data
    if(!this.data.profile||busy||draft&&draft.sent)return
    if(draft&&!editing)return this.create()
    const index=Number(e&&e.currentTarget.dataset.index||0)
    wx.scanCode({success:r=>{
      const current=this.data.draft
      if(session!==this.session||this.data.busy||current&&current.sent||
        (current&&current.request_id)!==(draft&&draft.request_id))return
      const code=role==='retail'?scanToken(r.result):r.result.trim()
      if(!code||role!=='retail'&&!/^[A-Za-z0-9_-]{1,40}$/.test(code))return wx.showToast({title:role==='retail'?'请扫描单件或交接单编号':'请扫描批次编号',icon:'none'})
      if(!draft)this.create(e)
      const next=this.data.draft
      if(!next)return
      if(role==='retail'){
        if(next.kind==='receive'){
          const order=this.data.shop.orders.find(o=>o.code===code||o.items.includes(code))
          return this.persist({...next,order:order?order.code:code})
        }
        return this.persist({...next,token:code})
      }
      if(next.inputs||next.kind==='receipt')return this.setInput(index,'lot',code)
      this.persist({...next,[role==='collector'?'source':'lot']:code})
    },fail:r=>{if(!/cancel/i.test(r.errMsg))wx.showToast({title:'相机不可用，请手动录入',icon:'none'})}})
  },
  async submit(){
    const session=this.session
    let {role,draft,round,busy,piece,shipment}=this.data
    if(!session||!this.data.profile||!draft||busy)return
    this.setData({busy:true,error:''})
    try{
      const replay=draft.sent&&draft.submittedBody
      if(!round||!this.data.online||draft.round===null||!replay&&(draft.inputs||draft.kind==='receipt'||role==='retail')){
        const synced=await this.refresh()
        if(this.session!==session)return
        if(!synced)throw new Error('尚未核实最新记录，草稿已保留，请稍后重试')
        round=this.data.round
      }
      if(draft.round===null){
        const confirm=await new Promise(resolve=>wx.showModal({
          title:'核对离线草稿',
          content:'此草稿创建时未连接演示服务。请核对第 '+round+' 轮的'+roles[role].name+'记录，确认 '+(draft.source_lot||draft.source||draft.lot||'本单')+' 属于本轮且尚未提交。确认后需另行提交。',
          confirmText:'确认归属',cancelText:'暂不绑定',
          success:r=>resolve(r.confirm),fail:()=>resolve(false)
        }))
        if(!confirm||this.session!==session)return
        if(!this.data.online||this.data.round!==round)throw new Error('当前轮次已变化，请再次核对')
        this.persist({...draft,round})
        return
      }
      if(draft.round!==round)throw new Error('演示已重置，请丢弃旧草稿后重新录入')
      const {profile,shop}=this.data
      if(!allowedDraft(profile,draft)||shop&&shop.store.id!==draft.storeId)throw new Error('草稿与当前岗位不符，请重新录入')
      if(shop&&!replay){
        const receive=draft.kind==='receive'
        const before=receive?shipment:piece
        const after=receive?this.data.shipment:this.data.piece
        if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('门店记录已变化，请核对最新明细后重新确认')
      }
      // 回包丢失时原单可能已审批扣料，直接凭原请求体查询幂等结果。
      const body=replay||(shop?retailBody(shop,draft):payload(role,draft,this.data.materials))
      if(!this.persist({...draft,sent:true,submittedBody:body}))return
      const path=shop?'/retail/'+draft.kind:role==='collector'?'/receipts':'/records'
      const result=await request(session.token,path,body)
      if(this.session!==session)return
      if(shop?!result.status:!result.id)throw new Error('提交结果未知，请核对记录')
      this.persist(null)
      this.setData({editing:false,tab:'home',filter:'',keyword:''})
      if(shop){
        const label={receive:'已整单签收',sell:'已售出 · 销售单号',return:'已退货待验'}
        this.setData({confirmation:label[draft.kind]+' '+(result.order||body.order||body.token)})
      }else wx.showToast({title:replay?'原单已提交，请核对状态':'已提交，待企业审核',icon:'none'})
      await this.refresh()
    }catch(err){
      if(this.session!==session)return
      if(unauthorized(err))return this.lock('登录已失效，请重新输入个人登录码')
      if(err.status===400||err.status===409)this.persist({...draft,sent:false,submittedBody:null})
      this.setData({error:err.message})
    }
    finally{if(this.session===session)this.setData({busy:false})}
  }
})
