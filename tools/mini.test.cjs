// Run from the project root with node --test tools/mini.test.cjs.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

function loadPage(path) {
  let page
  assert.ok(fs.existsSync(path+'.js'), 'missing mini program page '+path)
  global.Page = definition => { page = definition }
  delete require.cache[require.resolve('../'+path)]
  require('../'+path)
  page.setData = patch => Object.assign(page.data, structuredClone(patch))
  return page
}

const staff={
  collector:{token:'ticket-a',profile:{id:1,role:'collector',name:'苏桐',site:'西区收购站'}},
  factory:{token:'ticket-b',profile:{id:2,role:'factory',name:'刘棉',site:'第二车间'}},
  spinner:{token:'ticket-e',profile:{id:5,role:'spinner',name:'何纱',site:'纺纱车间'}},
  garment:{token:'ticket-f',profile:{id:6,role:'garment',name:'林文',site:'成衣车间'}},
  retail:{token:'ticket-g',profile:{id:7,role:'retail',name:'程欣',site:'西店'}},
  herder:{token:'ticket-c',profile:{id:3,role:'herder',name:'白松',site:'阿尔山牧场'}},
  second:{token:'ticket-d',profile:{id:4,role:'collector',name:'阿力',site:'东区收购站'}}
}
function resume(page,account='collector'){
  wx.setStorageSync('xy-staff-token',staff[account].token)
  return page.onLoad()
}
function device(handle) {
  const storage = new Map()
  const requests = []
  global.wx = {
    getStorageSync:key => structuredClone(storage.get(key)),
    setStorageSync:(key,value) => storage.set(key,structuredClone(value)),
    removeStorageSync:key => storage.delete(key),
    showToast(){}, pageScrollTo(){}, setNavigationBarColor(){}, setBackgroundColor(){},
    setTabBarStyle(){}, setTabBarItem(){}, stopPullDownRefresh(){},
    request({url,method='GET',data,header,success,fail}) {
      const request = {path:url.replace('http://127.0.0.1:8765/api/v1',''),role:header?.['X-Demo-Role'],auth:header?.Authorization,method,data}
      requests.push(request)
      const response = handle(request)
      if (!response) return fail({errMsg:'offline'})
      const [statusCode,body] = response
      if(request.path==='/records'&&method==='GET'&&statusCode===200){
        const account=Object.values(staff).find(a=>'Bearer '+a.token===request.auth)
        if(!account)return success({statusCode:401,data:{detail:'请登录'}})
        return success({statusCode,data:structuredClone({profile:account.profile,...body})})
      }
      success({statusCode,data:structuredClone(body)})
    }
  }
  return requests
}

test('生产小程序各编译入口均已注册，页面配置可解析', () => {
  const {pages}=require('../production/app.json')
  const entries=require('../production/project.config.json').condition?.miniprogram?.list||[]
  assert.equal(entries.length,0)
  for(const {pathName} of entries) assert.ok(pages.includes(pathName),pathName+' 未注册')
  for(const route of pages){
    const file='production/'+route+'.json'
    assert.ok(fs.existsSync(file),file+' 缺失')
    const config=JSON.parse(fs.readFileSync(file,'utf8'))
    assert.ok(config && typeof config==='object' && !Array.isArray(config),file+' 应为 JSON 对象')
  }
})

test('所有原生页面可加载，模板事件均有处理函数', () => {
  device()
  for(const root of ['miniprogram','production']) {
    assert.ok(fs.existsSync(root+'/app.json'),root)
    for(const route of require('../'+root+'/app.json').pages) {
      const path = root+'/'+route
      const page = loadPage(path)
      const template = fs.readFileSync(path+'.wxml','utf8')
      for(const [,fn] of template.matchAll(/(?:bind|catch):?\w+="(\w+)"/g))
        assert.equal(typeof page[fn],'function',path+' '+fn)
    }
  }
})

const production = () => loadPage('production/pages/work/index')
const tap = dataset => ({currentTarget:{dataset}})
const input = (field,value) => ({...tap({field}),detail:{value}})
const feed = {round:8,records:[]}
test('毛重必须大于皮重，千克最多三位小数，误差不留给浮点运算',async () => {
  const requests = device(() => [200,feed])
  const page = production()
  await resume(page)
  page.create()
  page.edit(input('tare','2.001'))
  for(const value of ['2.001','1','3.0011','2e3','-1','']) {
    page.edit(input('gross',value))
    await page.submit()
    assert.ok(page.data.error)
  }
  assert.equal(requests.filter(x=>x.method==='POST').length,0)
  page.edit(input('gross','62.002'))
  assert.equal(page.data.net,'60.001')
})

test('收绒超时后切岗隔离草稿，重启重试使用同一请求号，成功后拉取待审记录',async () => {
  let accepted = false
  const saved = {id:'r1',role:'collector',lot:'SG-04',date:'2026-12-16',description:'实收 60 kg',status:'pending'}
  const requests = device(req => req.method==='GET'
    ? [200,{round:8,records:accepted?[saved]:[]}]
    : accepted ? [201,{id:'r1',status:'pending'}] : null)
  let page = production()
  await resume(page)
  page.create()
  page.edit(input('source','GZ-01'))
  page.edit(input('gross','62'))
  page.edit(input('tare','2'))
  await page.submit()
  assert.ok(page.data.error)
  page=production()
  await resume(page,'factory')
  assert.ok(!page.data.draft)
  page = production()
  await resume(page)
  assert.equal(page.data.draft.source,'GZ-01')
  page.create()
  accepted = true
  await page.submit()
  const posts = requests.filter(x=>x.method==='POST')
  assert.equal(posts.length,2)
  assert.equal(posts[0].path,'/receipts')
  assert.equal(posts[0].auth,'Bearer ticket-a')
  assert.equal(posts[0].role,undefined)
  assert.ok(posts[0].data.request_id)
  assert.equal(posts[0].data.round,8)
  assert.equal(posts[0].data.site,'西区收购站')
  assert.equal(posts[0].data.source,'GZ-01')
  assert.equal(Number(posts[0].data.gross),62)
  assert.equal(Number(posts[0].data.tare),2)
  assert.deepEqual(posts[0].data,posts[1].data)
  assert.ok(!page.data.draft)
  assert.equal(page.data.records[0].status,'pending')
})

test('牧民与工厂仅向对应身份的采集接口提交批次和记录',async () => {
  const requests = device(req => req.method==='GET' ? [200,feed] : [201,{id:'a1',status:'pending'}])
  for(const role of ['herder','factory']) {
    const page=production()
    await resume(page,role)
    page.create(tap({kind:role==='herder'?'shear':'report'}))
    if(role==='herder'){
      page.edit(input('herd','B-07'))
      page.edit(input('proof','P-01'))
    }
    page.edit(input('lot','LOT-013'))
    page.edit(input('weight','5.24'))
    await page.submit()
    const req = requests.filter(x=>x.method==='POST').at(-1)
    assert.equal(req.auth,'Bearer '+staff[role].token)
    assert.equal(req.role,undefined)
    assert.equal(req.path,'/records')
    assert.equal(req.data.lot,'LOT-013')
    assert.match(req.data.description,/5\.24/)
    assert.ok(req.data.request_id)
  }
})

test('演示重置后旧草稿不能改用新轮次提交',async () => {
  let round = 8
  const requests = device(() => [200,{round,records:[]}])
  const page = production()
  await resume(page)
  page.create()
  page.edit(input('source','GZ-01'))
  page.edit(input('gross','62'))
  page.edit(input('tare','2'))
  round++
  await page.refresh()
  await page.submit()
  assert.ok(page.data.error)
  assert.ok(!requests.some(x=>x.method==='POST'))
})

const sample = {
  display_code:'G-0286',style:'圆领羊绒衫',finished_lot:'C-09',dataset:'demo',version:3,round:5,status:'published',
  origin:{declared:['鄂托克旗'],input_lots:2,unknown_lots:1},
  steps:['SG-01','SG-02'].map(lot=>({stage:'收绒',lot,source:'收购单',description:'上游',date:'2024-05-10',place:'牧场'})),
  reports:[{id:'DEMO-QC-01-R1',scope:'C-09 抽样',type:'企业自检'}]
}
const sampleReport = {...sample.reports[0],date:'2024-09-09',conclusion:'通过',round:5,dataset:'demo',
  items:[{name:'细度',standard:'≤16',value:'15.2',unit:'μm',passed:true}]}
const consumer = name=>loadPage('miniprogram/pages/'+name+'/index')
const tick = ()=>new Promise(resolve=>setImmediate(resolve))
test('我的资产使用当前轮次的记录和优惠券数量，八篇保养教程离线可读',async()=>{
  const requests=device(()=>[200,{round:5}])
  const db=require('../miniprogram/store')
  const me=consumer('me')
  await me.onShow()
  assert.equal(me.data.count,0)
  assert.equal(me.data.rewards,0)
  assert.equal(me.data.palettes.length,4)
  const cat=db.catalog(5)
  for(const stage of ['first','year1']){
    assert.equal(cat.submit('G-0286',db.questions.map(q=>q.options[0]),'',stage),true)
  }
  await me.onShow()
  assert.equal(me.data.count,2)
  assert.equal(me.data.rewards,1)
  const urls=[]
  wx.navigateTo=({url})=>urls.push(url)
  wx.setNavigationBarTitle=()=>{}
  for(const type of ['coupons','notes','care','owned']){
    me.library({currentTarget:{dataset:{type}}})
    assert.equal(urls.pop(),'/pages/library/index?type='+type)
  }
  const owned=consumer('library')
  owned.onLoad({type:'owned'})
  await owned.onShow()
  assert.deepEqual(owned.data.entries.map(p=>p.id),['G-0286','G-0517','S-0168','G-0635'])
  const previous=requests.length
  const care=consumer('library')
  care.onLoad({type:'care'})
  await care.onShow()
  assert.equal(me.data.careCount,8)
  assert.equal(new Set(care.data.entries.map(row=>row.title)).size,me.data.careCount)
  for(const [index,row] of care.data.entries.entries()){
    assert.ok(row.body.length>24)
    const tap={currentTarget:{dataset:{index}}}
    care.toggle(tap)
    assert.equal(care.data.openIndex,index)
    care.toggle(tap)
    assert.equal(care.data.openIndex,-1)
  }
  assert.equal(requests.length,previous)
})
test('首页一屏显示两个入口，绒暖小橱直达绒柜，溯源查询直接调用相机',()=>{
  const requests=device()
  const brand=consumer('brand')
  assert.equal(require('../miniprogram/pages/brand/index.json').disableScroll,true)
  const markup=fs.readFileSync('miniprogram/pages/brand/index.wxml','utf8')
  assert.equal(markup.match(/<button\b/g).length,2)
  assert.match(markup,/绒暖小橱[\s\S]*溯源查询/)
  const links=[],scans=[],messages=[]
  wx.switchTab=({url})=>links.push(url)
  wx.navigateTo=({url})=>links.push(url)
  wx.scanCode=opts=>scans.push(opts)
  wx.showToast=({title})=>messages.push(title)
  brand.wallet()
  assert.deepEqual(links.splice(0),['/pages/wallet/index'])
  brand.scan()
  brand.scan()
  assert.equal(scans.length,1)
  assert.equal(scans[0].onlyFromCamera,true)
  assert.deepEqual(scans[0].scanType,['qrCode'])
  scans.pop().fail({errMsg:'scanCode:fail cancel'})
  assert.equal(messages.length,0)
  brand.scan()
  scans.pop().fail({errMsg:'scanCode:fail auth deny'})
  assert.match(messages.pop(),/相机/)
  for(const result of ['https://example.org/t/G-0286','G-0000','INVALID']){
    brand.scan()
    scans.pop().success({result})
    assert.match(messages.pop(),/吊牌|洗标/)
  }
  assert.deepEqual(links,[])
  for(const result of ['http://127.0.0.1:5173/t/G-0286','scene=XY-C-09-001']){
    brand.scan()
    scans.pop().success({result})
  }
  assert.deepEqual(links,['/pages/detail/index?id=G-0286&from=scan','/pages/detail/index?id=XY-C-09-001&from=scan'])
  assert.equal(requests.length,0)
})
test('扫码只接受短码、场景参数及白名单地址，未知域名和非法尾缀不能跳转',()=>{
  device()
  const scan=consumer('scan')
  let urls=[]
  wx.redirectTo=({url})=>urls.push(url)
  for(const s of ['http://127.0.0.1:5173.evil/t/G-0286','foo/G-0286','http://127.0.0.1:5173/t/G-0286/extra','%xx','G-0286?foo'])
    scan.show(s)
  assert.equal(urls.length,0)
  for(const s of ['g-0287','scene=G-0287',encodeURIComponent('http://127.0.0.1:5173/t/G-0287')])scan.show(s)
  assert.deepEqual(urls,Array(3).fill('/pages/detail/index?id=G-0287&from=scan'))
})
test('新单件可手输、扫吊牌和读场景，保留大小写并限制批号与域名',async()=>{
  device(()=>[200,{round:5}])
  const scan=consumer('scan'),urls=[]
  await scan.onShow()
  const token='XY-C_blUe-7-001',max='XY-'+'a'.repeat(40)+'-200'
  wx.redirectTo=({url})=>urls.push(url)
  for(const invalid of ['XY--001','XY-a-01',max+'1','XY-X'+'a'.repeat(40)+'-001',
                        'http://bad.invalid/t/'+token,token+'/extra',token+'?foo'])scan.show(invalid)
  assert.deepEqual(urls,[])
  scan.input({detail:{value:token}})
  scan.search()
  wx.scanCode=o=>o.success({result:'http://127.0.0.1:5173/t/'+token})
  scan.camera()
  scan.show(encodeURIComponent('scene='+max))
  assert.deepEqual(urls,[token,token,max].map(id=>'/pages/detail/index?id='+id+'&from=scan'))
  assert.equal(require('../miniprogram/store').parseCode('s-0168'),'S-0168')
})
test('新单件仅在线展示当前发布版本，可查报告和最近浏览，暂停或断网不显示旧数据',async t=>{
  const id='XY-Ab_c-001',lot='Ab_c',report='DEMO-QC-Ab_c-R1'
  let result=[200,{...sample,display_code:id,finished_lot:lot,style:'款号01 · 青 · M',reports:[{id:report}],
                   origin:{declared:[],unknown_lots:1,input_lots:1}}]
  const requests=device(req=>req.path==='/demo'?[200,{round:5}]:
    req.path==='/public/items/'+id?result:
    req.path==='/public/items/'+id+'/reports/'+report?[200,{...sampleReport,id:report}]:
    req.path==='/public/visits'?[200,{counted:true}]:null)
  const page=consumer('detail')
  page.onLoad({scene:id})
  await page.onShow()
  assert.equal(page.data.p?.id,id)
  assert.equal(page.data.p.name,'款号01 · 青 · M')
  assert.equal(page.data.p.batch,lot)
  assert.ok(!page.data.p.sold&&!page.data.p.photo)
  assert.equal(page.data.origin.unknown_lots,1)
  assert.equal(requests.find(r=>r.path==='/public/visits').data.token,id)
  const quality=consumer('quality')
  t.after(()=>quality.onHide())
  quality.onLoad({id,report,round:'5'})
  await quality.onShow()
  assert.equal(quality.data.report.id,report)
  const wallet=consumer('wallet')
  await wallet.onShow()
  assert.equal(wallet.data.recent[0].id,id)
  assert.ok(!wallet.data.items.some(row=>row.id===id))
  for(result of [[200,{...sample,display_code:id.toUpperCase()}],[410,{detail:'已暂停'}],null]){
    await page.onShow()
    assert.equal(page.data.p,null)
    assert.deepEqual(page.data.reports,[])
    assert.ok(page.data.error)
  }
})
test('同日发布的生产单件仍按各道工序展开，工单和产出批次排在一起',async()=>{
  const id='XY-Ab_c-001'
  const lots=['GZ','SG','WO-D','D','WO-Y','Y','WO-C','Ab_c']
  const steps=['抓绒','收购','分梳','加工','纺纱','加工','成衣','成衣'].map((stage,i)=>({
    stage,lot:lots[i],parents:i?[lots[i-1]]:[],date:'2026-12-16'
  }))
  device(()=>[200,{...sample,display_code:id,finished_lot:'Ab_c',steps}])
  const page=consumer('detail')
  page.onLoad({id})
  await page.onShow()
  assert.deepEqual(page.data.stations.map(s=>s.name),['抓绒','收购','分梳','纺纱','成衣'])
  assert.equal(page.data.stations[3].codes,'WO-Y → Y')
})
test('详情按发布数据展示混批、来源缺口和报告，访问重试保留事件号，返回页不重计',async()=>{
  let attempts=0
  const requests=device(req=>req.path==='/public/items/G-0286'?[200,sample]:
    req.path==='/public/visits'&&++attempts>1?[200,{counted:true,first:true}]:null)
  const detail=consumer('detail')
  detail.onLoad({q:encodeURIComponent('http://127.0.0.1:5173/t/G-0286')})
  await detail.onShow()
  await tick()
  assert.equal(detail.data.p?.batch,'C-09')
  assert.deepEqual(detail.data.steps.map(x=>x.code),['SG-01','SG-02'])
  assert.equal(detail.data.origin.unknown_lots,1)
  assert.equal(detail.data.reports[0].id,'DEMO-QC-01-R1')
  await detail.onShow()
  const visits=requests.filter(x=>x.path==='/public/visits')
  assert.equal(visits.length,2)
  assert.ok(visits[0].data.event_id)
  assert.equal(visits[0].data.round,5)
  assert.equal(visits[0].data.token,'G-0286')
  assert.ok(!visits[0].data.region)
  assert.deepEqual(visits[0].data,visits[1].data)
})
test('撤回和未知编号不能降级为本地成衣，断网只显示标记过的样例',async()=>{
  let response=[410,{detail:'已暂停'}]
  device(()=>response)
  const detail=consumer('detail')
  detail.onLoad({scene:'G-0286'})
  await detail.onShow()
  assert.equal(detail.data.p,null)
  assert.ok(detail.data.error)
  response=[404,{detail:'无此编号'}]
  await detail.onShow()
  assert.equal(detail.data.p,null)
  response=null
  await detail.onShow()
  assert.ok(detail.data.offline)
  assert.equal(detail.data.steps.length,5)
  assert.deepEqual(detail.data.reports,[])
})
test('质检复查遇撤回或断网立即隐藏旧结论',async t=>{
  let response=[200,sampleReport]
  device(req=>req.path==='/public/items/G-0286/reports/DEMO-QC-01-R1'?response:null)
  const page=consumer('quality')
  t.after(()=>page.onHide())
  page.onLoad({id:'G-0286',report:'DEMO-QC-01-R1'})
  await page.onShow()
  assert.equal(page.data.report.items[0].unit,'μm')
  for(const failed of [[410,{detail:'已撤回'}],null]){
    response=failed
    await page.onShow()
    assert.equal(page.data.report,null)
    assert.ok(page.data.error)
  }
})
test('首页、绒柜和我的共用悬浮导航，切换高亮，扫码返回原页',async()=>{
  device(()=>[200,{round:5}])
  const app=require('../miniprogram/app.json')
  assert.equal(app.tabBar.custom,true)
  assert.equal(require('../miniprogram/custom-tab-bar/index.json').component,true)
  let nav,active
  const calls=[]
  global.Component=def=>{nav={...def.methods,data:def.data,setData(patch){Object.assign(this.data,patch)}}}
  require('../miniprogram/custom-tab-bar/index')
  global.getCurrentPages=()=>[active]
  wx.switchTab=({url})=>calls.push(['switch',url])
  wx.navigateTo=({url})=>calls.push(['push',url])
  const tap=page=>nav.selectTab({currentTarget:{dataset:{page}}})
  assert.deepEqual(nav.data.entries.map(e=>e.label),['首页','绒柜','扫一扫','我的'])
  for(const entry of nav.data.entries){
    assert.ok(fs.existsSync('miniprogram/assets/'+entry.icon+'.png'))
    if(entry.key!=='scan')assert.ok(fs.existsSync('miniprogram/assets/'+entry.icon+'-charcoal.png'))
  }
  for(const name of ['brand','wallet','me','brand']){
    active=consumer(name)
    active.getTabBar=()=>nav
    await active.onShow()
    assert.equal(nav.data.activeTab,name)
    tap('scan')
    assert.deepEqual(calls.pop(),['push','/pages/scan/index'])
    assert.equal(nav.data.activeTab,name)
    if(name==='wallet'){
      active.history()
      tap('wallet')
      assert.equal(active.data.history,false)
    }
    const next={brand:'wallet',wallet:'me',me:'brand'}[name]
    tap(next)
    assert.deepEqual(calls.pop(),['switch','/pages/'+next+'/index'])
  }
  assert.deepEqual(calls,[])
  delete global.getCurrentPages
  delete global.Component
})
test('绒柜新增三件已购样衣，浏览不计扫码，可各自回访和领券',async()=>{
  const db=require('../miniprogram/store')
  const requests=device(req=>{
    if(req.path==='/demo')return [200,{round:5}]
    if(req.method==='PUT')return [200,{saved:true}]
    const p=db.lookup(req.path.split('/').pop())
    return [200,{...sample,display_code:p.id,style:p.name,finished_lot:p.batch,reports:[],
      steps:[{stage:'成衣',lot:p.batch,date:p.date}]}]
  })
  wx.getMenuButtonBoundingClientRect=()=>({top:54,height:32})
  const wallet=consumer('wallet')
  wallet.onLoad()
  await wallet.onShow()
  assert.equal(wallet.data.top,54)
  assert.equal(wallet.data.cards.length,3)
  assert.equal(wallet.data.rows.length,4)
  assert.equal(new Set(wallet.data.rows.map(row=>row.photo)).size,4)
  assert.equal(wallet.data.rows[0].id,'G-0286')
  const samples=wallet.data.rows.slice(1)
  assert.equal(samples.length,3)
  for(const p of samples){
    assert.ok(p.sold&&wallet.catalog.lookup(p.id).sale)
    const page=consumer('detail')
    page.onLoad({id:p.id,sample:'1'})
    await page.onShow()
    assert.equal(page.data.p.id,p.id)
    assert.equal(page.data.stations.length,2)
    assert.deepEqual(page.data.reports,[])
    assert.ok(page.data.p.sold)
    const wear=consumer('wear')
    wear.onLoad({id:p.id,round:5,stage:'first'})
    await wear.onShow()
    assert.equal(wear.data.p.id,p.id)
    wear.data.answers=db.questions.map(q=>q.options[0])
    await wear.save()
    assert.equal(wear.data.note.batch,p.batch)
    assert.equal(requests.at(-1).path,'/me/sale-items/'+p.id+'/feedback/first')
  }
  assert.equal(wallet.catalog.coupons().length,3)
  assert.equal(requests.some(req=>req.path==='/public/visits'),false)
  wallet.start({touches:[{clientX:150,clientY:300}]})
  wallet.end({changedTouches:[{clientX:150,clientY:140}]})
  await new Promise(resolve=>setTimeout(resolve,230))
  assert.equal(wallet.data.cards[0].id,samples[0].id)
  wallet.filterBy({currentTarget:{dataset:{name:'围巾'}}})
  assert.equal(wallet.data.rows.length,1)
  assert.equal(wallet.data.cards[0].photo,'scarf')
  wallet.layout()
  assert.ok(wallet.data.flat)
  wallet.history()
  assert.ok(wallet.data.history)
  wallet.onHide()
})
test('柜台扫码不增加已购，旧样本与线上演示轮次隔离',async()=>{
  let round=5
  device(req=>req.path==='/demo'?[200,{round,dataset:'demo'}]:[200,{...sample,display_code:'G-0287'}])
  const detail=consumer('detail')
  detail.onLoad({id:'G-0287',from:'scan'})
  await detail.onShow()
  const wallet=consumer('wallet')
  await wallet.onShow()
  assert.deepEqual(wallet.data.items.map(x=>x.id),['G-0286','G-0517','S-0168','G-0635'])
  assert.equal(wallet.data.recent[0].id,'G-0287')
  round++
  await wallet.onShow()
  assert.equal(wallet.data.recent.length,0)
})
test('已购回访在服务端确认后才保存本轮演示券，拒绝和重置不留券',async()=>{
  let round=5, saved=false
  const requests=device(req=>req.path==='/demo'?[200,{round,dataset:'demo'}]:
    saved?[200,{saved:true}]:[403,{detail:'非本人'}])
  const page=consumer('wear')
  page.onLoad({id:'G-0286'})
  await page.onShow()
  page.data.answers=['明显','少量','不愿意','31 至 60 天','1 至 3 次']
  await page.save()
  assert.equal(page.data.note,null)
  assert.ok(page.data.error)
  saved=true
  await page.save()
  assert.ok(page.data.note.coupon)
  await page.save()
  const puts=requests.filter(x=>x.method==='PUT')
  assert.equal(puts.length,2)
  assert.equal(puts[1].path,'/me/sale-items/G-0286/feedback/long')
  assert.equal(puts[1].role,'customer')
  assert.equal(puts[1].data.round,5)
  round++
  await page.onShow()
  assert.equal(page.data.note,null)
  assert.deepEqual(page.data.answers,[])
})

test('与后端一致显示并批工单的两条上游和发布版本',async()=>{
  const merged={stage:'并批',lot:'M-01',place:'',description:'两路原料',date:'2024-05-16',source:'',parents:['SG-01','SG-02']}
  device(()=>[200,{...sample,steps:[...sample.steps,merged]}])
  const page=consumer('detail')
  page.onLoad({id:'G-0286'})
  await page.onShow()
  assert.equal(page.data.steps[2].upstream,'SG-01、SG-02')
  assert.equal(page.data.version,3)
})

test('生产扫码只填来源，表单被拒后允许改正重交，待审筛选排除冻结和其他岗位',async()=>{
  const records=['pending','frozen','approved'].map((status,i)=>({id:i,role:'collector',status,description:'示例',lot:'SG-0'+i,date:'2026-12-16'}))
  records.push({...records[0],role:'factory'})
  const requests=device(req=>req.method==='GET'?[200,{round:1,records}]:[400,{detail:'来源无效'}])
  wx.scanCode=opts=>opts.success({result:'GZ-001'})
  const page=production()
  await resume(page)
  assert.equal(page.data.pending,1)
  page.navigate(tap({tab:'records',filter:'pending'}))
  assert.deepEqual(page.data.visible.map(r=>r.lot),['SG-00'])
  page.search({detail:{value:'SG-01'}})
  assert.equal(page.data.visible.length,0)
  page.navigate(tap({tab:'home'}))
  page.scan()
  assert.equal(page.data.draft.source,'GZ-001')
  assert.equal(requests.length,1)
  page.edit(input('gross','61'))
  await page.submit()
  assert.equal(page.data.error,'来源无效')
  page.edit(input('source','GZ-002'))
  assert.equal(page.data.draft.source,'GZ-002')
})


test('默认来源批次每单不同，避免重复录入相同牧场被误判为已使用批次',async()=>{
  device(req=>req.method==='GET'?[200,feed]:[200,{id:'SG-A',status:'pending'}])
  const page=production()
  await resume(page)
  page.create()
  const source=page.data.draft.source
  page.edit(input('gross','60'))
  await page.submit()
  page.create()
  assert.match(source,/^GZ-/)
  assert.notEqual(page.data.draft.source,source)
})

test('企业回查能分辨起球和掉绒选项并看到自由补充的穿着部位',async()=>{
  const requests=device(req=>req.method==='GET'?[200,{round:3,dataset:'demo'}]:[200,{saved:true}])
  const page=consumer('wear')
  page.onLoad({id:'G-0286'})
  await page.onShow()
  page.data.answers=['明显','少量','不愿意','31 至 60 天','1 至 3 次']
  page.data.remark=' 袖口起球 '
  await page.save()
  assert.deepEqual(requests.at(-1).data.answers.slice(0,2),['起球 · 明显','掉绒 · 少量'])
  assert.equal(requests.at(-1).data.answers.at(-1),'袖口起球')
  assert.equal(page.data.note.remark,'袖口起球')
})

test('已处置的收购单展示具体处置结果，不计入已确认笔数',async()=>{
  const records=['returned','scrapped','restricted'].map((status,id)=>({id,role:'collector',status,description:'处置',lot:'SG-0'+id,date:'2026-12-16'}))
  device(()=>[200,{round:1,records}])
  const page=production()
  await resume(page)
  assert.equal(page.data.approved,0)
  assert.deepEqual(page.data.visible.map(r=>r.label),['已退货','已报废','限制使用'])
})

test('报告每三秒静默重验，撤回、断网或轮次变化时清空；隐藏和退出后停止',async t=>{
  t.mock.timers.enable({apis:['setInterval']})
  let response=[200,sampleReport]
  const requests=device(()=>response)
  const page=consumer('quality')
  page.onLoad({id:'G-0286',report:'DEMO-QC-01-R1',round:'5'})
  await page.onShow()
  t.mock.timers.tick(2999)
  assert.equal(requests.length,1)
  t.mock.timers.tick(1)
  assert.equal(requests.length,2)
  assert.ok(page.data.report)
  assert.equal(page.data.loading,false)
  await tick()
  for(const failure of [[410,{detail:'撤回'}],null,[200,{...sampleReport,round:6}]]){
    response=failure
    t.mock.timers.tick(3000)
    await tick()
    assert.equal(page.data.report,null)
    assert.ok(page.data.error)
    response=[200,sampleReport]
    await page.refresh()
    assert.ok(page.data.report)
  }
  for(const event of ['onHide','onUnload']){
    page[event]()
    const count=requests.length
    t.mock.timers.tick(6000)
    assert.equal(requests.length,count)
    if(event==='onHide')await page.onShow()
  }
})

test('质检迟到响应不覆盖最新的撤回或卸载状态',async t=>{
  t.mock.timers.enable({apis:['setInterval']})
  device()
  const pending=[]
  wx.request=r=>pending.push(r)
  const page=consumer('quality')
  page.onLoad({id:'G-0286',report:'DEMO-QC-01-R1'})
  const show=page.onShow()
  const refresh=page.refresh()
  pending[1].success({statusCode:410,data:{detail:'已撤回'}})
  await refresh
  pending[0].success({statusCode:200,data:sampleReport})
  await show
  assert.equal(page.data.report,null)
  const later=page.refresh()
  page.onUnload()
  pending[2].success({statusCode:200,data:sampleReport})
  await later
  assert.equal(page.data.report,null)
})

test('访问自动重试失败后仍能阅读，手动重试保留访问号，成功后不能再提交',async()=>{
  let result=null
  const requests=device(req=>req.method==='GET'?[200,sample]:result)
  const page=consumer('detail')
  page.onLoad({id:'G-0286',from:'scan'})
  await page.onShow()
  await tick()
  assert.equal(page.data.p.id,'G-0286')
  assert.ok(page.data.visitError)
  assert.equal(page.data.rescan,false)
  result=[200,{counted:false,first:false}]
  await page.retryVisit()
  assert.equal(page.data.visitError,'')
  await page.retryVisit()
  const posts=requests.filter(x=>x.method==='POST')
  assert.equal(posts.length,3)
  assert.ok(posts[0].data.event_id)
  assert.deepEqual(posts[2].data,posts[0].data)
})

test('访问遇 409 必须重扫，重新打开旧页也不把事件带到新轮',async()=>{
  let round=5
  const requests=device(req=>req.method==='GET'?[200,{...sample,round}]:[409,{detail:'轮次已变更'}])
  const page=consumer('detail')
  page.onLoad({scene:'G-0286'})
  await page.onShow()
  await tick()
  assert.ok(page.data.rescan)
  assert.ok(page.data.visitError)
  await page.retryVisit()
  round++
  await page.onShow()
  await tick()
  assert.equal(requests.filter(x=>x.method==='POST').length,1)
})

test('冷启动断网时不暴露身份和草稿，重新验证后可继续操作',async()=>{
  let online=true
  device(()=>online?[200,feed]:null)
  let page=production()
  await resume(page)
  page.create()
  page.edit(input('gross','60'))
  online=false
  await page.refresh()
  assert.equal(page.data.draft.gross,'60')
  page=production()
  await page.onLoad()
  assert.ok(!page.data.role)
  assert.equal(page.data.draft,null)
  assert.equal(page.data.profile,null)
  online=true
  await page.refresh()
  assert.equal(page.data.draft.gross,'60')
})

const stock=[
  {lot:'SG-01',stage:'收购',remaining:6,unit:'kg',status:'available'},
  {lot:'SG-02',stage:'收购',remaining:4,unit:'kg',status:'available'},
  {lot:'D-02',stage:'分梳',remaining:4,unit:'kg',status:'available'},
  {lot:'Y-02',stage:'纺纱',remaining:4,unit:'kg',status:'available'},
  {lot:'SG-03',stage:'收购',remaining:2,unit:'kg',status:'frozen'}
]
const batch=(index,field,value)=>({...tap({index,field}),detail:{value}})
const fill=(page,fields)=>Object.entries(fields).forEach(([name,value])=>page.edit(input(name,value)))
const prepareWork=async(role,materials=stock)=>{
  const requests=device(req=>req.method==='GET'?[200,{...feed,materials}]:[200,{id:'REC-001',status:'pending'}])
  const page=production()
  await resume(page,role)
  return {page,posts:()=>requests.filter(x=>x.method==='POST')}
}


test('结构化抓绒需要凭证和合法编号，保留牧场、羊群、时间与精确重量',async()=>{
  const {page,posts}=await prepareWork('herder')
  page.create(tap({kind:'shear'}))
  fill(page,{site:'乌兰牧场',herd:'B-12',lot:'GZ-123',date:'2026-05-01',weight:'12.305',remark:'原绒'})
  await page.submit()
  assert.equal(posts().length,0)
  assert.match(page.data.error,/凭证/)
  fill(page,{proof:'C-01',lot:'重复/1'})
  await page.submit()
  assert.equal(posts().length,0)
  fill(page,{lot:'GZ-123'})
  await page.submit()
  assert.equal(posts()[0].data.lot,'GZ-123')
  assert.deepEqual(posts()[0].data.details,{kind:'shear',site:'乌兰牧场',herd:'B-12',date:'2026-05-01',weight:'12.305',proof:'C-01',remark:'原绒'})
})

test('收购扫码关联已审核抓绒，净重不得超余量，提交日期、交接人与凭证',async()=>{
  const {page,posts}=await prepareWork('collector',[{lot:'GZ-123',stage:'抓绒',remaining:6,unit:'kg',status:'available'}])
  wx.scanCode=opts=>opts.success({result:'GZ-123'})
  page.scan(tap({kind:'receipt'}))
  assert.equal(page.data.draft.source_lot,'GZ-123')
  fill(page,{operator:'张三',date:'2026-05-01',proof:'P-1',gross:'8.001',tare:'2'})
  await page.submit()
  assert.equal(posts().length,0)
  assert.match(page.data.error,/余量/)
  fill(page,{gross:'8'})
  await page.submit()
  const {data}=posts()[0]
  assert.equal(data.source_lot,'GZ-123')
  assert.equal(data.source,'GZ-123')
  assert.equal(data.operator,'张三')
  assert.equal(data.date,'2026-05-01')
  assert.equal(data.proof,'P-1')
})

test('外部收购无需引用抓绒批，但不可使用预填来源、交接人或凭证',async()=>{
  const {page,posts}=await prepareWork('collector',[])
  page.create(tap({kind:'receipt'}))
  assert.equal(page.data.draft.source,'')
  assert.equal(page.data.draft.operator,'')
  assert.equal(page.data.draft.proof,'')
  fill(page,{operator:'交接人',source:'新牧场',gross:'60'})
  await page.submit()
  assert.equal(posts().length,0)
  fill(page,{proof:'P-02'})
  await page.submit()
  assert.equal(posts()[0].data.source,'新牧场')
  assert.ok(!posts()[0].data.source_lot)
})

const work={order:'WO-012',team:'一组',date:'2026-05-06',site:'三车间',lot:'D-123'}
test('工厂扫码写入首个投料批，支持追加与移除；多批须满足精确质量平衡',async()=>{
  const {page,posts}=await prepareWork('factory')
  wx.scanCode=opts=>opts.success({result:'SG-01'})
  page.scan(tap({kind:'process'}))
  assert.equal(page.data.draft.inputs?.[0].lot,'SG-01')
  assert.equal(page.data.draft.lot,'')
  fill(page,{...work,step:'并批',qty:'9.601',loss:'0.4'})
  page.editInput(batch(0,'amount','6'))
  page.addInput()
  page.editInput(batch(1,'lot','SG-02'))
  page.editInput(batch(1,'amount','4'))
  page.addInput()
  page.removeInput(tap({index:2}))
  await page.submit()
  assert.equal(posts().length,0)
  assert.match(page.data.error,/损耗/)
  fill(page,{qty:'9.6'})
  await page.submit()
  const {lot,...fields}=work
  assert.equal(posts()[0].data.lot,lot)
  assert.deepEqual(posts()[0].data.details,{...fields,kind:'process',step:'并批',qty:'9.6',loss:'0.4',
    inputs:[{lot:'SG-01',amount:'6'},{lot:'SG-02',amount:'4'}]})
})

test('投料拒绝冻结、缺失、已用尽、待检、重复投入、环路和超过三位小数',async()=>{
  const materials=[...stock,{...stock[0],lot:'SG-X',status:'exhausted'},{...stock[0],lot:'SG-Y',status:'pending'}]
  const {page,posts}=await prepareWork('factory',materials)
  page.create(tap({kind:'process'}))
  assert.ok(page.data.draft.inputs)
  fill(page,{...work,step:'分梳',qty:'1',loss:'0'})
  page.editInput(batch(0,'amount','1'))
  for(const lot of ['SG-03','SG-UNKNOWN','SG-X','SG-Y']){
    page.editInput(batch(0,'lot',lot))
    await page.submit()
    assert.ok(page.data.error)
  }
  page.editInput(batch(0,'lot','SG-01'))
  fill(page,{lot:'SG-01'})
  await page.submit()
  fill(page,{lot:'D-123'})
  page.editInput(batch(0,'amount','1.0001'))
  await page.submit()
  page.editInput(batch(0,'amount','1'))
  page.addInput()
  page.editInput(batch(1,'lot','SG-01'))
  page.editInput(batch(1,'amount','1'))
  fill(page,{qty:'2'})
  await page.submit()
  assert.equal(posts().length,0)
})

test('离线恢复提交前再次核对冻结状态，不能消耗旧余量',async()=>{
  const materials=[{...stock[0]}]
  const {page,posts}=await prepareWork('factory',materials)
  page.create(tap({kind:'process'}))
  assert.ok(page.data.draft.inputs)
  fill(page,{...work,step:'分梳',qty:'1',loss:'0'})
  page.editInput(batch(0,'lot','SG-01'))
  page.editInput(batch(0,'amount','1'))
  materials[0].status='frozen'
  await page.submit()
  assert.equal(posts().length,0)
  assert.match(page.data.error,/冻结/)
})

test('成衣按工单从公斤转件，不相减，校验 1 至 200 件与规格',async()=>{
  const {page,posts}=await prepareWork('garment')
  assert.equal(page.data.role,'garment')
  page.create(tap({kind:'finished'}))
  assert.ok(page.data.draft.inputs)
  fill(page,{...work,style:'S-A',color:'雾蓝',size:'M',weaving:'横机 12 针'})
  page.editInput(batch(0,'lot','Y-02'))
  page.editInput(batch(0,'amount','3.2'))
  for(const qty of ['0','1.1','201','-2','1e2']){
    fill(page,{qty})
    await page.submit()
  }
  assert.equal(posts().length,0)
  fill(page,{qty:'20'})
  await page.submit()
  const details=posts()[0].data.details
  assert.equal(details.kind,'finished')
  assert.equal(details.step,'成衣')
  assert.equal(details.qty,20)
  assert.equal(details.size,'M')
  assert.equal(details.style,'S-A')
  assert.equal(details.weaving,'横机 12 针')
  assert.equal(details.color,'雾蓝')
  assert.equal(details.loss,undefined)
})

test('已确认成衣可按单件号搜索并展开全部单件编号',async()=>{
  const records=[{role:'factory',id:15,lot:'C-123',status:'approved',description:'成衣下线',items:['G-01','G-02']}]
  device(()=>[200,{...feed,records}])
  const page=production()
  await resume(page,'factory')
  page.navigate(tap({tab:'records'}))
  page.search({detail:{value:'g-02'}})
  assert.equal(page.data.visible[0]?.lot,'C-123')
  page.toggleItems(tap({id:15}))
  assert.deepEqual(page.data.expandedItems,['G-01','G-02'])
})


test('外部收购不可绕过已存在批次的冻结与余量检查',async()=>{
  const {page,posts}=await prepareWork('collector')
  page.create(tap({kind:'receipt'}))
  fill(page,{source:'SG-03',operator:'收绒站',proof:'P-02',gross:'60'})
  await page.submit()
  assert.equal(posts().length,0)
  assert.match(page.data.error,/关联/)
})
test('并批至少两路，选择库存后显示原料及余量',async()=>{
  const {page,posts}=await prepareWork('factory')
  page.create(tap({kind:'process'}))
  assert.ok(page.data.draft.inputs)
  fill(page,{...work,step:'并批',qty:'1',loss:'0'})
  page.pickLot({...tap({index:0}),detail:{value:'0'}})
  page.editInput(batch(0,'amount','1'))
  assert.match(page.data.inputHints[0],/余量 6 kg/)
  await page.submit()
  assert.equal(posts().length,0)
  assert.match(page.data.error,/两/)
})


test('工单号、投入和产出不可相同，禁止未来作业日期，最多五十批投入',async()=>{
  const {page,posts}=await prepareWork('factory')
  page.create(tap({kind:'process'}))
  fill(page,{...work,qty:'2',loss:'0'})
  page.editInput(batch(0,'lot','SG-02'))
  page.editInput(batch(0,'amount','2'))
  for(const order of ['SG-02',work.lot]){
    fill(page,{order})
    await page.submit()
    assert.equal(posts().length,0)
  }
  fill(page,{order:'WO-01',date:'2999-01-01'})
  await page.submit()
  assert.equal(posts().length,0)
  for(let i=0;i<50;i++)page.addInput()
  assert.equal(page.data.draft.inputs.length,50)
  assert.equal(new Set(page.data.draft.inputs.map(row=>row.key)).size,50)
})

test('选择关联批、切回外部来源及纯报工不混用库存字段',async()=>{
  const {page,posts}=await prepareWork('collector',[{...stock[0],lot:'GZ-01',stage:'抓绒'}])
  page.create(tap({kind:'receipt'}))
  page.switchSource(tap({mode:'linked'}))
  page.pickLot({...tap({}),detail:{value:'0'}})
  assert.equal(page.data.draft.source_lot,'GZ-01')
  page.switchSource(tap({mode:'external'}))
  fill(page,{source:'第三方牧场',operator:'交接人',gross:'1',proof:'A1'})
  await page.submit()
  assert.equal(posts()[0].data.source,'第三方牧场')
  assert.equal(posts()[0].data.source_lot,undefined)
  await resume(page,'factory')
  page.create(tap({kind:'report'}))
  fill(page,{lot:'WO-001',weight:'10'})
  await page.submit()
  assert.equal(posts()[1].data.details,undefined)
  assert.match(posts()[1].data.description,/10 kg/)
})


test('扫码投料提交前离线后库存被冻结，恢复未发送草稿不能绕过检查',async()=>{
  const materials=[{...stock[0]}]
  let online=true
  const requests=device(req=>online&&req.method==='GET'?[200,{...feed,materials}]:null)
  wx.scanCode=opts=>opts.success({result:'SG-01'})
  let page=production()
  await resume(page,'factory')
  page.scan(tap({kind:'process'}))
  fill(page,{...work,qty:'1',loss:'0'})
  page.editInput(batch(0,'amount','1'))
  online=false
  await page.submit()
  assert.ok(!page.data.draft.sent)
  const previous=page.data.draft.request_id
  online=true
  materials[0].status='frozen'
  page=production()
  await resume(page,'factory')
  page.create()
  await page.submit()
  assert.equal(page.data.draft.request_id,previous)
  assert.match(page.data.error,/冻结/)
  assert.equal(requests.filter(x=>x.method==='POST').length,0)
})

test('提交前库存刷新被新请求替代时不能使用旧可用状态',async()=>{
  const {page,posts}=await prepareWork('factory')
  page.create(tap({kind:'process'}))
  fill(page,{...work,qty:'1',loss:'0'})
  page.editInput(batch(0,'lot','SG-01'))
  page.editInput(batch(0,'amount','1'))
  const pending=[]
  const api=wx.request
  wx.request=req=>{
    if(req.method==='POST')return api(req)
    pending.push(req)
    if(pending.length>2)req.success({statusCode:200,data:{...feed,materials:[]}})
  }
  const submitted=page.submit()
  const refresh=page.refresh()
  pending[0].success({statusCode:200,data:{...feed,profile:staff.factory.profile,materials:stock}})
  await submitted
  pending[1].success({statusCode:200,data:{...feed,profile:staff.factory.profile,materials:[]}})
  await refresh
  assert.equal(posts().length,0)
  assert.ok(page.data.error)
})

test('重量上限与服务端一致，不能提交超出 99999999 kg 的数值',async()=>{
  const {page,posts}=await prepareWork('collector',[])
  page.create(tap({kind:'receipt'}))
  fill(page,{operator:'交接人',source:'新牧场',proof:'P-02',gross:'99999999.001'})
  await page.submit()
  assert.equal(posts().length,0)
  assert.ok(page.data.error)
})


for(const role of ['factory','collector']){
  test(role+' 已发出请求超时后，即使库存已扣减仍重发原请求体，确认后清除草稿',async()=>{
    let synced=false
    const materials=[role==='collector'?{...stock[0],stage:'抓绒',lot:'GZ-01'}:{...stock[0]}]
    const requests=device(req=>req.method==='GET'?[200,{...feed,materials}]:synced?[200,{id:'A1',status:'pending'}]:null)
    let page=production()
    await resume(page,role)
    page.create(tap({kind:role==='factory'?'process':'receipt'}))
    page.pickLot({...tap({index:0}),detail:{value:'0'}})
    if(role==='factory'){
      fill(page,{...work,qty:'6',loss:'0'})
      page.editInput(batch(0,'amount','6'))
    }else fill(page,{operator:'交接人',proof:'P-02',gross:'6'})
    await page.submit()
    assert.ok(page.data.draft.sent)
    materials[0].remaining=0
    materials[0].status='exhausted'
    synced=true
    page=production()
    await resume(page,role)
    page.create()
    await page.submit()
    const posts=requests.filter(x=>x.method==='POST')
    assert.equal(posts.length,2)
    assert.deepEqual(posts[0].data,posts[1].data)
    assert.equal(page.data.draft,null)
  })
}

test('超时后重试明确返回冲突时释放只读，允许修订再送审',async()=>{
  let result=null
  const requests=device(req=>req.method==='GET'?[200,feed]:result)
  const page=production()
  await resume(page,'herder')
  page.create(tap({kind:'shear'}))
  fill(page,{herd:'B-07',lot:'GZ-01',weight:'5',proof:'P-01'})
  await page.submit()
  result=[409,{detail:'批号已占用'}]
  await page.submit()
  assert.ok(page.data.error)
  assert.ok(!page.data.draft.sent)
  page.edit(input('lot','GZ-07'))
  result=[200,{id:'new',status:'pending'}]
  await page.submit()
  assert.equal(requests.filter(x=>x.method==='POST').at(-1).data.lot,'GZ-07')
})


test('成衣下线仅列出可用的纱线批，手输和扫码收购批不能提交',async()=>{
  const {page,posts}=await prepareWork('garment',[...stock,{...stock[3],lot:'Y-03',status:'pending'}])
  page.create(tap({kind:'finished'}))
  assert.deepEqual(page.data.available.map(row=>row.lot),['Y-02'])
  fill(page,{...work,style:'XY',size:'L',color:'蓝',qty:'2'})
  page.editInput(batch(0,'amount','1'))
  page.editInput(batch(0,'lot','SG-01'))
  await page.submit()
  assert.match(page.data.error,/纺纱/)
  wx.scanCode=opts=>opts.success({result:'SG-01'})
  page.scan(tap({index:0}))
  await page.submit()
  assert.equal(posts().length,0)
  page.pickLot({...tap({index:0}),detail:{value:'0'}})
  await page.submit()
  assert.equal(posts()[0].data.details.inputs[0].lot,'Y-02')
})

test('退回记录可筛选及查看原因，原批号可重新送审，不自动建草稿',async()=>{
  const records=[{role:'herder',id:'a',lot:'GZ-A',date:'2026-05-10',description:'登记抓绒',status:'rejected',reason:'补齐凭证'}]
  const reqs=device(req=>req.method==='GET'?[200,{...feed,records}]:[200,{id:'b',status:'pending'}])
  const page=production()
  await resume(page,'herder')
  assert.ok(!page.data.draft)
  page.navigate(tap({tab:'records',filter:'rejected'}))
  assert.equal(page.data.visible[0].label,'已退回')
  assert.equal(page.data.visible[0].reason,'补齐凭证')
  page.navigate(tap({tab:'home'}))
  page.create(tap({kind:'shear'}))
  fill(page,{herd:'B-07',lot:'GZ-A',weight:'6',proof:'P-V2'})
  await page.submit()
  assert.equal(reqs.find(r=>r.method==='POST').data.lot,'GZ-A')
})

function staffService(req){
  if(req.path==='/staff/login'){
    const account={'A-01':staff.collector,'B-02':staff.factory,'D-04':staff.second}[req.data.code]
    return account?[200,account]:[401,{detail:'登录码无效'}]
  }
  if(req.path==='/staff/logout')return [200,{}]
  return [200,{round:8,records:[{id:'s1',role:'collector',lot:'PRIVATE',description:'内部收购记录',status:'pending'}],materials:stock}]
}
function signIn(page,code){
  page.inputCode({detail:{value:code}})
  return page.login()
}
test('未绑定不进入工作台，不从旧角色或入口参数推断身份，旧草稿不迁移',async()=>{
  const reqs=device(staffService)
  wx.setStorageSync('xy-role','herder')
  wx.setStorageSync('xy-collect-collector',{source:'私人资料'})
  const page=production()
  await page.onLoad({role:'factory'})
  assert.ok(!page.data.role)
  assert.equal(page.data.profile,null)
  assert.equal(reqs.length,0)
  await signIn(page,' A-01 ')
  assert.equal(page.data.role,'collector')
  assert.equal(page.data.profile.site,'西区收购站')
  assert.equal(page.data.profile.name,'苏桐')
  assert.equal(page.data.draft,null)
  assert.equal(page.data.code,'')
  assert.equal(wx.getStorageSync('xy-staff-token'),'ticket-a')
  assert.equal(reqs[0].path,'/staff/login')
  assert.equal(reqs[0].method,'POST')
  assert.deepEqual(reqs[0].data,{code:'A-01'})
  assert.equal(reqs[0].auth,undefined)
  assert.equal(reqs[1].auth,'Bearer ticket-a')
  assert.ok(reqs.every(r=>!r.role))
  const other=production()
  await other.onLoad({role:'factory'})
  assert.equal(other.data.role,'collector')
})
test('登录码无效不给默认权限',async()=>{
  device(staffService)
  const page=production()
  await page.onLoad()
  await signIn(page,'oops')
  assert.ok(page.data.loginError)
  assert.ok(!page.data.profile)
  assert.ok(!wx.getStorageSync('xy-staff-token'))
})
test('退出清空身份、记录、材料和显示中的草稿，同岗员工互不可见，原员工重登仍可继续',async()=>{
  const reqs=device(staffService)
  const page=production()
  await resume(page)
  page.create()
  page.edit(input('source','私人来源'))
  await page.logout()
  assert.equal(reqs.at(-1).path,'/staff/logout')
  assert.equal(reqs.at(-1).auth,'Bearer ticket-a')
  assert.deepEqual(reqs.at(-1).data,{})
  assert.ok(!wx.getStorageSync('xy-staff-token'))
  assert.ok(!JSON.stringify(page.data).includes('私人来源'))
  assert.deepEqual(page.data.records,[])
  assert.deepEqual(page.data.materials,[])
  assert.equal(page.data.profile,null)
  assert.equal(page.data.editing,false)
  await signIn(page,'D-04')
  assert.equal(page.data.draft,null)
  page.create()
  assert.equal(page.data.draft.site,'东区收购站')
  await page.logout()
  await signIn(page,'A-01')
  assert.equal(page.data.draft.source,'私人来源')
})
test('服务端同账号更换岗位后不复用原岗位的草稿',async()=>{
  let profile=staff.collector.profile
  device(()=>[200,{...feed,profile}])
  const page=production()
  await resume(page)
  page.create()
  page.edit(input('source','原岗位草稿'))
  profile={...staff.factory.profile,id:1}
  await page.refresh()
  assert.equal(page.data.role,'factory')
  assert.equal(page.data.draft,null)
  assert.equal(page.data.editing,false)
})
for(const status of [401,403]){
  test(status+' 读取记录或写单时立即锁定员工页并移除凭据',async()=>{
    let fail=false
    device(req=>fail?[status,{detail:'失效'}]:staffService(req))
    const page=production()
    await resume(page)
    page.create()
    page.edit(input('gross','6'))
    fail=true
    if(status===401)await page.refresh()
    else await page.submit()
    assert.equal(page.data.profile,null)
    assert.equal(page.data.draft,null)
    assert.equal(page.data.role,'')
    assert.equal(page.data.records.length,0)
    assert.ok(page.data.loginError)
    assert.ok(!wx.getStorageSync('xy-staff-token'))
  })
}
test('退出后迟到的刷新与扫码回调不能恢复或覆盖其他人的身份和草稿',async()=>{
  device(staffService)
  const page=production()
  await resume(page)
  let pending,scan
  wx.scanCode=opts=>{scan=opts}
  page.scan(tap({kind:'receipt'}))
  const api=wx.request
  wx.request=opts=>{pending=opts}
  const reading=page.refresh()
  wx.request=api
  await page.logout()
  await signIn(page,'D-04')
  pending.success({statusCode:200,data:{...feed,profile:staff.collector.profile}})
  await reading
  scan.success({result:'GZ-PRIVATE'})
  assert.equal(page.data.profile.id,4)
  assert.equal(page.data.draft,null)
})

test('牧民和收绒员不能越过页面入口打开工厂仅报工或投料表单',async()=>{
  for(const role of ['collector','herder']){
    const {page}=await prepareWork(role)
    for(const kind of ['report','process','finished']){
      page.create(tap({kind}))
      assert.equal(page.data.editing,false)
      assert.equal(page.data.draft,null)
    }
  }
})

test('分梳只能消耗收购批，不能新建成衣单或通过改工序转为纺纱',async()=>{
  const {page,posts}=await prepareWork('factory')
  page.create(tap({kind:'finished'}))
  assert.equal(page.data.draft,null)
  page.create(tap({kind:'process'}))
  assert.deepEqual(page.data.available.map(x=>x.lot),['SG-01','SG-02'])
  fill(page,{...work,qty:'2',loss:'0'})
  page.editInput(batch(0,'lot','D-02'))
  page.editInput(batch(0,'amount','2'))
  await page.submit()
  assert.match(page.data.error,/收购/)
  page.editInput(batch(0,'lot','SG-01'))
  page.data.draft.step='纺纱'
  await page.submit()
  assert.equal(posts().length,0)
})

test('工厂账号重启时隔离已发送的旧成衣、纺纱和伪造重试草稿',async()=>{
  const requests=device(()=>[200,feed])
  const key='xy-staff-draft-2-factory'
  for(const [kind,step,replay] of [['finished','成衣','成衣'],['process','纺纱','纺纱'],['process','分梳','成衣']]){
    const draft={kind,step,request_id:'legacy',round:8,site:'旧工厂',inputs:[{lot:'SG-01',amount:'6'}],
      sent:true,submittedBody:{request_id:'legacy',round:8,details:{kind,step:replay}}}
    wx.setStorageSync(key,draft)
    const page=production()
    await resume(page,'factory')
    assert.equal(page.data.draft,null)
    assert.ok(!wx.getStorageSync(key))
    page.create(tap({kind:'process'}))
    assert.equal(page.data.draft.step,'分梳')
    await page.submit()
  }
  assert.ok(!requests.some(r=>r.method==='POST'))
})

test('纺纱仅选已放行的分梳批，纱支、股数和色号都必填',async()=>{
  const {page,posts}=await prepareWork('spinner')
  assert.equal(page.data.role,'spinner')
  page.create(tap({kind:'process'}))
  assert.deepEqual(page.data.available.map(x=>x.lot),['D-02'])
  page.pickLot({...tap({index:0}),detail:{value:'0'}})
  page.editInput(batch(0,'amount','1.5'))
  fill(page,{...work,lot:'Y-99',qty:'1.45',loss:'0.05'})
  for(const [field,value] of [['yarn_count','26 Nm'],['plies','2'],['color','白 01']]){
    await page.submit()
    assert.equal(posts().length,0)
    fill(page,{[field]:value})
  }
  await page.submit()
  assert.deepEqual(posts()[0].data.details,{kind:'process',step:'纺纱',team:'一组',date:'2026-05-06',site:'三车间',order:'WO-012',
    inputs:[{lot:'D-02',amount:'1.5'}],qty:'1.45',loss:'0.05',yarn_count:'26 Nm',plies:'2',color:'白 01'})
})

function shop(){
  const item={store_id:20,store:'西店',lot:'C-09',style:'雾蓝开衫',state:'available',token:'XY-C-09-001',order:null}
  const order={code:'SHIP-1',store_id:20,store:'西店',status:'sent',items:['XY-C-09-003']}
  return {
    stores:[{id:20,name:'西店',region:'150602'}],
    orders:[order,{...order,store_id:21,store:'东店',code:'SHIP-X',items:['OTHER']}],
    items:[item,{...item,token:'XY-C-09-002',state:'sold',order:'S-22'},{...item,token:'XY-C-09-003',state:'transit',order:'SHIP-1'},
      {...item,store_id:21,store:'东店',token:'OTHER'}],
    history:[{token:'XY-C-09-002',action:'sell',operator:'程欣',store:'西店',at:'2026-05-06',reason:''}]
  }
}
async function storePage(retail=shop(),response=()=>[200,{status:'sold',order:'S-23'}]){
  const requests=device(req=>req.method==='GET'?[200,{...feed,materials:[],retail}]:response(req))
  const page=production()
  await resume(page,'retail')
  assert.equal(page.data.role,'retail')
  return {page,posts:()=>requests.filter(req=>req.method==='POST')}
}
test('门店已收货但被暂停销售的单件不进入可售数量或列表，扫码也不能销售',async()=>{
  const retail=shop()
  retail.items[0].sellable=false
  const {page,posts}=await storePage(retail)
  assert.equal(page.data.shop.availableCount,0)
  page.navigate(tap({tab:'records',filter:'available'}))
  assert.deepEqual(page.data.stockList,[])
  wx.scanCode=opts=>opts.success({result:'XY-C-09-001'})
  page.scan(tap({kind:'sell'}))
  assert.match(page.data.piece.label,/暂停/)
  await page.submit()
  assert.equal(posts().length,0)
})
test('门店在提交前重新检查销售资格，暂停发布后已售单件仍可原单退货',async()=>{
  const retail=shop()
  retail.items[0].sellable=true
  const {page,posts}=await storePage(retail)
  assert.equal(page.data.shop.availableCount,1)
  page.create(tap({kind:'sell',token:'XY-C-09-001'}))
  retail.items[0].sellable=false
  await page.submit()
  await page.submit()
  assert.equal(posts().length,0)
  retail.items[1].sellable=false
  const returns=await storePage(retail,()=>[200,{status:'returned'}])
  returns.page.create(tap({kind:'return',token:'XY-C-09-002'}))
  fill(returns.page,{order:'S-22',reason:'尺码不合'})
  await returns.page.submit()
  assert.equal(returns.posts()[0].path,'/retail/return')
})
test('本店流水按历史原单检索退货，保留当次单号',async()=>{
  const retail=shop()
  retail.history.push({...retail.history[0],action:'return',reason:'尺码不合',order:'S-21'})
  const {page}=await storePage(retail)
  page.navigate(tap({tab:'records',filter:'history'}))
  page.search({detail:{value:'s-21'}})
  assert.deepEqual(page.data.events.map(h=>h.order),['S-21'])
})
test('门店仅展示本店交接和库存，扫码预览单件后才能按整单签收',async()=>{
  const {page,posts}=await storePage(shop(),()=>[200,{status:'received'}])
  assert.ok(!JSON.stringify(page.data).includes('OTHER'))
  page.create(tap({kind:'process'}))
  assert.equal(page.data.draft,null)
  wx.scanCode=opts=>opts.success({result:'XY-C-09-003'})
  page.scan(tap({kind:'receive'}))
  assert.deepEqual(page.data.shipment.items,['XY-C-09-003'])
  assert.equal(posts().length,0)
  await page.submit()
  assert.equal(posts()[0].path,'/retail/receive')
  const {request_id,...fields}=posts()[0].data
  assert.ok(request_id)
  assert.deepEqual(fields,{round:8,order:'SHIP-1'})
  assert.equal(page.data.draft,null)
})
test('门店扫码预览款式与状态，销售丢包后即使已售也按原单重试，显示销售单号',async()=>{
  const retail=shop()
  let synced=false
  const {page,posts}=await storePage(retail,()=>synced?[200,{status:'sold',order:'S-23'}]:null)
  wx.scanCode=opts=>opts.success({result:'http://127.0.0.1:5173/t/XY-C-09-001'})
  page.scan(tap({kind:'sell'}))
  assert.equal(page.data.piece.style,'雾蓝开衫')
  assert.equal(page.data.piece.state,'available')
  assert.equal(posts().length,0)
  await page.submit()
  assert.ok(page.data.draft.sent)
  Object.assign(retail.items[0],{state:'sold',order:'S-23'})
  synced=true
  const next=production()
  await resume(next,'retail')
  next.create()
  await next.submit()
  assert.equal(posts().length,2)
  assert.equal(posts()[0].path,'/retail/sell')
  assert.deepEqual(posts()[0].data,posts()[1].data)
  const {request_id,...fields}=posts()[0].data
  assert.ok(request_id)
  assert.deepEqual(fields,{round:8,token:'XY-C-09-001'})
  assert.match(next.data.confirmation,/S-23/)
  assert.equal(next.data.draft,null)
})
test('门店手输原单退货必须核对单件、原单和退货原因',async()=>{
  const {page,posts}=await storePage(shop(),()=>[200,{status:'returned'}])
  page.create(tap({kind:'return'}))
  fill(page,{token:'XY-C-09-002',order:'S-22'})
  await page.submit()
  fill(page,{order:'S-21',reason:'尺码不合'})
  await page.submit()
  assert.equal(posts().length,0)
  fill(page,{order:'S-22'})
  await page.submit()
  assert.equal(posts()[0].path,'/retail/return')
  const {request_id,...fields}=posts()[0].data
  assert.ok(request_id)
  assert.deepEqual(fields,{round:8,token:'XY-C-09-002',order:'S-22',reason:'尺码不合'})
})
test('异店交接、重复售出、在途销售、重复退货和管理操作无法提交',async()=>{
  for(const [kind,fields] of [['receive',{order:'SHIP-X'}],['sell',{token:'OTHER'}],['sell',{token:'XY-C-09-002'}],
    ['sell',{token:'XY-C-09-003'}],['return',{token:'XY-C-09-002',order:'S-22',reason:'重复'}],['ship',{}],['restock',{}]]){
    const retail=shop()
    if(kind==='return')retail.items[1].state='returned'
    const {page,posts}=await storePage(retail)
    page.create(tap({kind}))
    fill(page,fields)
    await page.submit()
    assert.equal(posts().length,0)
    assert.ok(!page.data.draft||page.data.error)
  }
})

test('打开相机后微信回到前台重刷同一张退货草稿，仍能读入单件号',async()=>{
  const {page}=await storePage()
  page.create(tap({kind:'return'}))
  let scan
  wx.scanCode=opts=>{scan=opts}
  page.scan()
  page.onHide()
  await page.onShow()
  scan.success({result:'XY-C-09-002'})
  assert.equal(page.data.piece?.token,'XY-C-09-002')
})

test('本店收货清单刷新后发生变化时，重新确认后才可签收',async()=>{
  const retail=shop()
  const {page,posts}=await storePage(retail,()=>[200,{status:'received'}])
  page.create(tap({kind:'receive',order:'SHIP-1'}))
  retail.orders[0].items.push('XY-C-09-004')
  await page.submit()
  assert.equal(posts().length,0)
  assert.ok(page.data.error)
  assert.equal(page.data.shipment.items.length,2)
  await page.submit()
  assert.equal(posts().length,1)
})
test('无效重试草稿不能破坏本店工作台登录',async()=>{
  const {page}=await storePage()
  page.create(tap({kind:'sell'}))
  const draft={...page.data.draft,token:null,sent:true}
  draft.submittedBody={round:8,request_id:draft.request_id,token:'FAKE'}
  wx.setStorageSync('xy-staff-draft-7-retail',draft)
  const next=production()
  await resume(next,'retail')
  assert.equal(next.data.role,'retail')
  assert.equal(next.data.draft,null)
})
