// SPDX-License-Identifier: LicenseRef-Summer-Platform-Restriction-1.1
// Copyright (c) 2026 宋夏天Dazzle
// 作者全平台ID：宋夏天Dazzle；公众号：送你整个夏天
// Original source: https://github.com/songsummer920-dazzle/three-scope-map-skill
// Flat, extruded FUI terrain. One batched mesh, one heat lookup and one camera
// shared by every level. Screen-space labels and picking use the same transform.
import * as THREE from 'three'
import {createFuiMapSideGradientMaterial} from './fuiMapSideMaterial'
import {browserMapQualityBudget} from './mapQuality'
import demUrl from '../../assets/textures/map/china-dem.webp?url'
import terrainUrl from '../../assets/textures/map/world/earth-relief-photographic.jpg'
import {clamp,type Camera,type Layer,type Position} from './atlas'
import type {Region} from '../../dashboard'

interface Hit {
  code:string; path:Path2D
  left:number;right:number;bottom:number;top:number;area:number
}
export interface Mark {code:string;x:number;y:number;size:number}
const lookupSize=512
const radians=Math.PI/180
function bounds(points:Position[]){
  let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity
  for(const [x,y] of points){
    left=Math.min(left,x);right=Math.max(right,x)
    bottom=Math.min(bottom,y);top=Math.max(top,y)
  }
  return {left,right,top,bottom}
}
// An administrative centre may lie outside a concave polygon. Pick a wide
// interior segment of the largest land mass when an anchor is unavailable.
function interior(ring:Position[],lo:number,hi:number):Position{
  let best=0,point=ring[0]
  for(const fraction of [.55,.65,.45,.75,.35,.25,.85,.15]){
    const y=lo+(hi-lo)*fraction
    const xs:number[]=[]
    for(let i=1;i<ring.length;i++){
      const [x0,y0]=ring[i-1],[x1,y1]=ring[i]
      if((y0>y)!==(y1>y))xs.push(x0+(y-y0)*(x1-x0)/(y1-y0))
    }
    xs.sort((a,b)=>a-b)
    for(let i=1;i<xs.length;i+=2){
      if(xs[i]-xs[i-1]>best){best=xs[i]-xs[i-1];point=[(xs[i]+xs[i-1])/2,y]}
    }
  }
  return point
}
function build(layer:Layer,world:boolean,ctx:CanvasRenderingContext2D){
  const {left,right,top,bottom}=bounds(layer.shapes.flatMap(s=>s.polygons.flat(2)))
  const cx=(left+right)/2,cy=(bottom+top)/2
  const lonScale=world?1:Math.cos(cy*radians)*(layer.inset ? .955 : 1)
  const width=(right-left)*lonScale,height=top-bottom
  const depth=Math.min(width,height)*(world ? .018 : .047)
  const project=([x,y]:Position):Position=>[(x-cx)*lonScale,y-cy]
  const vertices:number[]=[],uv:number[]=[],ids:number[]=[],faces:number[]=[]
  const walls:number[]=[],edges:number[]=[],outlines:number[]=[],hits:Hit[]=[]
  function line(ring:Position[],points:number[],wall=false){
    for(let i=1;i<ring.length;i++){
      const [x,y]=ring[i-1],[u,v]=ring[i]
      points.push(x,y,depth,u,v,depth)
      if(wall)walls.push(x,y,depth,u,v,depth,u,v,0,x,y,depth,u,v,0,x,y,0)
    }
  }
  const marks=layer.shapes.map((shape,id)=>{
    let largest=0,mark:Position=[0,0]
    for(const polygon of shape.polygons){
      const rings=polygon.map(r=>r.map(project))
      if(!rings[0]?.length)continue
      const box=bounds(rings[0])
      const area=(box.right-box.left)*(box.top-box.bottom)
      const path=new Path2D()
      const contours=rings.map((ring,index)=>{
        line(ring,edges,index===0)
        const pts=ring.slice(0,-1).map(([x,y],i)=>{
          if(!i)path.moveTo(x,y)
          else path.lineTo(x,y)
          return new THREE.Vector2(x,y)
        })
        path.closePath()
        return pts
      })
      if(area>largest){
        largest=area
        mark=interior(rings[0],box.bottom,box.top)
      }
      const start=vertices.length/3
      const tris=THREE.ShapeUtils.triangulateShape(contours[0],contours.slice(1))
      for(const {x,y} of contours.flat()){
        vertices.push(x,y,depth)
        uv.push((x/lonScale+cx+180)/360,(y+cy+90)/180)
        ids.push(id)
      }
      for(const [a,b,c] of tris)faces.push(start+a,start+b,start+c)
      if(shape.code)hits.push({...box,code:shape.code,path,area})
    }
    if(shape.anchor){
      const [x,y]=project(shape.anchor)
      if(hits.some(h=>h.code===shape.code&&ctx.isPointInPath(h.path,x,y,'evenodd')))mark=[x,y]
    }
    return {code:shape.code,x:mark[0],y:mark[1],size:Math.sqrt(largest)}
  })
  for(const s of layer.outlines??[])for(const poly of s.polygons)line(poly[0].map(project),outlines)
  hits.sort((a,b)=>a.area-b.area)
  const buffer=(points:number[])=>new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(points,3))
  const land=buffer(vertices)
  land.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2))
  land.setAttribute('regionId',new THREE.Float32BufferAttribute(ids,1))
  land.setIndex(faces)
  const side=buffer(walls)
  side.computeVertexNormals()
  return {width,height,depth,hits,marks,land,side,edges:buffer(edges),outlines:buffer(outlines)}
}

export function createMap(canvas:HTMLCanvasElement,notify:()=>void){
  const quality=browserMapQualityBudget('auto')
  const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:quality.quality!=='low'})
  renderer.setPixelRatio(Math.min(devicePixelRatio,quality.glassPixelRatio))
  const ctx=document.createElement('canvas').getContext('2d')!
  const scene=new THREE.Scene(),group=new THREE.Group()
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,2000)
  camera.position.z=900
  scene.add(group)
  const values=new Uint8Array(lookupSize)
  const heat=new THREE.DataTexture(values,lookupSize,1,THREE.RedFormat)
  const relief=new THREE.TextureLoader().load(terrainUrl,notify,undefined,()=>console.warn('地形纹理不可用'))
  let alive=true
  const dem=new THREE.TextureLoader().load(demUrl,()=>{
    if(!alive)return
    material.uniforms.detail.value=1
    notify()
  },undefined,()=>console.warn('区域高程数据不可用，使用全球地形'))
  const material=new THREE.ShaderMaterial({
    uniforms:{dem:{value:dem},detail:{value:0},domestic:{value:0},sales:{value:0},heat:{value:heat},relief:{value:relief},selected:{value:-1}},
    vertexShader:`
      attribute float regionId;
      varying vec2 coord; varying float id;
      void main(){
        id=regionId;coord=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform sampler2D relief,heat,dem;
      uniform float domestic,detail,sales;
      uniform float selected;
      varying vec2 coord; varying float id;
      void main(){
        vec3 terrain=texture2D(relief,coord).rgb;
        vec2 slope=terrain.rg*2.-1.;
        float ridge=dot(slope,vec2(-.63,.77));
        float level=texture2D(heat,vec2((id+.5)/512.,.5)).r;
        vec2 ll=coord*vec2(360.,180.)-vec2(180.,90.);
        vec2 p=(ll-vec2(72.,16.))/vec2(66.,40.);
        vec3 color=mix(vec3(.30,.71,.66),vec3(.83,.95,.90),smoothstep(.16,.85,coord.y));
        color+=.43*ridge+terrain.b*.32;
        if(domestic>.5){
          vec3 field=texture2D(dem,p,-.6).rgb;
          float enabled=detail*step(.0,p.y)*step(.0,p.x)*step(p.x,1.)*step(p.y,1.);
          float elevation=mix(terrain.b,field.r,enabled);
          float light=mix(.62*ridge,field.g-.502,enabled);
          float west=1.-smoothstep(.17,.86,p.x);
          float north=smoothstep(.08,1.,p.y);
          float jade=clamp(.43*west+.35*north+.22*elevation+.13*light,0.,1.);
          color=mix(vec3(.025,.34,.36),vec3(.08,.61,.57),smoothstep(.04,.35,jade));
          color=mix(color,vec3(.63,.865,.766),smoothstep(.30,.62,jade));
          color=mix(color,vec3(.97,.945,.81),smoothstep(.59,.88,jade));
          color+=vec3(.042,.048,.038)*smoothstep(.22,.8,elevation);
          color+=light*vec3(.62,.58,.55)*(1.-.48*smoothstep(.55,.9,jade));
          color=mix(color,vec3(.02,.27,.29),max(0.,-light)*.72);
          color=mix(color,vec3(.64,.968,.973),field.b*.75*enabled);
        }
        if(level>0.&&sales<.5){
          vec3 amber=mix(vec3(1.,.90,.56),vec3(1.,.43,.15),level);
          color=mix(color,amber,.78);
        }
        if(abs(id-selected)<.25)color=mix(color,vec3(.90,1.,.98),.18);
        gl_FragColor=vec4(color,1.);
      }`,
    side:THREE.DoubleSide,depthTest:false,depthWrite:false,transparent:true
  })
  let model:ReturnType<typeof build>|undefined, shapes:Layer['shapes']=[]
  let w=0,h=0,scale=1,tilt=1,tx=0,ty=0,world=false
  const disposeLayer=()=>{
    for(const child of group.children){
      const mesh=child as THREE.Mesh<THREE.BufferGeometry,THREE.Material>
      mesh.geometry.dispose()
      if(mesh.material!==material)mesh.material.dispose()
    }
    group.clear()
  }
  function layer(data:Layer,global:boolean,sales=false){
    material.uniforms.domestic.value=global?0:1
    material.uniforms.sales.value=sales?1:0
    const next=build(data,global,ctx)
    disposeLayer()
    model=next;shapes=data.shapes;world=global
    const side=new THREE.Mesh(next.side,createFuiMapSideGradientMaterial({
      accent:'#c6f8e9',sideMid:'#69bcb4',sideBottom:'#147c7c'
    },.96,next.depth,0))
    const land=new THREE.Mesh(next.land,material)
    land.renderOrder=1
    group.add(side,land)
    function lines(geometry:THREE.BufferGeometry,color:string,opacity:number,order:number){
      const seg=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({
        color,opacity,transparent:true,depthTest:false,depthWrite:false
      }))
      seg.renderOrder=order
      group.add(seg)
    }
    lines(next.edges,'#e8ffff',data.outlines?.length ? .16 : .36,2)
    lines(next.outlines,'#e6ffff',.68,3)
    material.uniforms.selected.value=-1
  }
  function update(rows:Region[]){
    const maximum=Math.max(1,...rows.map(r=>r.count))
    const counts=new Map(rows.map(r=>[r.code,r.count]))
    values.fill(0)
    shapes.forEach(({code},i)=>{
      const n=counts.get(code)
      if(n!=null)values[i]=Math.max(1,Math.round(255*n/maximum))
    })
    heat.needsUpdate=true
  }
  function draw(view:Camera){
    if(!model||!canvas.clientWidth||!canvas.clientHeight)return []
    if(w!==canvas.clientWidth||h!==canvas.clientHeight){
      w=canvas.clientWidth;h=canvas.clientHeight
      renderer.setSize(w,h,false)
    }
    tilt=world?THREE.MathUtils.clamp(2.5*h/w,.76,.96):.95
    const lift=model.depth*Math.sqrt(1-tilt*tilt)
    scale=Math.min((w-24)/model.width,(h-24)/(model.height*tilt+lift))*view.zoom*(world?1:.94)
    // Do not lose a narrow province offscreen on wide displays, or a world
    // strip above the viewport on a portrait device.
    const limitX=.5+model.width*scale/w*.5-Math.min(.2,model.width*scale/w)
    const limitY=.5+model.height*scale*tilt/h*.5-Math.min(.2,model.height*scale*tilt/h)
    view.x=clamp(view.x,-limitX,limitX)
    view.y=clamp(view.y,-limitY,limitY)
    tx=w*(.5+view.x);ty=h*(.5+view.y)-lift*scale/2
    group.rotation.x=-Math.acos(tilt)
    camera.left=-tx/scale;camera.right=(w-tx)/scale
    camera.top=ty/scale+lift;camera.bottom=camera.top-h/scale
    camera.updateProjectionMatrix()
    renderer.render(scene,camera)
    return model.marks.map(m=>({code:m.code,x:tx+m.x*scale,y:ty-m.y*scale*tilt,size:m.size*scale}))
  }
  function pick(px:number,py:number){
    const x=(px-tx)/scale,y=(ty-py)/(scale*tilt)
    return model?.hits.find(b=>b.left<=x&&x<=b.right&&b.bottom<=y&&y<=b.top&&
      ctx.isPointInPath(b.path,x,y,'evenodd'))?.code
  }
  function highlight(code?:string){
    const id=shapes.findIndex(s=>s.code===code)
    if(id===material.uniforms.selected.value)return
    material.uniforms.selected.value=id
    if(model)renderer.render(scene,camera)
  }
  function dispose(){
    disposeLayer()
    alive=false;material.dispose();heat.dispose();dem.dispose();relief.dispose();renderer.dispose()
  }
  return {layer,update,draw,pick,highlight,dispose}
}
