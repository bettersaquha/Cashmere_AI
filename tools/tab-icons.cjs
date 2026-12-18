// Rebuild only when a palette or icon changes. Requires lucide and sharp.
const sharp=require('sharp'),lucide=require('lucide')
const {palettes,tabIcons}=require('../miniprogram/theme')
const output='miniprogram/'
function draw(path,name,color,width){
  const shapes=lucide[name].map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="81" height="81" viewBox="0 0 24 24" stroke="'+color+'" fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="'+width+'">'+shapes+'</svg>'
  return sharp(Buffer.from(svg)).png().toFile(output+path)
}
async function build(){
  for(const name of ['TicketPercent','NotebookPen','WashingMachine']){
    await draw('assets/asset-'+name+'.png',name,'#443934',1.55)
  }
  if(process.argv.includes('--assets-only'))return
  for(const [i,name] of ['MountainSnow','WalletCards','UserRound'].entries()){
    await draw(tabIcons(palettes[0],i).iconPath,name,'#FFFFFFC4',1.55)
    for(const p of palettes)await draw(tabIcons(p,i).selectedIconPath,name,p.icon||p.active,2.45)
  }
  await draw('assets/back-light.png','ChevronLeft','#FFFFFF',1.85)
}
build().catch(e=>{console.error(e);process.exitCode=1})
