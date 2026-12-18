const cloud = require('./cloud-config')
App({
  globalData: { cloud },
  onLaunch() {
    if (cloud && wx.cloud && wx.cloud.init) wx.cloud.init({env: cloud.env})
  }
})
