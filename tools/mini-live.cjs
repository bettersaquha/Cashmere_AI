// Start the local API and open publication G-0286 before running this integration check.
// Login and logout by default. --write-demo records one visit, submits three pending records
// and sends a long-term response only if the round has no existing feedback.
const assert = require('node:assert/strict')
const prefix = 'http://127.0.0.1:8765/api/v1'
const write = process.argv.includes('--write-demo')
const storage = new Map()
const logs = []
const requests = []
global.wx = {
  getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),
  showToast(){},pageScrollTo(){},setNavigationBarColor(){},setBackgroundColor(){},setTabBarStyle(){},setTabBarItem(){},
  request({url,method,header,data,success,fail}){
    assert.ok(url.startsWith(prefix+'/'))
    if(!write&&method!=='GET')assert.ok(['/staff/login','/staff/logout'].includes(url.slice(prefix.length)))
    requests.push(fetch(url,{method,headers:{...header,'content-type':'application/json'},
      body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(6000)})
      .then(async response=>{
        const body=await response.json()
        logs.push({method,path:url.slice(prefix.length),status:response.status,detail:body.detail||''})
        success({statusCode:response.status,data:body})
      }).catch(err=>{
        logs.push({method,path:url.slice(prefix.length),status:0,detail:err.message})
        fail(err)
      }))
  }
}
function load(path){
  let page
  global.Page=p=>{page=p}
  require('../'+path)
  page.setData=data=>Object.assign(page.data,data)
  return page
}
async function operations(){
  const response=await fetch('http://127.0.0.1:5173/api/v1/ops',{headers:{'X-Demo-Role':'admin'}})
  assert.ok(response.ok)
  return response.json()
}
async function run(){
  const before=await operations()
  assert.equal(before.dataset,'demo')
  const detail=load('miniprogram/pages/detail/index')
  detail.onLoad({id:'G-0286',from:write?'scan':'wallet'})
  await detail.onShow()
  assert.equal(detail.data.offline,false)
  assert.equal(detail.data.p?.batch,'C-09')
  assert.equal(detail.data.steps.find(x=>x.code==='M-01').upstream,'SG-01、SG-02')
  const qc=load('miniprogram/pages/quality/index')
  qc.onLoad({id:'G-0286',report:detail.data.reports[0].id})
  try{
    await qc.onShow()
    assert.ok(qc.data.report.items[0].passed)
  }finally{qc.onUnload()}
  const page=load('production/pages/work/index')
  await page.onLoad()
  const field=(field,value)=>page.edit({currentTarget:{dataset:{field}},detail:{value}})
  const tag=Date.now().toString(36).toUpperCase()
  for(const [role,name] of [['herder','牧民'],['collector','收绒'],['factory','分梳'],['spinner','纺纱'],['garment','成衣制造'],['retail','零售']]){
    const code=require('node:fs').readFileSync(require('node:path').join(__dirname,'../.local/生产账号',name+'.txt'),'utf8').trim()
    page.inputCode({detail:{value:code}})
    await page.login()
    assert.ok(page.data.online,page.data.notice)
    assert.equal(page.data.role,role)
    assert.equal(page.data.round,before.round)
    const token=storage.get('xy-staff-token')
    try{
      if(role==='retail')assert.equal(page.data.shop.store.name,page.data.profile.site)
      if(!write||!['herder','collector','factory'].includes(role))continue
      const kind={herder:'shear',collector:'receipt',factory:'report'}[role]
      page.create({currentTarget:{dataset:{kind}}})
      const lot=({herder:'GZ-',collector:'外部牧场-',factory:'P-'})[role]+tag
      if(role==='collector'){field('source',lot);field('gross','61');field('tare','1');field('operator','模拟交接人')}
      else{field('lot',lot);field('weight',role==='herder'?'60':'40')}
      if(role==='herder')field('herd','H-'+tag)
      if(role!=='factory')field('proof','TEST-'+tag)
      await page.submit()
      assert.ok(!page.data.error,page.data.error)
      assert.ok(page.data.records.some(x=>x.status==='pending'&&(x.description.includes(lot)||x.lot===lot)))
    }finally{
      await page.logout()
      assert.equal(page.data.profile,null)
      const revoked=await fetch(prefix+'/records',{headers:{Authorization:'Bearer '+token}})
      assert.equal(revoked.status,401)
    }
  }
  if(write){
    console.log('已提交三笔待审记录，批次尾号 '+tag)
    if(!(await operations()).feedback.length){
      const wear=load('miniprogram/pages/wear/index')
      wear.onLoad({id:'G-0286'})
      await wear.onShow()
      wear.data.answers=['明显','少量','再想想','31 至 60 天','1 至 3 次']
      wear.data.remark='袖口起球'
      await wear.save()
      assert.ok(wear.data.note?.coupon,wear.data.error)
      const after=await operations()
      assert.ok(after.feedback.some(x=>x.answers.includes('袖口起球')))
      for(const code of ['SG-01','SG-02','T-18','C-09']){
        assert.equal(after.lots.find(x=>x.lot===code).feedback_count,1)
      }
    }else console.log('已有回访，跳过写入以保留原记录')
  }
  await Promise.all(requests)
  assert.ok(logs.every(x=>x.status===200))
  console.log('两个小程序的本地 API 检查通过 · 第 '+before.round+' 轮 · '+(write?'含演示写入':'未改业务数据'))
}
run().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>console.table(logs))
