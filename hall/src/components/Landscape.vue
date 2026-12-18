<script setup lang="ts">
// Static vector contours, computed once. Close spacing on the slopes echoes the map.
function contour(i:number,side:number){
  const values=[]
  for(let x=-100;x<=1700;x+=9){
    const t=(side?1600-x:x)
    const y=(side?680:820)+i*6
      +Math.sin(t*.007+i*.036)*58+Math.cos(t*.015-i*.03)*20
      +Math.cos(t*.042-i*.01)*3-95*Math.exp(-((t-270-i*3)**2)/16800)
    values.push(x+','+y.toFixed(1))
  }
  return 'M'+values.join('L')
}
const paths=Array.from({length:42},(_,i)=>contour(i,0)+contour(i,1))
const mountains=Array.from({length:5},(_,k)=>{
  let path='M0 1000'
  for(let x=0;x<=1600;x+=2){
    const y=690+k*45-100*Math.cos(x*.008+k*2)-30*Math.sin(.031*x+k)+
      Math.sin(.29*x)*Math.cos(x*.063)*11+6*Math.sin(x*.82+k)+3*Math.sin(x*1.71+k)
    path+='L'+x+','+Math.round(y)
  }
  return path+'L1600 1000Z'
})
</script>
<template>
  <div class="landscape" aria-hidden="true">
    <svg viewBox="0 0 1600 1000" preserveAspectRatio="none">
      <defs>
        <linearGradient id="mist" x2="0" y2="1">
          <stop stop-color="#448e90" stop-opacity=".1"/><stop offset="1" stop-color="#fff" stop-opacity=".12"/>
        </linearGradient>
      </defs>
      <path v-for="(d,i) in mountains" :key="i" :d="d" fill="url(#mist)"/>
      <g fill="none" stroke="#349e9b" stroke-width=".8" opacity=".16">
        <path v-for="(d,i) in paths" :key="i" :d="d"/>
        <g transform="rotate(180 800 500)" opacity=".53"><path v-for="(d,i) in paths" :key="i" :d="d"/></g>
      </g>
      <g fill="none" stroke="#fff" stroke-width="1.6" opacity=".68">
        <ellipse cx="800" cy="640" rx="520" ry="187" transform="rotate(-12 800 640)"/>
        <ellipse cx="800" cy="630" rx="486" ry="168" transform="rotate(-12 800 630)" stroke-dasharray="4 10"/>
      </g>
    </svg>
  </div>
</template>
