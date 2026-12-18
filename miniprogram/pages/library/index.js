const db=require('../../store')
const theme=require('../../theme')
const guides=require('../../care')
theme.page({
 data:{type:'',entries:[],openIndex:-1,loading:true},wallet:db.wallet,library:db.library,detail:db.detail,
 onLoad(q){
   const type=q.type
   wx.setNavigationBarTitle({title:({notes:'穿着记录',coupons:'优惠券',care:'清洗和保养',owned:'已购衣物',help:'绒柜与回访说明'})[type]||'我的'})
   this.setData({type,entries:type==='care'?guides:[],loading:type!=='care'&&type!=='help'})
 },
 async onShow(){
   if(this.data.type==='care'||this.data.type==='help')return
   const catalog=await db.connect()
   this.round=catalog.round
   if(this.data.type==='owned')return this.setData({entries:catalog.owned,loading:false})
   const notes=this.data.type==='coupons'?catalog.coupons():catalog.state().notes
   this.setData({entries:notes.map(n=>({...n,p:catalog.lookup(n.id)})),loading:false})
 },
 toggle(e){
   const index=Number(e.currentTarget.dataset.index)
   this.setData({openIndex:this.data.openIndex===index?-1:index})
 },
 record(e){const row=e.currentTarget.dataset;db.open('wear','?id='+row.id+'&stage='+row.stage+'&round='+this.round)}
})
