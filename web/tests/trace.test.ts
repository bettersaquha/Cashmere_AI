import { describe, expect, test, vi, afterEach } from 'vitest'
import { flushPromises, mount, enableAutoUnmount } from '@vue/test-utils'
import App from '../src/App.vue'
enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())
const item = {
  display_code:'G-0286', style:'圆领羊绒衫', finished_lot:'C-09', dataset:'demo',
  origin:{declared:['鄂托克旗'], input_lots:2, unknown_lots:1},
  steps:[{stage:'织造', lot:'T-18', date:'2024-11-01', source:'工单', place:'鄂尔多斯', description:'合并原料'}],
  reports:[{id:'QC-01',scope:'C-09', type:'企业自检'}], version:1, status:'published', round:5
}
const report = {...item.reports[0], round:5, dataset:'demo', date:'2024-11-01', conclusion:'样品符合要求',
  items:[{name:'演示项目', standard:'0–10', value:8, unit:'分', passed:true}]}
const path = '/api/v1/public/items/G-0286'
function openPage(url:string, responses:Record<string,Response>) {
  history.replaceState({},'',url)
  const requests:{url:string, data:any}[]=[]
  vi.stubGlobal('fetch', async (url:string, options:RequestInit={})=>{
    if (options.body) requests.push({url,data:JSON.parse(String(options.body))})
    return responses[url]?.clone() ?? Response.json({detail:'未知编号'},{status:404})
  })
  return {page:mount(App),requests}
}
describe('普通相机入口',()=>{
  test('展示混批缺口且只计一次访问，复查时撤回则去掉结论',async()=>{
    const responses = {
      [path]:Response.json(item), [path+'/reports/QC-01']:Response.json(report),
      '/api/v1/public/visits':Response.json({counted:true,first:false})
    }
    const {page,requests}=openPage('/t/G-0286?region=FR',responses)
    await flushPromises()
    expect(page.text()).toContain('C-09')
    expect(page.text()).toContain('1 批产区待核实')
    expect(page.text()).toContain('鄂托克旗')
    expect(page.text()).toContain('T-18')
    await page.get('[data-report]').trigger('click')
    await flushPromises()
    expect(page.text()).toContain('样品符合要求')
    responses[path+'/reports/QC-01']=Response.json({detail:'撤回'},{status:410})
    await page.get('[data-report]').trigger('click')
    await flushPromises()
    expect(page.text()).not.toContain('样品符合要求')
    expect(page.text()).toContain('暂停')
    expect(requests).toEqual([{url:'/api/v1/public/visits',data:{
      token:'G-0286',region:'FR',round:5,session:expect.any(String),event_id:expect.any(String)
    }}])
  })
  test('未知码不能回落到预置衣物或上报访问',async()=>{
    const {page,requests}=openPage('/t/G-0000',{[path]:Response.json(item)})
    await flushPromises()
    expect(page.text()).toContain('未找到')
    expect(page.text()).not.toContain('C-09')
    expect(requests).toHaveLength(0)
  })
  test('访问统计失败不阻塞阅读，重试使用同一事件号且默认无地区',async()=>{
    const {page,requests}=openPage('/t/G-0286',{[path]:Response.json(item)})
    await flushPromises()
    expect(page.text()).toContain('C-09')
    await page.get('[data-retry-visit]').trigger('click')
    await flushPromises()
    expect(requests).toHaveLength(2)
    expect(requests[1].data.event_id).toBeTruthy()
    expect(requests[1].data).toEqual(requests[0].data)
    expect(requests[0].data).not.toHaveProperty('region')
  })
})
test('演示首页可进入大厅、管理与指定模拟地区的扫码页',async()=>{
  const {page}=openPage('/',{})
  expect(page.find('a[href="/ops"]').exists()).toBe(true)
  expect(page.find('a[href^="http://127.0.0.1:5174"]').exists()).toBe(true)
  await page.get('select').setValue('FR')
  expect(page.find('a[href="/t/G-0286?region=FR"]').exists()).toBe(true)
})
test('企业按批次预览报告不增加消费者扫码',async()=>{
  const {page,requests}=openPage('/preview/G-0286',{[path]:Response.json(item)})
  await flushPromises()
  expect(page.text()).toContain('C-09')
  expect(page.text()).toContain('企业预览')
  expect(requests).toHaveLength(0)
})
test('手输新单件码保留完整批号大小写，原有样衣仍可小写输入',async()=>{
  const {page}=openPage('/',{})
  const field=page.get('input')
  const code='XY-'+('ab_CD-1234'.repeat(4))+'-001'
  expect((field.element as HTMLInputElement).maxLength).toBeGreaterThanOrEqual(code.length)
  await field.setValue(code)
  expect(page.get('form a').attributes('href')).toBe('/t/'+code)
  await field.setValue('g-0286')
  expect(page.get('form a').attributes('href')).toBe('/t/G-0286')
})
test.each(['preview','t'])('新单件 %s 支持按原批号查询报告，只有公开查询计入访问',async entry=>{
  const token='XY-abc_XX-90-001',lot='abc_XX-90',id='DEMO-QC-abc_XX-90-R1'
  const url='/api/v1/public/items/'+token
  const {page,requests}=openPage('/'+entry+'/'+token,{
    [url]:Response.json({...item,display_code:token,finished_lot:lot,reports:[{...report,id,scope:lot}]}),
    [url+'/reports/'+id]:Response.json({...report,id,scope:lot}),
    '/api/v1/public/visits':Response.json({counted:true,first:false})
  })
  await flushPromises()
  expect(page.text()).toContain(token)
  await page.get('[data-report]').trigger('click')
  await flushPromises()
  expect(page.text()).toContain('样品符合要求')
  expect(requests).toHaveLength(entry==='t'?1:0)
  if(entry==='t')expect(requests[0].data.token).toBe(token)
})
test('未提供原料数量时不误写为零投入',async()=>{
  const {page}=openPage('/t/G-0321',{'/api/v1/public/items/G-0321':Response.json({...item,
    display_code:'G-0321',finished_lot:'C-25',origin:{declared:[],input_lots:0,unknown_lots:0},
    steps:[],reports:[]})})
  await flushPromises()
  expect(page.text()).toContain('暂无原料')
  expect(page.text()).not.toContain('共投入 0 批')
})
test('同一标签页刷新保留访问会话，模拟地区改变则新建会话',async()=>{
  const data={[path]:Response.json(item), '/api/v1/public/visits':Response.json({counted:true,first:false})}
  const first=openPage('/t/G-0286?region=CN',data)
  await flushPromises()
  first.page.unmount()
  const next=openPage('/t/G-0286?region=CN',data)
  await flushPromises()
  next.page.unmount()
  const changed=openPage('/t/G-0286?region=JP',data)
  await flushPromises()
  expect(next.requests[0].data.session).toBe(first.requests[0].data.session)
  expect(next.requests[0].data.event_id).not.toBe(first.requests[0].data.event_id)
  expect(changed.requests[0].data.session).not.toBe(first.requests[0].data.session)
})
test('公开产业背景指向市农牧局并与单件证据分开',async()=>{
  const {page}=openPage('/t/G-0286',{[path]:Response.json(item)})
  await flushPromises()
  expect(page.find('a[href="https://nmj.ordos.gov.cn/xxgk/fdzdgknr/jytabl/zxta/202606/t20260618_1802187.html"]').exists()).toBe(true)
  expect(page.text()).toContain('不作为该样衣的产地凭证')
})

test.each(['reload','back_forward'])('同一历史记录的 %s 重用访问号，新轮次单独计数',async type=>{
  const data={[path]:Response.json(item), '/api/v1/public/visits':Response.json({counted:true,first:false})}
  const {page,requests}=openPage('/t/G-0286',data)
  await flushPromises()
  page.unmount()
  vi.stubGlobal('performance',{getEntriesByType:()=>[{type}],now:()=>Date.now()})
  const again=mount(App)
  await flushPromises()
  again.unmount()
  data[path]=Response.json({...item,round:6})
  mount(App)
  await flushPromises()
  expect(requests[1].data.event_id).toBe(requests[0].data.event_id)
  expect(requests[2].data.event_id).not.toBe(requests[0].data.event_id)
  expect(requests[2].data.round).toBe(6)
})

test('演示重置后旧报告和旧批次不可见，可在原页重新查询',async()=>{
  const data={[path]:Response.json(item),[path+'/reports/QC-01']:Response.json(report),
    '/api/v1/public/visits':Response.json({counted:true,first:false})}
  const {page,requests}=openPage('/t/G-0286',data)
  await flushPromises()
  await page.get('[data-report]').trigger('click')
  await flushPromises()
  expect(page.text()).toContain('样品符合要求')
  data[path+'/reports/QC-01']=Response.json({...report,round:6})
  data[path]=Response.json({...item,round:6,finished_lot:'C-12'})
  window.dispatchEvent(new Event('pageshow'))
  await flushPromises()
  expect(page.text()).not.toContain('C-09')
  expect(page.text()).not.toContain('样品符合要求')
  expect(page.text()).toContain('重新查询')
  await page.get('button').trigger('click')
  await flushPromises()
  expect(page.text()).toContain('C-12')
  expect(requests[1].data.round).toBe(6)
})
