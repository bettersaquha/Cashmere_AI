const db=require('../../store')
const theme=require('../../theme')
function sampleStations(p){
  return [
    {name:'成品整理',date:p.date,code:p.batch,description:p.finish},
    {name:'单件归档',date:p.date,code:p.id,description:p.color+' · '+p.size+'，归入成品批次 '+p.batch+'。'}
  ].map(r=>({...r,codes:r.code,records:[{...r,source:'样衣模拟记录'}]}))
}
theme.page({
  data:{stations:[],p:null,steps:[],reports:[],origin:null,version:null,active:-1,recorded:false,offline:false,loading:false,error:'',
    visitError:'',rescan:false,sending:false},
  onLoad(q){
    this.id=db.parseCode(q.q||q.scene||q.id)
    this.scanned=!!(q.from==='scan'||q.q||q.scene)
    if(db.cloudTarget()&&!this.scanned&&q.sample==='1')this.sample=db.catalog().wardrobe.find(p=>p.sample&&p.id===this.id)
  },
  onShow(){if(this.id!==undefined)return this.refresh()},
  async refresh(){
    const id=this.id
    if(!id)return this.setData({error:'未找到衣物编号'})
    if(this.sample){
      const p=this.sample
      return this.setData({p,cloudTest:true,stations:sampleStations(p)})
    }
    const key=this.fetchKey={}
    this.setData({p:null,origin:null,reports:[],steps:[],stations:[],version:null,loading:true,error:'',offline:false,active:-1})
    let catalog,p,steps,origin=null,reports=[],version=null,readOnly=false
    try{
      const item=await db.request('/public/items/'+id)
      if(this.fetchKey!==key)return
      catalog=db.catalog(item.round)
      const product=catalog.lookup(id)
      if(item.status!=='published'||item.display_code!==id||(!product&&!db.isItemCode(id)))throw new Error('暂未公开这件衣物')
      p={...product,id,name:item.style,batch:item.finished_lot}
      steps=item.steps.map(row=>({...row,name:row.stage,code:row.lot,upstream:(row.parents||[]).join('、')}))
      version=item.version
      origin={...item.origin,places:item.origin.declared.join('、')||'暂无声明'}
      reports=item.reports
      this.round=item.round
      readOnly=item.read_only===true
      if(this.scanned&&!readOnly&&!this.visitEvent){
        this.visitEvent=db.visitEvent(id,item.round)
        this.retryVisit()
      }else if(this.visitEvent&&this.visitEvent.round!==item.round){
        this.setData({visitError:'演示已重置，请重新扫码。',rescan:true})
      }
    }catch(err){
      if(this.fetchKey!==key)return
      if(!err.offline||!db.lookup(id))return this.setData({loading:false,error:err.message})
      catalog=db
      this.round=0
      p=db.lookup(id)
      steps=db.trace(p)
      origin=p.batch==='C-09'?{input_lots:2,unknown_lots:1,places:'鄂托克旗（来源甲）'}:{input_lots:0,unknown_lots:0,places:'暂无声明'}
    }
    if(this.scanned||!p.sold)catalog.remember(id)
    // 按已发布的父子关系和日期展示工序，原始步骤保持可追溯。
    const stations=[]
    for(const row of steps){
      const last=stations[stations.length-1]
      const record={...row,place:row.place||'',upstream:row.upstream||'',source:row.source||''}
      const previous=last&&last.records[last.records.length-1]
      if(last&&last.date===row.date&&(previous.name===row.name||(row.name==='加工'&&row.upstream===previous.code))){
        last.records.push(record)
        last.codes+=(row.upstream===previous.code?' → ':'、')+row.code
      }else stations.push({name:row.name,date:row.date,codes:row.code,records:[record]})
    }
    // 单一成品批的模拟整理与归档说明不覆盖以后补录的真实工序。
    if(p.finish&&catalog.lookup(id).batch===p.batch&&steps.length===1&&steps[0].code===p.batch){
      stations.splice(0,stations.length,...sampleStations(p))
    }
    this.setData({p,steps,stations,origin,reports,version,readOnly,loading:false,offline:!catalog.round,cloudTest:!!db.cloudTarget(),
      recorded:catalog.state().notes.some(n=>n.id===id)})
  },
  async retryVisit(){
    if(!this.visitEvent||this.visited||this.data.sending||this.data.rescan)return
    this.setData({sending:true})
    try{
      await db.visit(this.visitEvent)
      this.visited=true
      if(!this.data.rescan)this.setData({visitError:''})
    }catch(err){
      const rescan=err.status===409||this.data.rescan
      this.setData({rescan,visitError:rescan?'演示已重置，请重新扫码。':'扫码统计未确认，仍可查看衣物资料。'})
    }finally{this.setData({sending:false})}
  },
  toggle(e){const i=e.currentTarget.dataset.i;this.setData({active:this.data.active===i?-1:i})},
  quality(e){db.open('quality','?id='+this.id+'&round='+this.round+'&report='+encodeURIComponent(e.currentTarget.dataset.report))},
  wallet:db.wallet,scan:db.scan,
  wear(){db.open('wear','?id='+this.id+'&round='+this.round)}
})
