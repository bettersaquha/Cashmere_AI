const db=require('../../store')
const theme=require('../../theme')
theme.page({
 data:{note:null,versions:[],loading:true},
 onLoad(q){this.query=q},
 async onShow(){
   const cat=await db.connect(),q=this.query||{}
   const note=cat.round===Number(q.round)&&cat.state().notes.find(n=>n.id===q.id&&n.stage===q.stage)
   const versions=note?[note,...note.history.slice().reverse()].map(n=>({
     date:n.date,revision:n.revision,remark:n.remark,summary:n.answers.map((v,i)=>['起球','掉绒','复购意愿','穿着天数','清洗次数'][i]+' · '+v).join('，')
   })):[]
   this.setData({note:note||null,versions,loading:false})
 },
 wallet:db.wallet
})
