import {names,overlaps,scanText,spreadPins,type Box} from './atlas'
import type {Mark} from './world'
export interface Label extends Box{
  code:string;count?:number;compact:boolean;plain:boolean
  x:number;y:number;endX:number;endY:number
}
const measure=document.createElement('canvas').getContext('2d')!
measure.font='600 13px "Microsoft YaHei",sans-serif'
const widths=new Map<string,number>()
function textWidth(text:string){
  if(!widths.has(text))widths.set(text,Math.ceil(measure.measureText(text).width))
  return widths.get(text)!
}
// Try callouts above the data first. Smaller icons and label suppression are
// the last resort when close neighbours compete for the same screen space.
const offsets=[[0,-1],[-.55,-1],[.55,-1],[0,-2],[-.85,-2],[.85,-2],[0,1],[-.65,1],[.65,1]]
export function layout(marks:Mark[],counts:Map<string,number>,width:number,height:number,world:boolean,zoom:number,sales=false){
  const labels:Label[]=[]
  const narrow=width<650
  // At national scale keep dense clusters readable and reveal additional
  // names progressively as the available space per area increases.
  const budget=Math.min(narrow?14:32,Math.round((narrow?6:world?19:11)*Math.sqrt(zoom)))
  const obstacles:Box[]=[
    {left:width-62,top:height-188,width:62,height:188},
    {left:0,top:height-55,width:narrow?186:270,height:55}
  ]
  const priority=(m:Mark)=>counts.has(m.code)?100000+counts.get(m.code)!:m.size
  const candidates=marks.filter (m=>m.code&&m.x>4&&m.x<width-4&&m.y>4&&m.y<height-4)
  candidates.sort((a,b)=>priority(b)-priority(a))
  if(world){
    const mini=width<540
    let used=0
    for(const {code,x,y} of candidates){
      const count=counts.get(code)
      if(count==null)continue
      const w=Math.max(34,textWidth(scanText(count))+(mini?11:19)),h=mini?28:34
      if(y<h+18||used+w+6>width-4)continue
      labels.push({left:0,top:0,width:w,height:h,code,count,x,y,endX:x,endY:y,compact:false,plain:false})
      used+=w+6
    }
    return spreadPins(labels,width)
  }
  const anchors=candidates.filter(m=>counts.has(m.code)).slice(0,36)
    .map(m=>({left:m.x-3,top:m.y-3,width:6,height:6}))
  for(const {code,x,y,size} of candidates){
    const count=counts.get(code)
    if(sales){
      if(count==null)continue
      const wide=code==='150000',mini=width<540
      const w=wide?(mini?94:122):(mini?76:99),h=mini?42:54
      const offset=code==='150000'?-.82:code==='620000'?-.99:code==='420000' ? .18:-.37
      const topFirst=code!=='420000'
      const initial=Math.round(x+w*offset)
      const xs=[initial,x-w/2,x-w-10,x+10,x+36,x-w-36,x+64,x-w-64].map(px=>Math.round(Math.max(2,Math.min(width-w-3,px))))
      const ys=[-h-(mini?17:36),16,-h*2-27,38,-h-10,-h/2,h+28,-h*2-58,h*2+18].map(py=>Math.round(y+py))
      if(!topFirst)ys.unshift(Math.round(y+20))
      if(code==='340000'){
        xs.unshift(Math.round(x+23))
        ys.unshift(Math.round(y-h/2))
      }
      let placed=false
      for(const top of ys){
        if(top<2||top+h>height-2)continue
        for(const left of xs){
          const box={left,top,width:w,height:h}
          if(obstacles.some(b=>overlaps(box,b))||anchors.some(b=>overlaps(box,b)))continue
          labels.push({...box,code,count,x,y,endX:left+w/2,endY:top+h/2,compact:false,plain:false})
          obstacles.push(box)
          placed=true
          break
        }
        if(placed)break
      }
      continue
    }
    const plain=count===undefined
    if(count===undefined&&size<34)continue
    const labelWidth=textWidth(names[code])+(count==null?0:textWidth(scanText(count))+10)+(plain?6:20)
    const options=count==null?[[0,0]]:[...offsets,[0,0]]
    for(const [dx,dy] of options){
      const small=count!=null&&!dy
      const w=small?24:labelWidth,h=small?24:plain?20:28
      if(plain&&size<w*.54)break
      const left=Math.round(x-w/2+dx*w),top=Math.round(y-h/2+dy*36)
      const box={left,top,width:w,height:h}
      if(left<2||top<2||left+w>width-2||top+h>height-2)continue
      if(obstacles.some(b=>overlaps(box,b))||(!small&&anchors.some(b=>overlaps(box,b))))continue
      labels.push({...box,code,count,compact:small,plain,x,y,endX:left+w/2,endY:top+h/2})
      obstacles.push(box)
      break
    }
    if(labels.length>=budget)break
  }
  return labels
}
