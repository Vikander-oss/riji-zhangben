const api = require('../../../utils/api')
const config = require('../../../utils/config')
const req = require('../../../utils/request')

Page({
  data: {
    baseUrl: '',
    baseInput: '',
    showBase: false,
    testing: false
  },

  onLoad() {
    this.refreshBase()
  },

  onShow() {
    this.refreshBase()
  },

  refreshBase() {
    this.setData({ baseUrl: config.getBaseUrl() })
  },

  toggleBase() {
    this.setData({
      showBase: !this.data.showBase,
      baseInput: this.data.baseUrl
    })
  },

  onBaseInput(e) {
    this.setData({ baseInput: e.detail.value })
  },

  testConn() {
    const self = this
    if (self.data.testing) return
    self.setData({ testing: true })
    api.health().then(function (res) {
      self.setData({ testing: false })
      wx.showModal({
        title: '连接正常',
        content: '服务端版本 ' + (res.version || '-') + '\n地址 ' + config.getBaseUrl(),
        showCancel: false
      })
    }).catch(function (e) {
      self.setData({ testing: false })
      wx.showModal({
        title: '连不上',
        content: (e && e.msg) || '请检查服务器地址与网络',
        showCancel: false
      })
    })
  },

  saveBase() {
    const raw = (this.data.baseInput || '').trim()
    const v = config.validateBase(raw, true)
    if (!v.ok) {
      wx.showToast({ title: v.error, icon: 'none' })
      return
    }
    const before = config.getBaseUrl()
    if (before === v.base) {
      this.setData({ baseUrl: v.base, showBase: false })
      wx.showToast({ title: '地址没变', icon: 'none' })
      return
    }
    const after = config.setBaseUrl(v.base)
    this.setData({ baseUrl: after, showBase: false })
    req.clearToken()
    wx.showModal({
      title: '地址已保存',
      content: '登录状态已清除。这个域名和端口还必须加进微信公众平台的 request 合法域名白名单，否则真机仍然连不上。',
      showCancel: false,
      complete: function () {
        wx.reLaunch({ url: '/pages/login/login' })
      }
    })
  },

  resetBase() {
    const v = config.setBaseUrl('')
    this.setData({ baseUrl: v, baseInput: v, showBase: false })
    req.clearToken()
    wx.showModal({
      title: '已恢复默认地址',
      content: '当前默认地址：' + v + '\n登录状态已清除，请重新登录。',
      showCancel: false,
      complete: function () {
        wx.reLaunch({ url: '/pages/login/login' })
      }
    })
  }
})
