import geography from '../../../../shared/geography.json' with {type:'json'}
import type {Region,Snapshot} from '../../dashboard'

export type Position=[number,number]
export interface Shape {code:string;anchor?:Position;polygons:Position[][][]}
export type Layer={shapes:Shape[];outlines?:Shape[];inset?:string}
export type Camera={zoom:number;x:number;y:number}
export const home=():Camera=>({zoom:1,x:0,y:0})
export const clamp=(n:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,n))
const areas:Record<string,string[]>=geography.areas
const countries:Record<string,string>=geography.countries
export const names:Record<string,string>={world:'世界',...countries}
export const children=new Map<string,string[]>()
export const level=(code:string)=>areas[code]?.[2]??(code==='world'?'world':'country')
export const parent=(code:string)=>areas[code]?.[1]??'world'
export const title:Record<string,string>={world:'世界',country:'国家',province:'省级',city:'市级',district:'区 / 旗 / 县'}
for(const [code,[name,p]] of Object.entries(areas)){
  names[code]=name
  if(!children.has(p))children.set(p,[])
  children.get(p)!.push(code)
}
export function trail(code:string){
  const path=[code]
  while(code!=='world'){code=parent(code);path.unshift(code)}
  return path
}
export function target(scope:string,code:string){
  if(scope==='world')return code==='CN'?'CN':undefined
  if(scope===code)return
  if(scope==='CN' && level(code)==='city' && parent(code)!=='CN')return parent(code)
  return parent(code)===scope?code:undefined
}
export const leaf=(code:string)=>code!=='world'&&!children.has(code)
export function description(scope:string){
  if(scope==='world')return '国家汇总'
  if(leaf(scope))return '本区域扫码量'
  return level(scope)==='city'?'按区、旗、县汇总':'按市级行政区汇总'
}
export function explain(scope:string,code:string){
  if(scope==='world')return '按国家汇总，含已归属的下级地区'
  if(leaf(scope))return '仅统计本区域的扫码记录'
  if(code.endsWith('-direct'))return '仅合计该省区直辖的县级区域'
  if(level(code)==='city')return '本市及所属区、旗、县合计'
  return '仅统计该区、旗、县的扫码记录'
}
export function scanText(value?:number|null){
  if(value==null||!Number.isFinite(value))return '暂无数据'
  const [scale,suffix]=value>=1e8?[1e8,'亿'] as const:value>=1e4?[1e4,'万'] as const:[1,''] as const
  return (value/scale).toLocaleString('zh-CN',{maximumFractionDigits:2})+suffix
}
// A map reads exactly one published tier. Parent totals are never input to a child.
export function mapRows(scope:string, hierarchy:Snapshot['hierarchy'], sales:boolean):Region[]{
  if(!hierarchy)return []
  const tier=scope==='world'?'countries':scope==='CN'?(sales?'provinces':'cities'):
    leaf(scope)?(level(scope)==='city'?'cities':'districts'):level(scope)==='city'?'districts':'cities'
  const key=sales?'sales':'scans'
  return hierarchy[tier].rows.filter(r=>r[key]>0 && Object.hasOwn(names,r.code) &&
    (scope==='world'||scope==='CN'||(leaf(scope)?scope===r.code:r.parent_code===scope)))
    .map(r=>({code:r.code,name:r.name,count:r[key]}))
    .sort((a,b)=>b.count-a.count||a.code.localeCompare(b.code))
}

// Pan in fractions of the viewport so returning after a resize keeps the view.
export function move(view:Camera,ratio:number,at:Position,delta:Position=[0,0]):Camera{
  const zoom=clamp(view.zoom*ratio,.75,12)
  const k=zoom/view.zoom
  const bound=zoom*.5-.12
  const axis=(v:number,i:number)=>clamp(at[i]+(v-at[i])*k+delta[i],-bound,bound)
  return {zoom,x:axis(view.x,0),y:axis(view.y,1)}
}
export type Box={left:number;top:number;width:number;height:number}
// Keep close pins in west-to-east order, with their stems on the actual countries.
export function spreadPins<T extends Box & {x:number;y:number}>(pins:T[], width:number){
  const gap=6
  const groups:{items:T[];left:number;span:number}[]=[]
  for(const pin of [...pins].sort((a,b)=>a.x-b.x)){
    let items=[pin],span=pin.width,center=pin.x
    let left=clamp(center-span/2,2,width-2-span)
    while(groups.length){
      const prev=groups.at(-1)!
      if(prev.left+prev.span+gap<=left)break
      groups.pop()
      items=prev.items.concat(items)
      span+=prev.span+gap
      center=items.reduce((sum,p)=>sum+p.x,0)/items.length
      left=clamp(center-span/2,2,width-2-span)
    }
    groups.push({items,left,span})
  }
  for(const group of groups){
    let x=group.left
    for(const pin of group.items){
      pin.left=Math.round(x)
      const nearby=group.items.filter(other=>Math.abs(other.y-pin.y)<pin.height+20)
      pin.top=Math.round(Math.min(...nearby.map(p=>p.y))-pin.height-15)
      x+=pin.width+gap
    }
  }
  return pins
}
export function overlaps(a:Box,b:Box){
  return a.left<b.left+b.width+4 && a.left+a.width+4>b.left &&
    a.top<b.top+b.height+4 && a.top+a.height+4>b.top
}
