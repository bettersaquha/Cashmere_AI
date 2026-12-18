const assert=require('node:assert/strict')
const fs=require('node:fs')
const db=require('../miniprogram/store')
let storage
global.wx={getStorageSync:()=>structuredClone(storage), setStorageSync:(_,v)=>{storage=structuredClone(v)}}
const answers=['明显','少量','不愿意','31 至 60 天','1 至 3 次']
const app=require('../miniprogram/app.json')
for (const path of app.pages) {
  const template=fs.readFileSync('miniprogram/'+path+'.wxml','utf8')
  assert.doesNotMatch(template,/鉴真|认证|区块链/)
  global.Page=p=>{for(const [,event] of template.matchAll(/bindtap="(\w+)"/g))assert.equal(typeof p[event],'function',event)}
  require('../miniprogram/'+path+'.js')
}
for (const p of db.products){
 assert.equal(db.trace(p).length,p.batch==='C-09'?5:1)
 assert.ok(fs.existsSync('miniprogram/assets/'+p.photo+'.jpg'))
}
db.remember('G-0321');db.remember('G-0321');db.remember('fake')
assert.deepEqual(db.state().recent,['G-0321'])
assert.equal(db.owned.length,4)
assert.equal(db.submit('G-0321',answers),false)
assert.equal(db.submit('G-0286',[]),false)
assert.equal(db.submit('G-0286',answers),true)
assert.equal(db.submit('G-0286',answers),false)
assert.equal(db.state().notes.length,1)
assert.equal(db.lookup('G-0287').batch,'C-09')
assert.equal(db.submit('G-0287',answers),false)
assert.deepEqual(db.trace(db.lookup('G-0286')).map(r=>r.code),['GZ-01、GZ-02','SG-01、SG-02','M-01 → D-07','W-18 → T-18','F-09 → C-09'])
assert.match(db.trace(db.lookup('G-0286'))[0].description,/产区待确认/)
assert.equal(db.submit('G-0286',answers,'袖口起球','long'),true)
assert.equal(db.submit('G-0286',answers,'袖口起球','long'),false)
assert.equal(db.state().notes[0].revision,2)
assert.equal(db.state().notes[0].history.length,1)
assert.equal(db.submit('G-0286',answers,'','first'),true)
assert.equal(db.state().notes.length,2)
assert.equal(db.coupons().length,1)
assert.equal(db.submit('G-0286',answers,'','year1'),true)
assert.equal(db.state().notes.length,3)
assert.equal(db.coupons().length,1)
assert.equal(db.submit('G-0517',answers,'','long'),false)
assert.equal(db.submit('G-0517',answers,'','year1'),true)
assert.equal(db.coupons().length,2)
console.log('Passed: ownership, mixed sources, stage eligibility, one effective note per stage, revision history and voucher deduplication.')

const theme=require('../miniprogram/theme')
const vm=require('node:vm')
const store=new Map()
let bar,tab
Object.assign(global.wx,{
 getStorageSync:key=>store.get(key),
 setStorageSync:(key,val)=>store.set(key,val),
 setNavigationBarColor:opt=>{bar=opt.backgroundColor},
 setBackgroundColor:()=>{}
})
assert.equal(app.window.navigationBarBackgroundColor,app.tabBar.backgroundColor)
assert.equal(app.tabBar.backgroundColor,theme.palettes[0].bar)
function luminance(hex){
 return hex.slice(1).match(/../g).reduce((sum,part,i)=>{
   const z=parseInt(part,16)/255
   return sum+[.2126,.7152,.0722][i]*(z<.04045?z/12.92:((z+.055)/1.055)**2.4)
 },.05)
}
const pages=app.pages.map(path=>{
 let page
 global.Page=p=>{page=p;page.setData=opts=>Object.assign(page.data,opts)}
 delete require.cache[require.resolve('../miniprogram/'+path+'.js')]
 require('../miniprogram/'+path+'.js')
  page.getTabBar=()=>({setData(data){tab=data}})
 assert.match(fs.readFileSync('miniprogram/'+path+'.wxml','utf8'),/^<page-meta page-style="{{pageStyle}}"/)
 return page
})
for(const p of theme.palettes){
 pages[2].chooseTheme({currentTarget:{dataset:{id:p.id}}})
 assert.equal(bar,p.bar)
 assert.equal(tab.activeTab,'me')
 assert.equal(tab.barColor,p.id==='charcoal'?'#211e28':p.bar)
 assert.equal(tab.accent,p.id==='charcoal'?'#d68458':p.metal)
 assert.notEqual(p.bar,p.paper)
 for(const c of [p.inactive,p.active])assert.ok(luminance(c)/luminance(p.bar)>=4.5)
 for(const c of [p.ink,p.quiet,p.clay])assert.ok(luminance(p.id==='camel'?'#C9B398':p.paper)/luminance(c)>=4.5)
 for(const icon of app.tabBar.list)for(const f of [icon.iconPath,icon.selectedIconPath])assert.ok(fs.existsSync('miniprogram/'+f))
 for(const page of pages){
   page.onShow()
   assert.equal(page.data.themeId,p.id)
   assert.equal(page.data.pageStyle,theme.style(p))
 }
}
for(const f of ['小程序预览.html','themes.html']){
 const html=fs.readFileSync(f,'utf8')
 for(const [,script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(script)
}
console.log('Passed: 4 themes across 9 pages, floating navigation, icons, text contrast, preview scripts.')
async function verifyStages(){
 const calls=[]
 const local=new Map()
 Object.assign(global.wx,{
   getStorageSync:k=>structuredClone(local.get(k)),
   setStorageSync:(k,v)=>local.set(k,structuredClone(v)),
   pageScrollTo(){},
   request:({url,method,data,success})=>{
     if(method==='PUT')calls.push({url,data})
     success({statusCode:200,data:method==='PUT'?{saved:true}:{round:77,dataset:'demo'}})
   }
 })
 const wear=pages[app.pages.indexOf('pages/wear/index')]
 wear.onLoad({id:'G-0286',round:'77'})
 await wear.onShow()
 for(const stage of ['first','year1','long']){
   wear.selectStage(stage)
   wear.data.answers=answers
   await wear.save()
   assert.equal(wear.data.note.stage,stage)
   assert.ok(calls.at(-1).url.endsWith('/feedback/'+stage))
   assert.equal(calls.at(-1).data.round,77)
 }
 wear.edit();wear.data.remark='袖口起球'
 await wear.save()
 assert.equal(wear.data.note.revision,2)
 assert.equal(db.catalog(77).state().notes.length,3)
 assert.equal(db.catalog(77).coupons().length,1)
 assert.equal(db.catalog(78).coupons().length,0)
 console.log('Passed: three feedback routes, edits, reset isolation and reward deduplication.')
}
verifyStages().catch(e=>{console.error(e);process.exitCode=1})
