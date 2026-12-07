const api = require('../../utils/api')
const fmt = require('../../utils/fmt')
const req = require('../../utils/request')
const config = require('../../utils/config')

Page({
  data: {
    baseUrl: '',
    version: '',
    username: '',
    accountName: '',
    isAdmin: false,
    diaryCount: 0,
    accountCount: 0,
    totalIncome: '0.00',
    totalExpense: '0.00',
    firstDiary: '',
    loading: true,

    showPwd: false,
    oldPwd: '',
    newPwd: '',
    newName: '',
    saving: false
  },

  onLoad() {
    this.setData({ baseUrl: config.getBaseUrl() })
  },

  onShow() {
    this.setData({ baseUrl: config.getBaseUrl() })
    const self = this
    req.ensureLogin().then(function () {
      return api.meta()
    }).then(function (res) {
      const d = res.data || {}
      self.setData({
        loading: false,
        version: d.version || '',
        username: d.username || '',
        accountName: d.name || '',
        isAdmin: !!d.is_admin,
        diaryCount: d.diary_count || 0,
        accountCount: d.account_count || 0,
        totalIncome: fmt.money(d.total_income || 0),
        totalExpense: fmt.money(d.total_expense || 0),
        firstDiary: d.first_diary_date || ''
      })
    }).catch(function (e) {
      self.setData({ loading: false })
      if (e && e.code === 'need_login') {
        wx.reLaunch({ url: '/pages/login/login' })
      } else {
        wx.showToast({ title: (e && e.msg) || '账号信息加载失败', icon: 'none' })
      }
    })
  },

  goServer() {
    wx.navigateTo({ url: '/pages/settings/server/server' })
  },

  goBooks() {
    wx.navigateTo({ url: '/pages/settings/books/books' })
  },

  goAnniv(e) {
    const kind = e.currentTarget.dataset.kind || ''
    const q = kind ? ('?kind=' + kind) : ''
    wx.navigateTo({ url: '/pages/settings/anniv/anniv' + q })
  },

  goReminder() {
    wx.navigateTo({ url: '/pages/settings/reminder/reminder' })
  },

  // 1.20.4：邀请码管理（页面里再判是不是管理员）
  goInvite() {
    wx.navigateTo({ url: '/pages/settings/invite/invite' })
  },

  togglePwd() {
    this.setData({
      showPwd: !this.data.showPwd,
      oldPwd: '',
      newPwd: '',
      newName: ''
    })
  },

  onOldPwd(e) { this.setData({ oldPwd: e.detail.value }) },
  onNewPwd(e) { this.setData({ newPwd: e.detail.value }) },
  onNewName(e) { this.setData({ newName: e.detail.value }) },

  savePwd() {
    const self = this
    if (!this.data.newPwd && !this.data.newName) {
      wx.showToast({ title: '新密码和账号至少填一个', icon: 'none' })
      return
    }
    if (!this.data.oldPwd) {
      wx.showToast({ title: '请输入当前密码', icon: 'none' })
      return
    }
    if (this.data.saving) return
    this.setData({ saving: true })
    api.changePassword({
      current_password: this.data.oldPwd,
      password: this.data.newPwd,
      username: this.data.newName
    }).then(function (res) {
      req.saveAuth(res)
      const dev = config.getActive()
      const old = config.getCredentials(dev)
      const newUser = self.data.newName || res.username || old.username
      const newPwd = self.data.newPwd || old.password
      config.setCredentials(dev, newUser, newPwd, !!(dev && dev.remember))
      self.setData({ saving: false, showPwd: false, username: res.username || '' })
      wx.showToast({ title: '已修改', icon: 'success' })
    }).catch(function (e) {
      self.setData({ saving: false })
      wx.showToast({ title: (e && e.msg) || '修改失败', icon: 'none' })
    })
  },

  doLogout() {
    const self = this
    wx.showModal({
      title: '退出登录',
      content: '退出后可以换别的账号登录。这个账号的数据还在服务器上，不会被删。',
      confirmText: '退出',
      success: function (r) {
        if (!r.confirm) return
        config.clearCredentials(config.getActive())
        req.logout().then(function () {
          wx.reLaunch({ url: '/pages/login/login' })
        })
      }
    })
  }
})
