// 微信原生导航栏只能使用纯色。内容页、底栏和预览共用同一份色值。
const palettes = [
  {
    id:'charcoal', name:'炭灰', label:'炭灰暖白',
    bar:'#302E29', paper:'#F8F6F0', ink:'#302E29', quiet:'#6A635B',
    clay:'#834C35', line:'#D9D3C9', linen:'#EFE8DC', metal:'#BE9572',
    inactive:'#CDC8BE', active:'#FFF9EF'
  },
  {
    id:'mist', name:'雾紫', label:'雾紫柔粉',
    bar:'#6E5A7A', paper:'#E9D8DE', ink:'#392E40', quiet:'#59495F',
    clay:'#61456D', line:'#C9B4C1', linen:'#F6E9EF', metal:'#BFE3F5',
    inactive:'#F3E5ED', active:'#FFFFFF', icon:'#BFE3F5', seal:'#BFE3F5'
  },
  {
    id:'pine', name:'松绿', label:'松绿象牙',
    bar:'#1C3B33', paper:'#EDE4D3', ink:'#1C3B33', quiet:'#4F5E54',
    clay:'#714F25', line:'#CBC3AC', linen:'#F8EFDC', metal:'#B08D57',
    inactive:'#D4DAD0', active:'#F5D7A5', icon:'#B08D57', seal:'#1C3B33', monogram:'#F5D7A5'
  },
  {
    id:'camel', name:'暖驼', label:'暖驼渐变',
    bar:'#664727', paper:'#E0D3C6', ink:'#3E2919', quiet:'#57412B',
    clay:'#573B1F', line:'#B79C7C', linen:'#F0E3D5', metal:'#A78A68',
    inactive:'#EDE3D8', active:'#FFFFFF', icon:'#E9B17C',
    ground:'linear-gradient(158deg,#E0D3C6 12%,#C9B398 100%)',
    action:'linear-gradient(105deg,#664727,#795635 72%,#86633F)',
    seal:'linear-gradient(135deg,#E9B17C,#CE9E6E)', monogram:'#462B16',
    ribbon:'linear-gradient(100deg,#95754E,#B79C7C,#A78A68)'
  }
]
const storageKey='xy-palette'
function selected(){
  const id=wx.getStorageSync(storageKey)
  return palettes.find(p=>p.id===id)||palettes[0]
}
function style(p){
  const colors={
    paper:p.paper,ink:p.ink,quiet:p.quiet,clay:p.clay,line:p.line,linen:p.linen,
    bar:p.bar,ground:p.ground||p.paper,action:p.action||p.bar,
    metal:p.metal,seal:p.seal||p.linen,monogram:p.monogram||p.clay,
    ribbon:p.ribbon||p.metal,active:p.active,inactive:p.inactive
  }
  return Object.entries(colors).map(([k,v])=>'--'+k+':'+v+';').join('')
}
function tabIcons(p,index){
  const base='assets/'+['brand','wallet','me'][index]
  return {index,iconPath:base+'.png',selectedIconPath:base+'-'+p.id+'.png'}
}
function syncTab(page,p){
  if(!page.data.activeTab||!page.getTabBar)return
  const nav=page.getTabBar()
  if(!nav)return
  nav.setData({
    activeTab:page.data.activeTab,
    paper:p.id==='camel'?'#C9B398':p.paper,
    barColor:p.id==='charcoal'?'#211e28':p.bar,
    accent:p.id==='charcoal'?'#d68458':p.metal
  })
}
function apply(page){
  const p=selected()
  if(page.data.themeId!==p.id)page.setData({themeId:p.id,pageStyle:style(p)})
  const cabinet=page.data.cabinet
  wx.setNavigationBarColor(cabinet?{frontColor:'#000000',backgroundColor:p.paper}:{frontColor:'#ffffff',backgroundColor:p.bar})
  wx.setBackgroundColor({backgroundColor:p.paper})
  syncTab(page,p)
}
function page(definition,activeTab=''){
  const onShow=definition.onShow
  const p=selected()
  definition.data={...definition.data,activeTab,themeId:p.id,pageStyle:style(p)}
  if(activeTab){
    const onReady=definition.onReady
    definition.onReady=function(){
      syncTab(this,selected())
      if(onReady)return onReady.call(this)
    }
  }
  definition.onShow=function(){
    apply(this)
    if(onShow)return onShow.call(this)
  }
  Page(definition)
}
function choose(e){
  const id=e.currentTarget.dataset.id
  if(!palettes.some(p=>p.id===id))return
  try{wx.setStorageSync(storageKey,id)}
  catch(err){wx.showToast({title:'配色未保存，请检查设备空间',icon:'none'});return}
  apply(this)
}
module.exports={palettes,page,choose,style,tabIcons,storageKey}
