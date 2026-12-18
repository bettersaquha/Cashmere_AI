// Browser-only preview of the trusted local WeChat work page.
const fs=require('node:fs'),xml=require('xml-js')
const read=p=>fs.readFileSync(p,'utf8')
const out='deploy/pages/dist/'
const source='production/pages/work/index'
const css=(read('production/app.wxss').replace('@import "art.wxss";',()=>read('production/art.wxss'))+read(source+'.wxss'))
 .replace(/^page\{/m,'body{').replace(/([\d.]+)rpx/g,(_,n)=>n/7.5+'vw')
const markup=read(source+'.wxml').replaceAll('&&','&amp;&amp;')
 .replace(/ (wx:else|scroll-y|password|selectable|disabled)(?=[\s/>])/g,' $1="true"')
 .replaceAll('退出登录','返回工作台').replace('提交企业审核','预览提交').replace('已同步','已载入')
const nodes=xml.xml2js('<root>'+markup+'</root>').elements[0].elements
const modules=['records','retail'].map(name=>"modules['../../"+name+"']=(()=>{const module={exports:{}}\n"+read('production/'+name+'.js')+'\nreturn module.exports})()').join('\n')
const js=modules+'\n'+read(source+'.js')
fs.writeFileSync(out+'production.html',read('deploy/pages/work.html')
 .replace('/*CSS*/',()=>css).replace('/*TEMPLATE*/',()=>JSON.stringify(nodes).replaceAll('<','\\u003c'))
 .replace('/*WORK*/',()=>js.replaceAll('http://127.0.0.1:8765/api/v1','/api/v1')))
fs.copyFileSync('deploy/pages/index.html',out+'index.html')
for(const f of ['LICENSE','NOTICE','THIRD_PARTY_NOTICES.md','LICENSES'])fs.cpSync('hall/'+f,out+'hall/'+f,{recursive:true})
for(const f of ['production','miniprogram/assets'])fs.copyFileSync(f+'/LUCIDE-LICENSE.txt',out+f.split('/')[0]+'-LUCIDE.txt')
fs.writeFileSync(out+'.nojekyll','')
