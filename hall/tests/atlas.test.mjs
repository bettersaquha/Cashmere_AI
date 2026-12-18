import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {spreadPins,mapRows,children,home,leaf,level,move,names,overlaps,parent,scanText,target,trail} from '../src/components/map/atlas.ts'
import {isSnapshot} from '../src/dashboard.ts'
const rows=obj=>Object.entries(obj).map(([code,count])=>({code,count,name:names[code]}))
const tier=(scans,sales={})=>({rows:rows(scans).map(({code,name,count})=>({
  code,name,scans:count,sales:sales[code]??0,parent_code:parent(code)
}))})
const data={
  countries:tier({CN:25},{CN:3}), provinces:tier({150000:23,110000:2},{150000:3}),
  cities:tier({150100:6,150600:17,110000:2},{150600:3}),districts:tier({150624:9,150602:3},{150624:1})
}
test('map reads one server tier per metric and never distributes a parent total',()=>{
  assert.deepEqual(mapRows('world',data,true),rows({CN:3}))
  assert.deepEqual(mapRows('CN',data,true),rows({150000:3}))
  assert.deepEqual(mapRows('150000',data,true),rows({150600:3}))
  assert.deepEqual(mapRows('150600',data,true),rows({150624:1}))
  assert.deepEqual(mapRows('CN',undefined,true),[])
  assert.deepEqual(mapRows('CN',{...data,cities:tier({})},false),[])
})
test('overseas city and province rows never leak into China views',()=>{
  const global={countries:tier({CN:25,FR:7}),provinces:tier({150000:23,'FR-IDF':7},{150000:3,'FR-IDF':4}),
    cities:tier({150600:17,'FR-PARIS':7})}
  assert.deepEqual(mapRows('CN',global,true),rows({150000:3}))
  assert.deepEqual(mapRows('CN',global,false),rows({150600:17}))
  assert.deepEqual(mapRows('world',global,false),rows({CN:25,FR:7}))
})
test('all six world pins fit at phone and desktop widths without hiding neighbours',()=>{
  for(const width of [320,360,520,728,1080]){
    const pins=[.49,.508,.69,.77,.79,.88].map((fraction,i)=>({
      x:width*fraction,y:140+i*3,left:0,top:0,width:i===3?55:42,height:34
    }))
    const result=spreadPins(pins,width)
    assert.equal(result.length,6)
    result.forEach((p,i)=>{
      assert.ok(p.left>=0 && p.left+p.width<=width && p.top>=0 && p.top+p.height<p.y)
      assert.ok(result.slice(i+1).every(q=>!overlaps(p,q)))
    })
  }
})
test('scan tiers stay separate from sales and district rows',()=>{
  const byScope=key=>Object.fromEntries(mapRows(key,data,false).map(r=>[r.code,r.count]))
  assert.deepEqual(byScope('world'),{CN:25})
  assert.deepEqual(byScope('CN'),{150100:6,150600:17,110000:2})
  assert.deepEqual(byScope('150000'),{150100:6,150600:17})
  assert.deepEqual(byScope('150600'),{150624:9,150602:3})
  assert.deepEqual(byScope('150624'),{150624:9})
  assert.equal(isSnapshot({divisions:[null]}),false)
})
test('only China can drill from world, city and province shapes lead to the right province',()=>{
  assert.equal(target('world','CN'),'CN')
  assert.equal(target('world','FR'),undefined)
  assert.equal(target('CN','150000'),'150000')
  assert.equal(target('CN','150600'),'150000')
  assert.equal(target('CN','110000'),'110000')
  assert.equal(target('110000','110101'),'110101')
  assert.equal(target('150000','150600'),'150600')
  assert.equal(target('150600','150624'),'150624')
  assert.equal(target('150624','150624'),undefined)
  assert.deepEqual(trail('150624'),['world','CN','150000','150600','150624'])
})
test('every registered level resolves from a local layer, no orphaned flags or counties',()=>{
  const read=code=>JSON.parse(readFileSync('public/atlas/'+code+'.json','utf8'))
  const china=read('CN')
  const codes=new Set(china.cities.map(s=>s.code))
  let districts=0
  for(const [code,list] of children){
    const features=code==='CN'?china.outlines.filter(s=>names[s.code]):read(code)
    assert.deepEqual(features.map(f=>f.code).sort(),[...list].sort())
    for(const f of features){
      assert.equal(parent(f.code),code)
      if(level(f.code)==='city')assert.ok(codes.has(f.code),f.code)
      if(level(f.code)==='district'){assert.ok(leaf(f.code));districts++}
      assert.ok(f.polygons.every(p=>p.length&&p[0].length>=4),f.code)
    }
  }
  assert.ok(districts>2800)
})
test('directly administered counties only appear below their grouping, supplementary codes resolve',()=>{
  const totals={cities:tier({'46-direct':8,63000:9}),districts:tier({469021:7,469022:1})}
  assert.deepEqual(mapRows('460000',totals,false),rows({'46-direct':8}))
  assert.deepEqual(mapRows('46-direct',totals,false),rows({469021:7,469022:1}))
  assert.deepEqual(mapRows('710000',totals,false),rows({63000:9}))
  assert.equal(mapRows('CN',totals,false).some(r=>r.code==='469021'),false)
})
test('zoom tracks the pointer, two-finger translation is independent, bounds are enforced',()=>{
  const zoomed=move(home(),2,[.2,.15])
  assert.deepEqual(zoomed,{zoom:2,x:-.2,y:-.15})
  assert.equal(move(zoomed,1,[0,0],[.1,0]).x,-.1)
  assert.equal(move(home(),100,[0,0]).zoom,12)
  assert.equal(move(home(),.01,[0,0]).zoom,.75)
  assert.deepEqual(move(zoomed,.5,[.2,.15]),home())
  const label={left:10,top:10,width:70,height:22}
  assert.ok(overlaps(label,{...label,left:82}))
  assert.ok(!overlaps(label,{...label,top:39}))
})
test('zero is a value, missing regions are empty, large totals use Chinese units',()=>{
  assert.deepEqual([null,undefined,0,1234,18500,250000000].map(scanText),['暂无数据','暂无数据','0','1,234','1.85万','2.5亿'])
  assert.deepEqual(mapRows('150624',{districts:tier({150624:0})},false),[])
})
