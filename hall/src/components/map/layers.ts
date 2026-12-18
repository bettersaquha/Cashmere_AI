import worldUrl from '../../assets/maps/world-lite.json?url'
import {parent,leaf,names,type Layer,type Shape} from './atlas'

type Feature={properties:{name:string;'ISO3166-1-Alpha-2':string};geometry:{coordinates:Shape['polygons']}}
function world(features:Feature[]):Layer{
  const groups=new Map<string,Shape>()
  for(const {properties:p,geometry:g} of features){
    let code=p['ISO3166-1-Alpha-2']
    if(['HK','MO','CN-TW'].includes(code))code='CN'
    if(p.name==='Norway')code='NO'
    if(!names[code])code=''
    const shape=groups.get(code)??{code,polygons:[]}
    shape.polygons.push(...g.coordinates)
    groups.set(code,shape)
  }
  return {shapes:[...groups.values()]}
}
function national(data:Layer,sales:boolean):Layer{
  const outlines=data.outlines!
  const shapes=(sales?outlines:data.shapes).filter(s=>names[s.code]).map(s=>({
    ...s,polygons:s.polygons.filter(poly=>poly[0].some(p=>p[1]>=17.8))
  })).filter(s=>s.polygons.length)
  const inset=outlines.flatMap(s=>s.polygons).filter(poly=>poly[0].some(p=>p[1]<24.9))
    .map(poly=>'M'+poly[0].map(([lon,lat])=>((lon-105)*4).toFixed(1)+','+((25-lat)*4).toFixed(1)).join('L')+'Z').join('')
  return {shapes,inset,outlines:sales?undefined:outlines.filter(s=>names[s.code])}
}
const cache=new Map<string,Layer>()
export async function loadLayer(scope:string,signal:AbortSignal,sales=false):Promise<Layer>{
  const key=leaf(scope)?parent(scope):scope
  let data=cache.get(key)
  if(!data){
    const res=await fetch(key==='world'?worldUrl:'./atlas/'+key+'.json',{signal})
    if(!res.ok)throw Error('边界文件加载失败')
    const raw=await res.json()
    data=key==='world'?world(raw.features):key==='CN'?{shapes:raw.cities,outlines:raw.outlines}:{shapes:raw}
    if(!data.shapes?.length)throw Error('地图边界为空')
    if(cache.size>=12)cache.delete(cache.keys().next().value!)
    cache.set(key,data)
  }
  if(scope==='CN')return national(data,sales)
  if(key===scope)return data
  const item=data.shapes.find(s=>s.code===scope)
  if(!item)throw Error('缺少本区边界')
  return {shapes:[item]}
}
