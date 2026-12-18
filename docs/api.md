# 本地契约
http://127.0.0.1:8765/api/v1 前缀，下文均省略。无尾斜杠，JSON 无外层，失败 {detail}。业务写操作带 round 数字，取 GET /demo 返回 {round,dataset:"demo"} 或各详情，重置后返回409要重新获取。日期 YYYY-MM-DD。

- POST /staff/login 传 {code}，返回 {token,profile:{id,name,role,site}}。GET /records、POST /records、POST /receipts 和 POST /staff/logout 使用 Authorization: Bearer <token>，不接受 X-Demo-Role。登录和退出不需要轮次。退出后令牌失效。
- GET /records 返回当前有效 profile、本人的 records 和岗位可用的 materials。岗位分为牧民 herder、收绒 collector、分梳 factory、纺纱 spinner、成衣制造 garment、零售 retail。授权失效须清空工作台并重新登录。
- 管理端本机 5173 代理提供本机控制台凭据，企业审核、质量和管理演示仍由 X-Demo-Role 区分，消费者回访沿用 customer 测试身份。生产端令牌无权执行管理操作。
- GET /public/items/G-0286 无需角色，返回 {display_code:"G-0286",style:"圆领羊绒衫",finished_lot:"C-09",dataset:"demo",origin:{declared:["鄂托克旗"],input_lots:2,unknown_lots:1},steps:[{stage,lot,date,source,place,description}],reports:[{id:"DEMO-QC-01-R1",scope,type}],version:1,status:"published",round:1}。G-0287 同批，G-0321 未售。暂停返回410。
- GET /public/items/G-0286/reports/DEMO-QC-01-R1 无需角色，{id,scope,type,date,conclusion,items:[{name,standard,value,unit,passed:true}],round,dataset}。
- POST /public/visits 无需角色，{event_id,token:"G-0286",session,round,region?}，event_id 和 session 传随机字符串，重试不换 event_id，返回 {counted,first}。默认地区未知，可显式选择模拟地区 CN JP US FR GB DE AU，禁止采集定位。打开扫码页时调用一次。
- PUT /me/sale-items/G-0286/feedback/long 角色 customer，{round,answers:["柔软","偏松"]} 1-10个短字符串，返回 {saved:true}。仅 G-0286 属于此顾客。
- POST /receipts 角色 collector，{round,request_id,site,source,gross,tare} 正数千克最多3位小数，皮重可0，site 和 source 自由短文字。 POST /records 的结构化报工见下文，仅分梳岗位支持沿用 {round,request_id,lot,description} 的简易报工。GET /records 各采集角色返回 {round,records:[{id,lot,role,description,status,date}]} 自己的记录，收购也按此格式。写入返回 {id,status:"pending"}。
- GET /ops 角色 admin/reviewer/quality，返回 {round,dataset,metrics:下方快照,receipts:[{id,source,site,gross,tare,net,status,date}],records:同上,publications:[{token,style,lot,status,version}],feedback:[{token,lot,answers,date}],ncr:[{id,lot,reason,status,result}],lots:[{lot,stage,parents:["..."],feedback_count}]}。status 英文 pending/approved/frozen，发布 published/suspended，NCR open/closed。
- POST /receipts/{id}/approve 或 /records/{id}/approve 角色 reviewer。POST /publications/G-0286/suspend 或 /restore 角色 quality。POST /ncr/{id}/close 角色 quality 加 {result:"降级"|"退货"|"让步"|"报废"}。POST /demo/reset 角色 admin。均需 {round}，成功后刷新 /ops。
- GET /dashboard/snapshot 获取当前绝对快照，GET /dashboard/stream 通过 SSE 默认 message 推送同一结构。本地无需角色。每 2 秒汇总一次，按 (round, seq) 去重，跨轮或缺号时重取快照。时间为 ISO 8601，metrics_at 与 heat_at 同步。统计日以北京时间 00:00 为界。
- business_day 为本轮最近业务日（YYYY-MM-DD），is_historical 表示正在回看。今天有销售、退货、有效扫码、确认收绒或回访时统一使用今天。全轮无指标时显示今天的零值。所有日指标及地图层级共用同一统计日，metrics_at、heat_at、updated_at 仍为实际汇总时间。hourly 和 hourly_first_scans 分别为该日按北京时间 0 至 23 时排列的有效扫码和售后首扫次数。
- sales 为统计日售出、仍为 sold 且具有有效市区编码的件数。unlocated_sales 为同时间窗口内未能归属市区的在售记录数。net_sales 为企业统计日确认减退货，包含未归属销售及统计日发生的跨日退货。scans 为全部有效扫码，first_scans 为已售首扫，kg 为确认收绒公斤数，feedback 为回访数。coarse_scans 仅有国家或省级信息，unknown 为地区未知。
- hierarchy.districts、cities、provinces、countries 各层包含 updated_at、business_day、basis、sales、scans、rows。行字段为 code、name、parent_code、sales、scans。metric_basis 说明指标口径。区旗县先并入市本级，市级合计再逐层汇到省级、国家。直辖市与港澳在市、省两层使用相同编码，各层不得相加。国内市区取 shared/geography.json。海外演示仅含法国、英国、日本、蒙古国和巴基斯坦的部分城市，使用 trace/rollup.py 中的内部标识，按城市、省级地区、国家逐层合计。海外城市不进入中国地图。层级缺失时记录告警，保留可识别下级合计，无法定位的分组不落点。
- regions 为市区有效扫码逐层汇总的国家列表，divisions 为市级、区旗县级原始扫码桶，均使用 {code,name,count}。核对时 hierarchy.countries.scans + coarse_scans + unknown = scans。

## 联调增补

- 商品 G-0286 历史已购，G-0287 同批未售。/ops 的 publications 含 sold。仅 G-0321 可 POST /sales/G-0321/confirm、/sales/G-0321/return，admin 确认时传 {round, region:"150624"}，region 可省略，指定时仅接受已登记的国内市、区旗县数字编码字符串或海外演示城市标识。退货传 {round}，按原销售记录归属。柜台交易不绑定顾客 A。
- /public/visits 可加 entry 为 wx 或 h5。同一会话同码 30 秒去重。页面刷新应当复用原 event_id。匿名会话只在服务端存摘要。
- /ops 的 feedback 另有 id 和 stage（first、year1、long_term），PUT 的路径尾段分别为 first、year1、long。一个销售明细每阶段一条反馈，调整答案留新修订，一个销售明细仅生成一张演示券。
- /ops 的 receipts 处置状态包括 returned、scrapped、restricted。收购 source 为说明文字，系统单独生成内部批号。结构化生产记录经审批后入账，简易报工仅留痕。
- /ops 增加 inspections 数组。每项含 lot、status（pending、missing、review、pass、fail）、value、report、can_test。POST /inspections/{lot}/results 由 quality 提交 {round,value}，空值待补。POST /inspections/{lot}/approve 由 reviewer 提交 {round}。仅生成内部模拟自检报告，不自动发布到样衣。
- 本机接口仍使用状态查询和事务写入。大厅快照与 SSE 默认 message 发送整份绝对值，以 round 和 seq 判新旧。

## 生产采集与放行

- GET /records 的 materials 含 lot、stage、remaining、unit、status。收绒看已审核抓绒批，分梳看收购批，纺纱看分梳批，成衣制造看纺纱批。仅 available 可投料，审核时再次校验授权、工序、库存、业务日期与放行状态。
- POST /records 传 round、request_id、lot 和 details。牧民传 kind=shear、site、date、herd、weight、proof、可选 remark。分梳与纺纱传 kind=process、site、date、step、team、order、inputs（每行 lot 和 amount）、qty、loss。分梳 step 为分梳或并批，后者至少两批。纺纱 step 为纺纱，另传 yarn_count、plies、color 三个字符串。重量按 kg 保留最多三位小数。
- 成衣制造使用 kind=finished、step=成衣，沿用工单和投料字段。qty 是 1 至 200 的整数件数，另传 style、color、size，可选 weaving，无需 loss。
- POST /receipts 另传 date、operator、proof，关联已审核抓绒批时 source_lot 和 source 均为该批号。日期 YYYY-MM-DD。外部收购不传 source_lot。
- 审批成功后库存变更。POST /records/{id}/reject 或 /receipts/{id}/reject 由 reviewer 提交 round、reason。退回记录 status=rejected，可查 reason。GET /ops 返回 records 的 step、operator、site、order 和 date，以及 staff 授权列表。
- 成衣批审核只生成内部单件号。在 /inspections/{lot}/results 和 /approve 完成检验、独立复核后，质量岗另行 POST /publications/{lot}/publish，传 {round}。批准后公开本批签发的模拟自检报告并启用 XY-批号-三位序号。企业可在溯源码管理下载只含单件号的 SVG 二维码。两端小程序内扫码识别，普通相机不会自动跳到公网。未发布时查询返回 404，暂停时返回 410。

## 门店交接和零售

GET /ops 含企业 retail，零售岗 GET /records 返回本店 retail。stores 为门店，orders 为交接单，items 为单件，history 为单件流水。交易单号和交接单号都可在流水中回查。sellable 还会核验批次放行与发布状态。历史柜台样衣与看板模拟导入不进入新交接库存。

下列 POST 均携带 round、request_id，同一操作重试沿用原请求号，换操作或修改内容应生成新请求号。

| 入口 | 身份 | 业务字段及效果 |
| --- | --- | --- |
| /retail/store | admin | name、region，按市区编码建店。零售账号开通时使用相同门店名 |
| /retail/ship | admin | store_id、items，勾选 1 至 200 个已发布在仓单件，生成交接单 order |
| /retail/cancel | admin | order、reason，撤销未签收单，整单回仓 |
| /retail/receive | retail | order，整单签收，仅限本店 |
| /retail/sell | retail | token，售出可售单件，返回销售单号 order，按门店市区记销量 |
| /retail/return | retail | token、order、reason，原单退货后待验，按原销售扣回 |
| /retail/restock 或 /retail/isolate | admin | token、reason，对退货待验单件重新入库或隔离 |

企业重置演示时沿用门店基础资料与员工授权，库存和订单按轮次隔离。脚本开通、重发和停用账号的方法见 [生产小程序说明](../production/README.md)。
