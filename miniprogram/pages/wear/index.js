const db=require('../../store')
const theme=require('../../theme')
theme.page({
 data:{p:null,note:null,questions:db.questions,answers:[],remark:'',error:'',busy:false,offline:false,loading:true,
   stages:[],stage:'',editing:false,hasCoupon:false},
 onLoad(q){this.id=db.parseCode(q.id);this.preferred=q.stage||'';this.expected=q.round===undefined?null:Number(q.round)},
 async onShow(){
   if(db.cloudTarget())return this.setData({loading:false,p:null,error:'云端测试版暂未开放穿着回访'})
   if(this.data.busy)return
   const key=this.loadKey={}
   const cat=await db.connect()
   if(this.loadKey!==key)return
   if(this.expected!==null&&this.expected!==cat.round){
     this.setData({p:null,loading:false,note:null,answers:[],remark:'',error:'演示环境已变化，请从绒柜重新打开。'});return
   }
   const p=cat.lookup(this.id)
   const stages=db.eligible(p,cat.round)
   if(this.catalog&&this.catalog.round!==cat.round)this.setData({answers:[],remark:'',error:'',editing:false})
   this.catalog=cat
   this.setData({p:stages.length?p:null,stages,loading:false,offline:!cat.round})
   if(!stages.length)return
   const stage=stages.find(s=>s.key===(this.data.stage||this.preferred))||stages[stages.length-1]
   this.selectStage(stage.key)
 },
 selectStage(stage){
   const cat=this.catalog
   if(!cat||!this.data.stages.some(s=>s.key===stage))return
   const note=cat.state().notes.find(n=>n.id===this.id&&n.stage===stage)||null
   this.setData({stage,note,answers:[],remark:'',error:'',editing:false,hasCoupon:cat.coupons().some(n=>n.id===this.id)})
 },
 switchStage(e){
   const stage=e.currentTarget.dataset.stage
   if(this.data.busy||stage===this.data.stage)return
   if(this.data.editing||this.data.answers.length||this.data.remark){
     wx.showModal({title:'切换回访阶段？',content:'未保存的内容将丢失。',success:r=>{if(r.confirm)this.selectStage(stage)}})
   }else this.selectStage(stage)
 },
 edit(){
   const n=this.data.note
   if(n)this.setData({answers:n.answers.slice(),remark:n.remark||'',editing:true,error:''})
 },
 cancel(){if(!this.data.busy)this.selectStage(this.data.stage)},
 choose(e){
   if(this.data.busy)return
   const {i,value}=e.currentTarget.dataset,answers=this.data.answers.slice()
   answers[i]=value;this.setData({answers,error:''})
 },
 remark(e){this.setData({remark:e.detail.value})},
 async save(){
   const {p,note,answers,busy,stage,editing}=this.data
   if(!p||(note&&!editing)||busy)return
   const i=db.questions.findIndex((q,j)=>!q.options.includes(answers[j]))
   if(i>=0){this.setData({error:'请补充回答「'+db.questions[i].label+'」'});return}
   const cat=this.catalog,remark=this.data.remark.trim()
   if(note&&note.answers.every((a,j)=>a===answers[j])&&(note.remark||'')===remark){this.cancel();return}
   this.setData({busy:true,error:''})
   try{
     if(cat.round){
       const labels=['起球','掉绒','复购意愿','穿着天数','清洗次数']
       const feedback=answers.map((answer,index)=>labels[index]+' · '+answer)
       if(remark)feedback.push(remark)
       const result=await db.request('/me/sale-items/'+p.id+'/feedback/'+stage,'PUT',{round:cat.round,answers:feedback})
       if(!result.saved)throw new Error('未能确认提交，请稍后重试')
     }
     if(!cat.submit(p.id,answers,remark,stage))throw new Error(cat.round?'服务已确认，本机记录未更新。请检查存储空间。':'保存失败，请检查存储空间。')
     this.selectStage(stage)
     wx.pageScrollTo({scrollTop:0,duration:0})
   }catch(err){this.setData({error:err.message})}
   finally{this.setData({busy:false})}
 },
 wallet:db.wallet,library:db.library,
 report(){db.open('report','?id='+this.id+'&stage='+this.data.stage+'&round='+this.catalog.round)}
})
