// Offline DEM packing for WebGL. Run from the repo root with sharp available.
// Red: elevation, green: multiscale relief/occlusion, blue: river coverage.
// Bounds 72–138 E / 16–56 N at one arcminute. No changes to source files.
const fs=require('node:fs')
const sharp=require('sharp')
const width=3960,height=2400
function riverNetwork(){
  const shp=fs.readFileSync('.local/rivers.shp'),db=fs.readFileSync('.local/rivers.dbf')
  let svg='<svg xmlns="http://www.w3.org/2000/svg" width="3960" height="2400"><rect width="100%" height="100%"/><g fill="none" stroke="white">'
  for(let i=100,k=0;i<shp.length;k++){
    const p=i+8
    i=p+shp.readInt32BE(i+4)*2
    const rank=Number(db.toString('ascii',db.readUInt16LE(8)+k*db.readUInt16LE(10)+1+db[48],db.readUInt16LE(8)+k*db.readUInt16LE(10)+1+db[48]+db[80]))
    if(rank>8||shp.readInt32LE(p)!==3||shp.readDoubleLE(p+4)>138||shp.readDoubleLE(p+20)<72||shp.readDoubleLE(p+12)>56||shp.readDoubleLE(p+28)<16)continue
    const parts=shp.readInt32LE(p+36),n=shp.readInt32LE(p+40)
    const starts=new Set(Array.from({length:parts},(_,j)=>shp.readInt32LE(p+44+j*4)))
    let path=''
    for(let j=0;j<n;j++){
      const t=p+44+parts*4+j*16
      path+=(starts.has(j)?'M':'L')+((shp.readDoubleLE(t)-72)*60).toFixed(1)+' '+((56-shp.readDoubleLE(t+8))*60).toFixed(1)
    }
    svg+='<path stroke-width="'+(rank<=3?4:rank<=5?2.4:1.2)+'" d="'+path+'"/>'
  }
  return sharp(Buffer.from(svg+'</g></svg>')).greyscale().raw().toBuffer()
}
async function pack(){
  const heights=await sharp('.local/gebco-elev.jpg',{limitInputPixels:false})
    .extract({left:15120,top:2040,width,height}).greyscale().raw().toBuffer()
  const river=await riverNetwork(),pixels=Buffer.alloc(width*height*3)
  for(let i=0;i<heights.length;i++){
    let shadow=0
    for(let r=1;r<=16;r*=2){
      const west=heights[i-r]??0,east=heights[i+r]??0,north=heights[i-r*width]??0,south=heights[i+r*width]??0
      const slope=(east-west)*.75+(south-north)*.65
      const valley=heights[i]-(north+south+east+west)*.25
      shadow+=Math.tanh((slope+.85*valley)/(8+2*r))*(r===1?32:r===2?48:r===4?49:r===8?40:25)
    }
    pixels[i*3]=heights[i]
    pixels[i*3+1]=Math.min(255,Math.max(0,128+shadow))
    pixels[i*3+2]=river[i]
  }
  await sharp(pixels,{raw:{width,height,channels:3}}).webp({lossless:true,effort:3})
    .toFile('hall/src/assets/textures/map/china-dem.webp')
}
pack()
