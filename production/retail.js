const states={available:'可售',transit:'在途',sold:'已售',returned:'退回待验',isolated:'已隔离',warehouse:'企业仓库'}
const actions={ship:'企业发货',cancel:'撤销发货',receive:'签收',sell:'售出',return:'退货',restock:'重新入库',isolate:'隔离'}
function storeData(profile,data){
  const store=data&&data.stores.length===1&&data.stores[0]
  if(!store||store.name!==profile.site||!store.id)throw new Error('无法确认所属门店，请联系企业管理员')
  const own=row=>row.store_id===store.id
  const orders=data.orders.filter(own).filter(row=>row.status==='sent')
  const items=data.items.filter(own).map(row=>{
    const sellable=row.state==='available'&&row.sellable!==false
    const label=row.state==='available'&&!sellable?'暂停销售':states[row.state]
    return {...row,sellable,label}
  })
  const history=data.history.filter(row=>row.store===store.name).map(row=>({...row,label:actions[row.action]||row.action}))
  return {store,orders,items,history,availableCount:items.filter(x=>x.sellable).length}
}
function scanToken(raw){
  let value
  try{value=decodeURIComponent(raw).trim()}catch(e){return ''}
  const result=value.match(/^(?:scene=|https?:\/\/(?:127\.0\.0\.1|localhost):5173\/t\/)?([A-Z0-9_-]{1,80})$/i)
  return result?result[1]:''
}
function preview(shop,draft){
  const piece=draft&&shop.items.find(row=>row.token===draft.token.trim())
  const shipment=draft&&shop.orders.find(row=>row.code===draft.order.trim())
  return {piece:piece||null,shipment:shipment||null}
}
function retailBody(shop,draft){
  const {kind,round,request_id}=draft
  const body={round,request_id}
  const {piece,shipment}=preview(shop,draft)
  if(kind==='receive'){
    if(!shipment)throw new Error('请核对本店待签收的交接单号')
    return {...body,order:shipment.code}
  }
  if(!piece)throw new Error('本店查无该单件，请核对编号')
  body.token=piece.token
  if(kind==='sell'){
    if(!piece.sellable)throw new Error('此单件当前不能销售，请核对签收与发布状态')
    return body
  }
  if(kind!=='return'||piece.state!=='sold'||!piece.order||piece.order!==draft.order.trim())throw new Error('请核对已售单件和原销售单号')
  const reason=draft.reason.trim()
  if(!reason)throw new Error('请填写退货原因')
  return {...body,order:piece.order,reason}
}
module.exports={storeData,scanToken,preview,retailBody}
