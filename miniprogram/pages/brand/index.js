const db=require('../../store')
const theme=require('../../theme')

theme.page({
  wallet:db.wallet,
  scan(){
    if(this.scanning)return
    this.scanning=true
    wx.scanCode({
      onlyFromCamera:true,
      scanType:['qrCode'],
      success:({result})=>{
        this.scanning=false
        const id=db.parseCode(result)
        if(!id||(!db.isItemCode(id)&&!db.lookup(id))){
          wx.showToast({title:'请扫描吊牌或洗标上的溯源码',icon:'none'})
          return
        }
        db.open('detail','?id='+id+'&from=scan')
      },
      fail:({errMsg})=>{
        this.scanning=false
        if(!/cancel/i.test(errMsg))wx.showToast({title:'无法打开相机，请检查相机权限',icon:'none'})
      }
    })
  }
},'brand')
