// Read-only competition demo. Only the synthetic publication export is in this image.
const http = require('node:http')
const {appId, routes} = require('./public.json')
const server = http.createServer((req,res) => {
  const path = req.url.split('?')[0]
  function send(status,data) {
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
    res.end(JSON.stringify(data))
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405,{detail:'演示版仅支持查询'})
  if (path === '/healthz' || path === '/readyz' || path === '/') return send(200,{ok:true,read_only:true})
  if (req.headers['x-wx-appid'] !== appId || !req.headers['x-wx-openid']) {
    return send(403,{detail:'请在关联的微信小程序内查询'})
  }
  if (!Object.hasOwn(routes,path)) return send(404,{detail:'未找到已发布的样衣或报告'})
  send(200,routes[path])
})
server.listen(Number(process.env.PORT || 8080),'0.0.0.0',()=>{
  console.log('Cashmere demo ready. Read-only endpoints:',Object.keys(routes).length)
})
