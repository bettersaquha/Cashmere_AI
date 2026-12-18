const test = require('node:test')
const assert = require('node:assert/strict')
const db = require('../../miniprogram/store')

test('微信云测试版只走指定服务，断线不回退本机，禁用演示身份写入', async () => {
  const cloud = {env:'wx-test', service:'cashmere-api'}
  const calls = []
  global.getApp = () => ({globalData:{cloud}})
  global.wx = {
    request(){assert.fail('unexpected loopback')},
    cloud:{callContainer(options){
      calls.push(options)
      if(calls.length === 1)options.success({statusCode:200, data:{round:1}})
      else if(calls.length === 2)options.success({statusCode:410, data:{detail:'已暂停'}})
      else options.fail()
    }}
  }
  try {
    assert.equal((await db.connect()).round, 1)
    assert.equal(calls[0].path, '/api/v1/demo')
    assert.equal(calls[0].config.env, cloud.env)
    assert.equal(calls[0].header['X-WX-SERVICE'], cloud.service)
    await assert.rejects(db.request('/public/items/G-0286'), {status:410})
    await assert.rejects(db.request('/public/items/G-0286'), {status:503, offline:false})
    await assert.rejects(db.request('/me/sale-items/G-0286/feedback/first','PUT',{}), /暂未开放/)
    await assert.rejects(db.visit(db.visitEvent('G-0286',1)), {status:503})
    assert.equal(calls.length,5)
    assert.equal(calls[3].data.event_id, calls[4].data.event_id)
    assert.equal(calls[3].method,'POST')
    assert.ok(calls.every(c => !('X-Demo-Role' in c.header)))
  } finally {
    delete global.getApp
    delete global.wx
  }
})
