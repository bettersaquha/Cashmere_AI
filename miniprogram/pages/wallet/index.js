const db=require('../../store')
const theme=require('../../theme')

function stack(rows,position){
  return rows.slice(position).concat(rows.slice(0,position)).slice(0,3)
}
function point(touch){
  return [touch.clientX,touch.clientY]
}
theme.page({
  data:{
    cabinet:true,top:16,barHeight:34,filters:['全部','羊绒衫','开衫','围巾'],filter:'全部',
    rows:db.wardrobe,cards:stack(db.wardrobe,0),position:0,items:db.owned,recent:[],
    flat:false,history:false,dragStyle:'',dragging:false
  },
  onLoad(){
    const rect=wx.getMenuButtonBoundingClientRect&&wx.getMenuButtonBoundingClientRect()
    if(rect&&rect.height>0)this.setData({top:rect.top,barHeight:rect.height})
  },
  async onShow(){
    const key=this.refreshKey={}
    const catalog=await db.connect()
    if(this.refreshKey!==key)return
    this.catalog=catalog
    this.render(this.data.filter,this.data.position)
  },
  onHide(){this.refreshKey=null;this.resetDrag()},
  onUnload(){clearTimeout(this.timer)},
  render(filter,position){
    const catalog=this.catalog||db
    const s=catalog.state()
    const rows=catalog.wardrobe.filter(p=>filter==='全部'||p.category===filter)
    if(position>=rows.length)position=0
    this.setData({items:catalog.owned,rows,filter,position,cards:stack(rows,position),
      recent:s.recent.map(catalog.recentItem).filter(Boolean),flat:s.flat})
  },
  filterBy(e){this.selectFilter(e.currentTarget.dataset.name)},
  selectFilter(name){
    this.resetDrag()
    this.render(name,0)
    this.setData({history:false})
  },
  layout(){
    this.resetDrag()
    if(this.catalog&&this.catalog.update({flat:!this.data.flat})){
      this.setData({history:false,flat:!this.data.flat})
    }
  },
  history(){this.resetDrag();this.setData({history:!this.data.history})},
  clear(){if(this.catalog&&this.catalog.update({recent:[]}))this.setData({recent:[]})},
  resetCabinet(){this.selectFilter('全部')},
  detail(e){
    if(!this.busy&&Date.now()>(this.suppressUntil||0))db.detail(e)
  },
  start(e){
    if(this.busy||this.data.rows.length<2||e.touches.length!==1)return
    this.origin=point(e.touches[0])
    this.lastFrame=0
  },
  move(e){
    if(!this.origin||e.touches.length!==1)return
    const [x,y]=point(e.touches[0])
    const dx=x-this.origin[0],dy=y-this.origin[1]
    if(Math.abs(dx)+Math.abs(dy)<6||Date.now()-this.lastFrame<24)return
    this.lastFrame=Date.now()
    this.setData({dragging:true,dragStyle:'transform:translate3d('+dx*.62+'px,'+dy*.62+'px,0) rotate('+dx*.028+'deg)'})
  },
  end(e){
    if(!this.origin)return
    const [x,y]=point(e.changedTouches[0])
    const dx=x-this.origin[0],dy=y-this.origin[1]
    this.origin=null
    const delta=Math.abs(dy)>=Math.abs(dx)?dy:dx
    if(Math.abs(delta)<38)return this.resetDrag()
    this.suppressUntil=Date.now()+340
    this.turn(delta<0?1:-1,Math.abs(dy)>=Math.abs(dx))
  },
  next(){this.turn(1,true)},
  previous(){this.turn(-1,true)},
  turn(direction,vertical){
    const {rows,position}=this.data
    if(this.busy||rows.length<2)return
    this.busy=true
    const shift=vertical?'translateY('+(-direction*24)+'%)':'translateX('+(-direction*48)+'%)'
    this.setData({dragging:false,dragStyle:'opacity:0;transform:'+shift+' rotate('+(-direction*6)+'deg)'})
    this.timer=setTimeout(()=>{
      const index=(position+direction+rows.length)%rows.length
      this.busy=false
      this.setData({position:index,cards:stack(rows,index),dragStyle:''})
    },200)
  },
  resetDrag(){
    clearTimeout(this.timer)
    this.origin=null
    this.busy=false
    if(this.data.dragStyle)this.setData({dragStyle:'',dragging:false})
  }
},'wallet')
