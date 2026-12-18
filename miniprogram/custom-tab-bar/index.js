Component({
  data:{
    activeTab:'brand',barColor:'#211e28',accent:'#d68458',paper:'#F8F6F0',
    entries:[
      {key:'brand',label:'首页',icon:'brand'},
      {key:'wallet',label:'绒柜',icon:'wallet'},
      {key:'scan',label:'扫一扫',icon:'scanner'},
      {key:'me',label:'我的',icon:'me'}
    ]
  },
  methods:{
    selectTab(e){
      const key=e.currentTarget.dataset.page
      const url='/pages/'+key+'/index'
      if(key==='scan')return wx.navigateTo({url})
      if(key!==this.data.activeTab)return wx.switchTab({url})
      const page=getCurrentPages().slice(-1)[0]
      if(page&&page.resetCabinet)page.resetCabinet()
      wx.pageScrollTo({scrollTop:0,duration:180})
    }
  }
})
