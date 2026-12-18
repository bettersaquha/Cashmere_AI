// Natural Earth 10m, WGS84. Reduce in geographic space for a wall display.
import {readFileSync,writeFileSync} from 'node:fs'
const source=JSON.parse(readFileSync('src/assets/maps/world.json','utf8'))

// Douglas-Peucker with a tolerance under half a pixel on a 1920px display.
function simplify(points,a,b,result) {
  const [x,y]=points[a], [x1,y1]=points[b]
  const dx=x1-x,dy=y1-y
  let max=.075**2, index
  for(let i=a+1;i<b;i++) {
    const px=points[i][0]-x,py=points[i][1]-y
    const t=Math.min(1,Math.max(0,(px*dx+py*dy)/(dx*dx+dy*dy||1)))
    const d=(px-t*dx)**2+(py-t*dy)**2
    if(d>max) {max=d;index=i}
  }
  if(index) {
    simplify(points,a,index,result)
    simplify(points,index,b,result)
  } else result.push(points[b].map(n=>+n.toFixed(3)))
}

function reduceRing(points) {
  const result=[points[0].map(n=>+n.toFixed(3))]
  simplify(points,0,points.length-1,result)
  return result
}
const features=[]
for(const f of source.features) {
  if(f.properties.name==='Antarctica') continue
  if(f.properties.name==='France') {
    f.properties['ISO3166-1-Alpha-2']='FR'
    f.properties['ISO3166-1-Alpha-3']='FRA'
  }
  const polygons=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates
  const coordinates=[]
  for(const polygon of polygons) {
    const [outer,...inner]=polygon.map(reduceRing)
    if(outer.length>=4) coordinates.push([outer,...inner.filter(r=>r.length>=4)])
  }
  if(!coordinates.length) continue
  features.push({...f,geometry:{type:'MultiPolygon',coordinates}})
}
writeFileSync('src/assets/maps/world-lite.json',JSON.stringify({...source,features}))
