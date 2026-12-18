const db=require('../../store')
const theme=require('../../theme')
const guides=require('../../care')
theme.page({
  data:{
    count:0,rewards:0,ownedCount:0,careCount:guides.length,
    loading:true,offline:false,palettes:theme.palettes
  },
  library:db.library,
  chooseTheme:theme.choose,
  async onShow(){
    const key=this.loadKey={}
    const catalog=await db.connect()
    if(key!==this.loadKey)return
    this.setData({
      loading:false,offline:!catalog.round,ownedCount:catalog.owned.length,
      rewards:catalog.coupons().length,count:catalog.state().notes.length
    })
  }
},'me')
