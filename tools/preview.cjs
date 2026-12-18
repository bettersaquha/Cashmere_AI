// Build a browser-only companion from this project's WXML, WXSS and Page definitions.
// Run with Node 22+ and xml-js available. Only compile trusted project templates.
const fs=require('node:fs'),xml=require('xml-js')
const read=path=>fs.readFileSync('miniprogram/'+path,'utf8')
const app=JSON.parse(read('app.json'))
const data={}
for(const file of fs.readdirSync('miniprogram/assets')){
 if(!/\.(png|jpg)$/.test(file))continue
 data['/assets/'+file]='data:image/'+(file.endsWith('jpg')?'jpeg':'png')+';base64,'+fs.readFileSync('miniprogram/assets/'+file).toString('base64')
}
const css=[read('app.wxss'),read('pages/brand/index.wxss'),read('pages/wallet/index.wxss'),read('pages/me/index.wxss'),read('custom-tab-bar/index.wxss')].join('\n').replace(/(?<![-\w])page\{/g,'body{').replace(/\bimage(?=\s*[,\{])/g,'img').replace(/\btext(?=[,{:])/g,'span').replace(/(?<![-\w])view(?=[,{:])/g,'div').replace(/([\d.]+)rpx/g,(_,n)=>n/7.5+'vw')
const defs={},pages={}
for(const path of [...app.pages,'custom-tab-bar/index']){
 const raw='<root>'+read(path+'.wxml')+'</root>'
 defs[path]=xml.xml2js(raw.replaceAll('&&','&amp;&amp;')).elements[0].elements
 pages[path]=JSON.parse(read(path+'.json')).navigationBarTitleText
}
const guides=require('../miniprogram/care')
const js=app.pages.map(path=>'factories['+JSON.stringify(path)+']=()=>{'+read(path+'.js').replace("const guides=require('../../care')","const guides="+JSON.stringify(guides)).replace("const db=require('../../store')",'').replace("const theme=require('../../theme')",'')+'\n}').join('\n')
let preview=fs.readFileSync('tools/shell.html','utf8').replace('/*THEME*/',()=>css).replace('/*DATA*/',()=> 'const defs='+JSON.stringify(defs)+',titles='+JSON.stringify(pages)+',assets='+JSON.stringify(data)+',tabs='+JSON.stringify(app.tabBar.list)+';').replace('/*STORE*/',()=>read('store.js')).replace('/*PAGES*/',()=>js)
preview=preview.replace('/*PALETTES*/',()=>read('theme.js'))
preview=preview.replace('/*TABBAR*/',()=>read('custom-tab-bar/index.js'))
if(process.argv.includes('--pages')){
 const out='deploy/pages/dist/'
 const records=JSON.parse(fs.readFileSync(out+'business.json','utf8'))
 delete records['/ops']
 // Round zero keeps feedback and coupons local to the browser.
 for(const entry of Object.values(records))entry.round=0
 preview=preview.replace("const wx={",()=>`const samples=${JSON.stringify(records).replaceAll('<','\\u003c')};
 const wx={
   request({url,success}){
     const path=url.split('/api/v1')[1]
     const data=path==='/demo'?{round:0}:path==='/public/visits'?{}:samples[path]
     success(data?{statusCode:200,data}:{statusCode:404,data:{detail:'未找到该演示编号'}})
   },`)
   .replace('http://127.0.0.1:8765/api/v1','/api/v1')
   .replace("'G-0321');result?", "'G-0286');result?")
   .replace('offline:!catalog.round,cloudTest','offline:false,cloudTest')
   .replace('xy-demo-1','pages-cashmere-demo-1')
 fs.writeFileSync(out+'consumer.html',preview)
 require('../deploy/pages/production.cjs')
 return
}
fs.writeFileSync('小程序预览.html',preview)
const {palettes}=require('../miniprogram/theme')
fs.writeFileSync('themes.html',fs.readFileSync('tools/compare.html','utf8')
 .replace('/*PALETTES*/',()=>JSON.stringify(palettes)))
