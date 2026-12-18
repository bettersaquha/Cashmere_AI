// node tools/mini-compile.cjs <WeChat developer tools .../node_modules/wcc-exec>
// Only compile the production project. Drive the resulting template in memory.
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const path=require('node:path')
const vm=require('node:vm')
const compilerDir=process.argv[2]
if(!compilerDir)throw new Error('请指定微信开发者工具的 wcc-exec 目录')
const args={cwd:path.resolve(__dirname,'../production'),windowsHide:true,encoding:'utf8'}
assert.ok(require('../production/app.json').pages.includes('pages/work/index'))
require('../production/pages/work/index.json')
const template='./pages/work/index.wxml'
const src=execFileSync(path.resolve(compilerDir,'wcc.exe'),[template],args)
execFileSync(path.resolve(compilerDir,'wcsc.exe'),['./app.wxss','./art.wxss','./pages/work/index.wxss'],args)
const context=vm.createContext({window:{},console})
vm.runInContext(src,context)
const render=context.$gwx(template)
let page
const submitted=[]
const staff=[
  {id:1,name:'张禾',role:'herder',site:'示例牧场'},
  {id:2,name:'陈雨',role:'collector',site:'示例收购站'},
  {id:3,name:'林雪',role:'factory',site:'示例工厂'},
  {id:4,name:'陈纱',role:'spinner',site:'纺纱车间'},
  {id:5,name:'朱英',role:'garment',site:'成衣车间'},
  {id:6,name:'杨红',role:'retail',site:'示例门店'}
]
const loginCodes=staff.map(p=>p.id.toString(16).padStart(24,'0'))
global.Page=p=>{page=p}
global.wx={
  getStorageSync(){},setStorageSync(){},removeStorageSync(){},showToast(){},pageScrollTo(){},
  request({url,header,method,data,success}){
    assert.ok(!header['X-Demo-Role'])
    if(url.endsWith('/staff/login')){
      const profile=staff[loginCodes.indexOf(data.code)]
      return success({statusCode:200,data:{token:'ticket-'+profile.id,profile}})
    }
    const profile=staff.find(s=>header.Authorization==='Bearer ticket-'+s.id)
    assert.ok(profile)
    if(url.endsWith('/staff/logout'))return success({statusCode:200,data:{}})
    if(method==='POST'){
      submitted.push(data)
      if(url.endsWith('/retail/sell'))return success({statusCode:200,data:{status:'sold',order:'SALE-01'}})
      return success({statusCode:200,data:{id:'demo',status:'pending'}})
    }
    if(profile.role==='retail')return success({statusCode:200,data:{profile,round:1,records:[],materials:[],retail:{
      stores:[{id:12,name:'示例门店',region:'150602'}],orders:[],history:[],
      items:[{store_id:12,store:'示例门店',lot:'C-09',style:'蓝衫',state:'available',token:'XY-C-09-001',order:null}]
    }}})
    const collector=profile.role==='collector'
    const materials=(collector?['GZ-01']:['SG-01','SG-02','D-07','Y-07']).map(lot=>({
      lot,stage:collector?'抓绒':lot==='D-07'?'分梳':lot==='Y-07'?'纺纱':'收购',remaining:6,unit:'kg',status:'available'
    }))
    const records=[{id:'r0',role:profile.role,status:'rejected',date:'2026-05-01',lot:'GZ-01',description:'原单',reason:'缺少交接凭证'}]
    success({statusCode:200,data:{profile,round:1,records,materials}})
  }
}
require('../production/pages/work/index')
page.setData=patch=>Object.assign(page.data,structuredClone(patch))

function flatten(node){return [node,...(node.children||[]).flatMap(flatten)]}
function dispatch(fn,value,match={},label=''){
  context.json=JSON.stringify(page.data)
  const nodes=flatten(render(vm.runInContext('JSON.parse(json)',context)))
  const matches=nodes.filter(node=>node.attr&&(!label||flatten(node).includes(label))).filter(({attr})=>[attr.bindtap,attr.bindinput,attr.bindchange].includes(fn)
    &&Object.keys(match).every(key=>attr['data-'+key]===match[key]))
  assert.equal(matches.length,1,fn+' '+JSON.stringify(match))
  const {attr}=matches[0]
  assert.ok(!attr.disabled)
  const dataset=Object.fromEntries(Object.entries(attr).filter(([key])=>key.startsWith('data-')).map(([k,v])=>[k.slice(5),v]))
  return page[fn]({currentTarget:{dataset},detail:{value}})
}
function fill(fields){
  for(const [field,value] of Object.entries(fields))dispatch('edit',value,{field})
}
async function submit(){
  const n=submitted.length
  await dispatch('submit')
  assert.equal(submitted.length,n+1,page.data.error)
  return submitted.at(-1)
}
async function login(id){
  if(page.data.profile){
    dispatch('navigate',null,{tab:'me'},'我的')
    await dispatch('logout')
  }
  context.json=JSON.stringify(page.data)
  const initial=flatten(render(vm.runInContext('JSON.parse(json)',context)))
  assert.equal(initial.filter(x=>x.tag==='wx-input').length,1)
  const input=initial.find(x=>x.tag==='wx-input')
  assert.ok(Number(input.attr.maxlength)>=24)
  assert.match(loginCodes[id-1],/^[a-fA-F0-9]{24}$/)
  assert.ok(!initial.some(x=>x.attr?.['data-role']))
  dispatch('inputCode',loginCodes[id-1])
  await dispatch('login')
  assert.equal(page.data.profile.id,id)
  context.json=JSON.stringify(page.data)
  const work=flatten(render(vm.runInContext('JSON.parse(json)',context)))
  assert.ok(!work.some(x=>x.attr?.['data-role']))
  assert.ok(work.includes(staff[id-1].site))
  assert.equal(work.some(x=>x.attr?.['data-kind']==='report'),staff[id-1].role==='factory')
  assert.equal(work.some(x=>x.attr?.['data-kind']==='finished'),staff[id-1].role==='garment')
}
async function run(){
  await page.onLoad()
  await login(1)
  context.json=JSON.stringify(page.data)
  const home=flatten(render(vm.runInContext('JSON.parse(json)',context))).filter(x=>typeof x==='string').join(' ')
  assert.match(home,/缺少交接凭证/)
  assert.match(home,/重新登记/)
  for(const filter of ['pending','approved','rejected']){
    dispatch('navigate',null,{tab:'records',filter})
    assert.equal(page.data.filter,filter)
    assert.equal(page.data.visible.length,filter==='rejected'?1:0)
    dispatch('navigate',null,{tab:'home'})
  }
  dispatch('create',null,{kind:'shear'})
  fill({lot:'GZ-01',weight:'6',proof:'P-01',herd:'B-07'})
  assert.equal((await submit()).details.kind,'shear')

  await login(2)
  dispatch('create',null,{kind:'receipt'})
  dispatch('switchSource',null,{mode:'linked'})
  dispatch('pickLot','0')
  fill({operator:'交接人',gross:'7',tare:'1',proof:'P-02'})
  assert.equal((await submit()).source_lot,'GZ-01')

  await login(3)
  dispatch('create',null,{kind:'process'})
  fill({step:'0',lot:'D-07',order:'M-01',team:'一组',qty:'9.6',loss:'0.4'})
  dispatch('pickLot','0',{index:0})
  dispatch('editInput','6',{field:'amount',index:0})
  dispatch('addInput')
  dispatch('pickLot','1',{index:1})
  dispatch('editInput','4',{field:'amount',index:1})
  const merged=await submit()
  assert.equal(merged.details.step,'并批')
  assert.equal(merged.details.inputs[1].lot,'SG-02')

  dispatch('create',null,{kind:'report'})
  fill({lot:'P-05',weight:'5'})
  assert.equal((await submit()).details,undefined)

  await login(4)
  dispatch('create',null,{kind:'process'})
  fill({lot:'Y-07',order:'Y-01',team:'一组',qty:'3.2',loss:'0.1',yarn_count:'26 Nm',plies:'2',color:'白'})
  dispatch('pickLot','0',{index:0})
  dispatch('editInput','3.3',{field:'amount',index:0})
  assert.equal((await submit()).details.inputs[0].lot,'D-07')

  await login(5)
  dispatch('create',null,{kind:'finished'})
  fill({lot:'C-09',order:'F-01',team:'一组',qty:'10',style:'XY01',color:'白',size:'M'})
  dispatch('pickLot','0',{index:0})
  dispatch('editInput','3.2',{field:'amount',index:0})
  const finished=await submit()
  assert.equal(finished.details.qty,10)
  assert.equal(finished.details.inputs[0].lot,'Y-07')

  await login(6)
  dispatch('create',null,{kind:'sell'})
  fill({token:'XY-C-09-001'})
  assert.equal((await submit()).token,'XY-C-09-001')
  context.json=JSON.stringify(page.data)
  assert.match(flatten(render(vm.runInContext('JSON.parse(json)',context))).join(' '),/SALE-01/)
  console.log('WXML 与 WXSS 编译通过，已从六岗渲染控件提交抓绒、关联收购、并批、仅报工、纺纱、成衣和销售模拟单据。')
}
run().catch(err=>{console.error(err);process.exitCode=1})
