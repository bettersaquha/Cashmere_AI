import { expect,test,vi,afterEach } from 'vitest'
import { mount,enableAutoUnmount,flushPromises } from '@vue/test-utils'
import App from '../src/App.vue'

enableAutoUnmount(afterEach)
afterEach(()=>vi.unstubAllGlobals())
const overview={
  round:4,dataset:'demo',metrics:{round:4,seq:15,scans:36,first_scans:17,sales:5,kg:66,feedback:1,
    regions:[],unknown:36,metrics_at:'2026-12-16T13:00:00+08:00',heat_at:null,dataset:'demo'},
  receipts:[{id:'SG-04',source:'A',site:'B',gross:61,tare:1,net:60,status:'pending',date:'2026-12-16',operator:'交接员甲',proof:'RC-123'}],
  records:[{id:'J-01',lot:'T-12',role:'factory',description:'新工单',status:'pending',date:'2026-12-16'},
    {id:'J-02',lot:'C-16',role:'factory',description:'成衣下线',status:'approved',date:'2026-12-16',items:['XY-C-16-001']}],
  inspections:[
    {lot:'SG-05',status:'pending',value:null,report:null,can_test:true},
    {lot:'SG-06',status:'missing',value:null,report:null,can_test:true},
    {lot:'SG-07',status:'review',value:0,report:null,can_test:false},
    {lot:'SG-08',status:'pass',value:10,report:'DEMO-R08',can_test:false},
    {lot:'SG-03',status:'fail',value:11,report:null,can_test:false}
  ],
  ncr:[{id:'NC1',lot:'SG-03',reason:'超限',status:'open',result:''}],
  feedback:[{id:1,stage:'year1',token:'G-0286',lot:'C-09',answers:['袖口起球'],date:'2026-12-16'}, {id:2,stage:'first',token:'G-0286',lot:'C-09',answers:['柔软'],date:'2025-12-16'},{id:3,stage:'long_term',token:'G-0286',lot:'C-09',answers:['仍常穿'],date:'2026-12-16'}],
  publications:['G-0286','G-0287','G-0321'].map((token,i)=>({token,style:'圆领',lot:i===2?'C-25':'C-09',status:'published',version:1,sold:i!==2})),
  lots:[{lot:'C-09',stage:'成品',parents:['T-18'],feedback_count:1},{lot:'T-18',stage:'织造',parents:['SG-01','SG-02'],feedback_count:1},
    {lot:'C-16',stage:'成衣',parents:['T-12'],feedback_count:0}]
}
async function openOps(payload:object=overview,loseResponse=false){
  history.replaceState({},'','/ops')
  const writes:unknown[]=[]
  vi.stubGlobal('fetch',async(url:string,options:RequestInit)=>{
    const role=new Headers(options.headers).get('X-Demo-Role')
    if(url==='/api/v1/ops'&&role==='admin')return Response.json(payload)
    if(options.method==='POST'){
      writes.push([url,role,JSON.parse(String(options.body))])
      if(loseResponse && writes.length===1)throw new TypeError('网络中断')
    }
    return Response.json({})
  })
  vi.stubGlobal('confirm',vi.fn(()=>true))
  const page=mount(App,{global:{stubs:{Trend:true}}})
  const click=async (name:string)=>{
    const btn=page.findAll('button').find(b=>b.text().includes(name))
    expect(btn,name).toBeDefined()
    await btn!.trigger('click')
    await flushPromises()
  }
  await flushPromises()
  return {page,writes,click}
}
test('工作台仅展示业务入口、待办和批次，三个导航组包含全部功能',async()=>{
  const {page,click,writes}=await openOps()
  expect(page.findAll('aside nav').map(n=>n.get('small').text())).toEqual(['工作空间','生产管理','质量与服务'])
  const destinations=['收绒管理','批次追溯','质量检验','溯源码管理','零售管理','客户反馈']
  expect(page.findAll('.shortcuts button')).toHaveLength(destinations.length)
  for(const name of destinations){
    const button=page.findAll('.shortcuts button').find(b=>b.text().includes(name))!
    await button.trigger('click')
    expect(page.get('h1').text()).toBe(name)
    expect(page.get('aside [aria-current="page"]').text()).toBe(name)
    await click('工作台')
  }
  expect(page.get('h1').text()).toBe('工作台')
  expect(page.find('.metrics,trend-stub,.plot').exists()).toBe(false)
  expect(page.text()).not.toMatch(/扫码量|净销量|收绒量|回访量|溯源码访问趋势|导出报表/)
  expect(page.text()).toContain('待办事项')
  expect(page.text()).toContain('溯源批次')
  await click('查看全部')
  expect(page.get('h1').text()).toBe('批次追溯')
  expect(writes).toEqual([])
})
test('统计分析跨日用最近业务日的分时数据，今天首笔业务到达后恢复实时采样',async()=>{
  const payload={...overview,metrics:{...overview.metrics,business_day:'2026-12-15',is_historical:true,
    hourly:Array(24).fill(0),hourly_first_scans:Array(24).fill(0)}}
  const {page,click}=await openOps(payload)
  await click('统计分析')
  expect(page.get('.metrics').text()).toContain('36')
  expect(page.text()).toContain('最近业务日 2026-12-15')
  expect(page.text()).toContain('当日净销量')
  expect(page.text()).toContain('按小时统计')
  expect(page.text()).not.toContain('近 20 次')
  Object.assign(payload.metrics,{business_day:'2026-12-16',is_historical:false,seq:16,scans:1})
  await page.get('button[title="立即刷新"]').trigger('click')
  await flushPromises()
  expect(page.text()).toContain('统计日 2026-12-16')
  expect(page.text()).toContain('今日扫码量')
  expect(page.text()).toContain('近 20 次')
  expect(page.text()).not.toContain('最近业务日')
})
test('交接凭证可审阅，工厂生成的内部单件可查且不显示公开链接',async()=>{
  const {page,click}=await openOps()
  await click('收绒管理')
  expect(page.text()).toContain('交接员甲')
  expect(page.text()).toContain('RC-123')
  await click('批次追溯')
  await page.get('input[type=search]').setValue('XY-C-16-001')
  await click('查看详情')
  expect(page.get('[role=dialog]').text()).toContain('XY-C-16-001')
  expect(page.find('a[href="/preview/XY-C-16-001"]').exists()).toBe(false)
})
test('仅报工明确提示不扣料并支持带原因退回',async()=>{
  const {page,click,writes}=await openOps()
  vi.stubGlobal('prompt',vi.fn(()=>'核对工位'))
  await click('分梳')
  expect(page.text()).toContain('仅登记，不扣料')
  await click('退回')
  expect(writes).toEqual([['/api/v1/records/J-01/reject','reviewer',{round:4,reason:'核对工位'}]])
})
test('柜台确认销售只提交市区编码，拒绝仅省级的输入',async()=>{
  const {page,click,writes}=await openOps()
  await click('溯源码管理')
  const input=page.get('[aria-label="销售市区"]')
  await input.setValue('150000')
  await click('确认销售')
  expect(writes).toEqual([])
  await input.setValue('150624')
  await click('确认销售')
  expect(writes).toEqual([['/api/v1/sales/G-0321/confirm','admin',{round:4,region:'150624'}]])
})
test('输入单件码回查同批、上游和客户反馈',async()=>{
  const {page,click}=await openOps()
  expect(page.get('h1').text()).toBe('工作台')
  await page.get('input[type=search]').setValue('g-0286')
  await click('查看详情')
  for(const value of ['T-18','SG-01','SG-02','G-0287','袖口起球']) expect(page.text()).toContain(value)
})
test.each([
 ['审批中心','审核通过','/receipts/SG-04/approve','reviewer'],
 ['分梳','审核通过','/records/J-01/approve','reviewer'],
 ['溯源码管理','暂停发布','/publications/G-0286/suspend','quality'],
 ['溯源码管理','确认销售','/sales/G-0321/confirm','admin'],
 ['系统设置','重置演示','/demo/reset','admin']
])('%s 到 %s 的写入按演示角色传递轮次',async(menu,action,path,role)=>{
  const {click,writes}=await openOps()
  await click(menu)
  await click(action)
  expect(writes).toEqual([['/api/v1'+path,role,{round:4}]])
})
test('冻结批次须选择处置结果才能关闭',async()=>{
  const {page,click,writes}=await openOps()
  await click('质量检验')
  expect(page.text()).toContain('超限')
  await page.get('select').setValue('退货')
  await click('确认处置')
  expect(writes).toEqual([['/api/v1/ncr/NC1/close','quality',{round:4,result:'退货'}]])
})
test('暂停前声明影响同批的所有已发布单件',async()=>{
  const {click,page}=await openOps()
  await click('溯源码管理')
  expect(page.find('a[href="/preview/G-0286"]').exists()).toBe(true)
  await click('暂停发布')
  expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/C-09.*G-0286.*G-0287/))
})

test('收绒处置后仍保留退货、报废与限制使用状态',async()=>{
  const {status}=await import('../src/ops')
  expect(['returned','scrapped','restricted'].map(status)).toEqual(['已退货','已报废','限制使用'])
})

test.each(['','0','10','11','8.25'])('按质量负责人录入演示实测值「%s」并保留数值文本',async value=>{
  const {click,page,writes}=await openOps()
  await click('质量检验')
  expect(page.text()).toContain('DEMO-01')
  await page.get('input[aria-label="SG-05 实测值"]').setValue(value)
  await click('提交检验')
  expect(writes).toEqual([['/api/v1/inspections/SG-05/results','quality',{round:4,value}]])
})

test('质检结果和处置状态同时显示文字和对应样式',async()=>{
  const {click,page}=await openOps()
  await click('质量检验')
  expect(page.get('td em.pass').text()).toBe('合格')
  expect(page.get('td em.fail').text()).toBe('不合格')
  expect(page.get('td em.review').text()).toBe('待复核')
  expect(page.get('td em.open').text()).toBe('待处置')
})

test('待补可以补录，已检验行只在待复核状态开放复核操作',async()=>{
  const {click,page,writes}=await openOps()
  await click('质量检验')
  expect(page.findAll('input[aria-label$="实测值"]')).toHaveLength(2)
  expect(page.text()).toContain('待补')
  expect(page.text()).toContain('DEMO-R08')
  expect(page.findAll('button').filter(b=>b.text()==='复核通过')).toHaveLength(1)
  await click('复核通过')
  expect(writes).toEqual([['/api/v1/inspections/SG-07/approve','reviewer',{round:4}]])
})

test('阻止非法数字被当成空值提交',async()=>{
  const {click,page,writes}=await openOps()
  await click('质量检验')
  await page.get('input[aria-label="SG-05 实测值"]').setValue('abc')
  await click('提交检验')
  expect(writes).toHaveLength(0)
  expect(page.text()).toContain('请输入数字')
})

test('同一衣物回访按阶段展示，回查明细保留各次内容',async()=>{
  const {click,page}=await openOps()
  await click('客户反馈')
  expect(page.text()).toContain('首穿')
  expect(page.text()).toContain('一年')
  expect(page.text()).toContain('长期')
  await click('批次回查')
  const detail=page.get('[role=dialog]').text()
  for(const value of ['首穿','柔软','一年','袖口起球','长期','仍常穿'])expect(detail).toContain(value)
})

const production={
  ...overview,
  records:[
    {...overview.records[0],step:'分梳',kind:'process',operator:'李洁',site:'一厂'},
    {...overview.records[1],step:'成衣',kind:'finished'},
    {id:'J-03',lot:'Y-88',order:'WO-033',role:'spinner',kind:'process',step:'纺纱',operator:'王江',site:'二厂',description:'两股',status:'pending',date:'2026-12-15'},
    {id:'J-04',lot:'Y-90',role:'factory',kind:'process',step:'纺纱',operator:'王文',site:'三厂',description:'单股',status:'approved',date:'2026-12-14'},
    {id:'J-05',lot:'C-20',role:'garment',kind:'finished',step:'成衣',operator:'张英',site:'一厂',description:'开衫 5 件',status:'pending',date:'2026-12-15'}
  ],
  staff:[{name:'王江',role:'spinner',site:'二厂',enabled:true},{name:'李辰',role:'retail',site:'东店',enabled:false}],
  inspections:[
    {...overview.inspections[3],kind:'purchase',published:false},
    {...overview.inspections[3],lot:'C-16',kind:'finished',published:false},
    {...overview.inspections[3],lot:'C-17',kind:'finished',published:true},
    {...overview.inspections[4],lot:'C-18',kind:'finished',published:false},
  ]
}
test('生产菜单按实际工序保留历史工单，审核只提交本页待审记录',async()=>{
  const {page,click,writes}=await openOps(production)
  await click('分梳')
  expect(page.get('tbody').text()).toContain('李洁')
  expect(page.findAll('tbody tr')).toHaveLength(1)
  await click('纺纱')
  for(const value of ['王江','二厂','两股','Y-90']) expect(page.get('tbody').text()).toContain(value)
  expect(page.findAll('tbody tr')).toHaveLength(2)
  await click('审核通过')
  await click('成衣制造')
  expect(page.get('tbody').text()).toContain('C-16')
  expect(page.get('tbody').text()).toContain('开衫 5 件')
  await click('审核通过')
  expect(writes).toEqual([['/api/v1/records/J-03/approve','reviewer',{round:4}],['/api/v1/records/J-05/approve','reviewer',{round:4}]])
})
test('按批号、日期、经办人和状态筛选，切换岗位清空条件',async()=>{
  const {page,click}=await openOps(production)
  await click('纺纱')
  for(const [label,value] of [['批号或单号','y-88'],['经办人','江'],['业务日期','2026-12-15'],['单据状态','pending']]){
    const input=page.get('[aria-label="'+label+'"]')
    await input.setValue(value)
    expect(page.get('tbody').text()).toContain('Y-88')
    expect(page.get('tbody').text()).not.toContain('Y-90')
    await input.setValue('')
  }
  await page.get('[aria-label="经办人"]').setValue('王')
  await click('收绒管理')
  expect(page.get('tbody').text()).toContain('SG-04')
  await page.get('[aria-label="经办人"]').setValue('李')
  expect(page.get('tbody').text()).not.toContain('SG-04')
})
test('生产记录按工单号检索并区分工单与批号',async()=>{
  const {page,click}=await openOps(production)
  await click('纺纱')
  await page.get('[aria-label="批号或单号"]').setValue('wo-033')
  expect(page.get('tbody').text()).toMatch(/工单.*WO-033/)
  expect(page.get('tbody').text()).toContain('Y-88')
  expect(page.get('tbody').text()).not.toContain('Y-90')
})
test('系统设置列出岗位、授权站点和启用状态',async()=>{
  const {page,click}=await openOps(production)
  await click('系统设置')
  for(const value of ['王江','纺纱','二厂','李辰','零售','东店','停用']) expect(page.get('main').text()).toContain(value)
})
test('收绒经办员工与交接人分别展示，均可检索',async()=>{
  const {page,click}=await openOps({...overview,receipts:[{...overview.receipts[0],handler:'张浩'}]})
  await click('收绒管理')
  const field=page.get('[aria-label="经办人"]')
  await field.setValue('张浩')
  expect(page.get('tbody').text()).toContain('交接员甲')
  await field.setValue('交接员甲')
  expect(page.get('tbody').text()).toContain('张浩')
})
test('仅允许质量负责人显式发布复核合格且未公开的成衣批',async()=>{
  const {page,click,writes}=await openOps(production)
  await click('质量检验')
  expect(page.findAll('button').filter(b=>b.text()==='批准发布')).toHaveLength(1)
  await click('批准发布')
  expect(writes).toEqual([['/api/v1/publications/C-16/publish','quality',{round:4}]])
})
test('已发布的单件在批次回查中只显示一次',async()=>{
  const {page,click}=await openOps({...production,publications:[{token:'XY-C-16-001',lot:'C-16',style:'开衫',status:'published',version:1,sold:false}]})
  await page.get('input[type=search]').setValue('XY-C-16-001')
  expect(page.get('tbody').text().match(/XY-C-16-001/g)).toHaveLength(1)
  await click('查看详情')
  expect(page.get('[role=dialog]').text()).not.toContain('未公开')
})

const retailOps={
  ...production,
  publications:['A1','A2','A3','A4','A5','A6'].map((token,i)=>({
    token,lot:'C-'+i,style:'开衫',status:i===1?'suspended':'published',sold:i===3,version:1
  })),
  retail:{
    stores:[{id:8,name:'东店',region:'150602'},{id:9,name:'西店',region:'150624'}],
    orders:[
      {code:'H-77',store_id:8,store:'东店',status:'sent',items:['A6']},
      {code:'H-78',store_id:9,store:'西店',status:'received',items:['A4','A5']}
    ],
    items:['warehouse','warehouse','warehouse','sold','returned','transit','warehouse'].map((state,i)=>({
      token:'A'+(i+1),lot:'C-'+i,style:'开衫',state,store_id:i===5?8:i===3||i===4?9:null,
      store:i===5?'东店':i===3||i===4?'西店':'',order:i===3?'S-56':i===4?'S-57':null
    })),
    history:[
      {token:'A4',store:'西店',operator:'刘琳',action:'sell',at:'2026-12-14T07:03:00Z',reason:''},
      {token:'A5',store:'西店',operator:'赵明',action:'return',at:'2026-12-15T07:05:00Z',reason:'尺码不合'}
    ]
  }
}
const mutation={round:4,request_id:expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/)}
test('暂停销售的门店在库单件不标可售、不进入筛选和可售库存',async()=>{
  const items=retailOps.retail.items.slice(0,2).map(i=>({...i,store_id:8,store:'东店',state:'available',sellable:i.token==='A1'}))
  const {page,click}=await openOps({...retailOps,retail:{...retailOps.retail,items}})
  await click('零售管理')
  const paused=page.findAll('tbody tr')[1]
  expect(paused.text()).toContain('暂停')
  expect(paused.text()).not.toContain('可售')
  await page.get('[aria-label="状态或操作"]').setValue('available')
  expect(page.get('tbody').text()).toContain('A1')
  expect(page.get('tbody').text()).not.toContain('A2')
  await click('门店管理')
  expect(page.get('tbody tr td:nth-child(4)').text()).toBe('1')
})
test('重新入库后仍可按原单号搜索并查看退货流水',async()=>{
  const history=retailOps.retail.history.map(h=>({...h,order:h.action==='return'?'S-19':'S-11'}))
  const {page,click}=await openOps({...retailOps,retail:{...retailOps.retail,history}})
  await click('零售管理')
  await click('单件流水')
  await page.get('[aria-label="零售查询"]').setValue('s-19')
  expect(page.get('tbody').text()).toContain('S-19')
  expect(page.get('tbody').text()).toContain('尺码不合')
  expect(page.get('tbody').text()).not.toContain('S-11')
})
test('仅在仓且已公开的单件可发货，丢失响应后重试沿用请求号',async()=>{
  const {page,click,writes}=await openOps(retailOps,true)
  await click('零售管理')
  expect(page.findAll('tbody input[type=checkbox]:enabled')).toHaveLength(2)
  await page.get('[aria-label="选择 A3"]').setValue(true)
  await page.get('[aria-label="选择 A1"]').setValue(true)
  await click('确认发货')
  expect(writes).toHaveLength(0)
  await page.get('[aria-label="收货门店"]').setValue('8')
  await click('确认发货')
  expect(writes).toEqual([['/api/v1/retail/ship','admin',{...mutation,store_id:8,items:['A1','A3']}]])
  expect(page.text()).toContain('请求未确认')
  await click('确认发货')
  expect(writes[1]).toEqual(writes[0])
  expect(page.findAll('tbody input:checked')).toHaveLength(0)
})
test('只能撤销在途交接单且原因必填',async()=>{
  const {page,click,writes}=await openOps(retailOps)
  await click('零售管理')
  await click('交接单')
  expect(page.get('tbody').text()).toContain('A6')
  expect(page.findAll('button').filter(b=>b.text()==='撤销发货')).toHaveLength(1)
  vi.stubGlobal('prompt',vi.fn().mockReturnValueOnce('  ').mockReturnValue('件数不符'))
  await click('撤销发货')
  expect(writes).toEqual([])
  await click('撤销发货')
  expect(writes).toEqual([['/api/v1/retail/cancel','admin',{...mutation,order:'H-77',reason:'件数不符'}]])
})
test.each([['重新入库','restock'],['隔离单件','isolate']])('查询销售原单，退货待验可%s',async(label,path)=>{
  const {page,click,writes}=await openOps(retailOps)
  await click('零售管理')
  await click('销售与退货')
  for(const s of ['S-56','S-57','退货待验'])expect(page.get('tbody').text()).toContain(s)
  expect(page.findAll('tbody tr')).toHaveLength(2)
  vi.stubGlobal('prompt',vi.fn(()=>'已复查'))
  await click(label)
  expect(writes).toEqual([['/api/v1/retail/'+path,'admin',{...mutation,token:'A5',reason:'已复查'}]])
})
test('单件流水按经办人和日期检索并保留退货原因',async()=>{
  const {page,click}=await openOps(retailOps)
  await click('零售管理')
  await click('单件流水')
  expect(page.get('tbody').text()).toContain('刘琳')
  await page.get('[aria-label="经办人"]').setValue('赵明')
  expect(page.get('tbody').text()).not.toContain('刘琳')
  expect(page.get('tbody').text()).toContain('尺码不合')
  await page.get('[aria-label="业务日期"]').setValue('2026-12-14')
  expect(page.findAll('tbody tr')).toHaveLength(0)
})
test('门店只提交市区级编码并展示所在地区和库存',async()=>{
  const {page,click,writes}=await openOps(retailOps)
  await click('零售管理')
  await click('门店管理')
  expect(page.get('tbody').text()).toContain('东胜区')
  await page.get('[aria-label="门店名称"]').setValue('中心店')
  const input=page.get('[aria-label="门店市区"]')
  await input.setValue('150000')
  await click('新增门店')
  expect(writes).toEqual([])
  await input.setValue('150624')
  await click('新增门店')
  expect(writes).toEqual([['/api/v1/retail/store','admin',{...mutation,name:'中心店',region:'150624'}]])
})

test('只有已发布单件能生成可下载的吊牌二维码，不提交销售或扫码',async()=>{
  const {page,click,writes}=await openOps({...overview,publications:[
    {...overview.publications[0],token:'XY-Ca9-001'},
    {...overview.publications[1],status:'suspended'}
  ]})
  await click('溯源码管理')
  expect(page.findAll('button').filter(b=>b.text()==='吊牌码')).toHaveLength(1)
  await click('吊牌码')
  const download=page.get('[download="XY-Ca9-001.svg"]')
  expect(download.attributes('href')).toMatch(/^data:image\/svg\+xml/)
  expect(page.get('img[alt="XY-Ca9-001 吊牌二维码"]').attributes('src')).toBe(download.attributes('href'))
  expect(writes).toHaveLength(0)
})
