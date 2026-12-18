const db=require('../../store')
const theme=require('../../theme')
theme.page({
  data:{report:null,loading:false,error:''},
  onLoad(q){this.id=db.parseCode(q.id);this.reportId=q.report;this.round=Number(q.round)||null},
  onShow(){
    if(this.id===undefined)return
    this.stopPolling()
    this.timer=setInterval(()=>{if(!this.fetchKey)this.verify(true)},3000)
    return this.refresh()
  },
  stopPolling(){
    clearInterval(this.timer)
    this.fetchKey=null
  },
  onHide(){this.stopPolling();this.setData({report:null})},
  onUnload(){this.stopPolling()},
  refresh(){return this.verify(false)},
  async verify(silent){
    const key=this.fetchKey={}
    if(!silent)this.setData({loading:true,report:null,error:''})
    try{
      if(!this.id||!this.reportId)throw new Error('报告编号无效')
      const report=await db.request('/public/items/'+this.id+'/reports/'+encodeURIComponent(this.reportId))
      if(this.fetchKey!==key)return
      if(report.id!==this.reportId)throw new Error('报告版本待核实')
      if(this.round&&report.round!==this.round)throw new Error('演示已重置，请重新扫码')
      this.round=report.round
      this.setData({report,loading:false,error:''})
    }catch(err){
      if(this.fetchKey===key)this.setData({report:null,loading:false,error:err.message})
    }finally{
      if(this.fetchKey===key)this.fetchKey=null
    }
  },
  scan:db.scan
})
