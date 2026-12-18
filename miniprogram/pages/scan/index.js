const db=require('../../store')
const theme=require('../../theme')
theme.page({
data:{items:[],error:'',code:'',offline:false},
async onShow(){const catalog=await db.connect();this.setData({items:catalog.products,offline:!catalog.round})},
input(e){this.setData({code:e.detail.value})},
search(){this.show(this.data.code)},
choose(e){this.show(e.currentTarget.dataset.id)},
show(raw){
 const id=db.parseCode(raw)
 if(!id||(!db.isItemCode(id)&&this.data.items.length&&!this.data.items.some(p=>p.id===id)))
   return this.setData({error:'没有找到这个编号，请扫描芯元织造的演示吊牌。'})
 wx.redirectTo({url:'/pages/detail/index?id='+id+'&from=scan'})
},
camera(){
 this.setData({error:''})
 wx.scanCode({scanType:['qrCode'],success:r=>this.show(r.result),fail:r=>{if(!/cancel/i.test(r.errMsg))this.setData({error:'相机暂不可用，请检查权限或选择下方演示吊牌。'})}})
}
})
