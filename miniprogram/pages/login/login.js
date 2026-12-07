const req = require('../../utils/request')
const config = require('../../utils/config')
const api = require('../../utils/api')

function probe(base) {
  if (!base) {
    return Promise.reject({ msg: '还没有设置服务器地址' })
  }
  return req.rawRequest({ path: '/api/health', method: 'GET', base: base, timeout: 12000 })
    .then(function (res) {
      const body = res.data || {}
      if (res.statusCode === 200 && body && body.ok) {
        return body
      }
      throw { msg: '服务器返回 HTTP ' + res.statusCode + '，可能不是这台 NAS 的地址' }
    })
}

Page({
  data: {
    active: null,
    activeId: '',
    activeName: '',
    baseUrl: '',
    devices: [],
    showServers: false,
    baseInput: '',
    saving: false,
    testing: false,
    testMsg: '',
    testOk: false,
    connState: '',
    connText: '还没测试这台服务器',
    mode: 'login',
    username: 'admin',
    password: '',
    remember: false,
    regName: '',
    regInvite: '',
    loading: false,
    loginMsg: ''
  },

  onLoad(options) {
    const forceSwitch = !!(options && options.switch === '1')
    const msg = (options && options.msg) || wx.getStorageSync('dbk_login_msg') || ''
    if (msg) {
      wx.removeStorageSync('dbk_login_msg')
    }
    let active = config.getActive()
    if (!active) {
      active = config.upsertDevice(config.makeDirect(config.DEFAULT_BASE, '我的 NAS'), true)
    }
    const token = config.getToken(active)
    const expire = config.getExpire(active)
    if (!forceSwitch && active && token && (!expire || Date.now() < expire)) {
      wx.reLaunch({ url: '/pages/home/home' })
      return
    }
    if (token && expire && Date.now() >= expire) {
      config.clearToken(active)
    }
    this.applyDevice(active, msg)
    // 进页面先静默测一次，用户不用点就知道这台 NAS 通不通
    this.testConn(true)
  },

  applyDevice(dev, msg) {
    const devices = config.getDevices()
    const cred = config.getCredentials(dev)
    this.setData({
      active: dev,
      activeId: dev ? dev.id : '',
      activeName: (dev && (dev.username || dev.name)) || '我的 NAS',
      baseUrl: dev ? config.apiBase(dev) : '',
      devices: devices,
      baseInput: dev ? config.apiBase(dev) : '',
      username: cred.username || (dev && dev.username) || 'admin',
      password: '',
      remember: !!(dev && dev.remember),
      loginMsg: msg === undefined ? this.data.loginMsg : msg,
      testMsg: '',
      testOk: false,
      connState: '',
      connText: '还没测试这台服务器'
    })
  },

  toggleServers() {
    this.setData({
      showServers: !this.data.showServers,
      baseInput: this.data.baseUrl
    })
  },

  onBaseInput(e) {
    this.setData({ baseInput: e.detail.value })
  },

  // 测试当前地址；silent = 进页面时的自动检测，不弹 toast
  testConn(silent) {
    const self = this
    if (self.data.testing) return
    const base = config.apiBase(self.data.active)
    if (!base) {
      if (silent !== true) {
        wx.showToast({ title: '还没有服务器地址', icon: 'none' })
      }
      return
    }
    self.setData({
      testing: true,
      connState: '',
      connText: '正在连接…'
    })
    probe(base).then(function (body) {
      const ver = body.version || '-'
      self.setData({
        testing: false,
        testOk: true,
        testMsg: '连接正常，服务端版本 ' + ver,
        connState: 'on',
        connText: '已连接 · 版本 ' + ver
      })
    }).catch(function (e) {
      const text = (e && e.msg) || '请检查地址与网络'
      self.setData({
        testing: false,
        testOk: false,
        testMsg: text,
        connState: 'off',
        connText: '连不上这台服务器'
      })
      if (silent !== true) {
        wx.showToast({ title: text, icon: 'none' })
      }
    })
  },

  pickDevice(e) {
    const id = e.currentTarget.dataset.id
    if (!id || id === this.data.activeId) {
      this.setData({ showServers: false })
      return
    }
    const dev = config.setActive(id)
    this.applyDevice(dev)
    this.testConn(true)
  },

  deleteDevice(e) {
    const id = e.currentTarget.dataset.id
    const name = e.currentTarget.dataset.name || '这台服务器'
    const self = this
    if (this.data.devices.length <= 1) {
      wx.showToast({ title: '至少要留一台服务器', icon: 'none' })
      return
    }
    wx.showModal({
      title: '删除服务器',
      content: '会删掉「' + name + '」的地址和这台服务器上的登录状态，NAS 里的日记不会被删除。',
      success: function (r) {
        if (!r.confirm) return
        config.removeDevice(id)
        const active = config.getActive()
        self.applyDevice(active)
        self.testConn(true)
      }
    })
  },

  saveServer() {
    const self = this
    if (self.data.saving) return
    const v = config.validateBase((self.data.baseInput || '').trim(), true)
    if (!v.ok) {
      wx.showToast({ title: v.error, icon: 'none' })
      return
    }
    const exists = config.getDevices().filter(function (d) { return d.base === v.base })[0]
    if (exists) {
      const dev = config.setActive(exists.id)
      self.applyDevice(dev)
      self.setData({ showServers: false })
      self.testConn(true)
      wx.showToast({ title: '已切换到 ' + (dev.name || v.base), icon: 'none' })
      return
    }
    self.setData({ saving: true })
    probe(v.base).then(function (body) {
      self.setData({ saving: false })
      const dev = config.upsertDevice(config.makeDirect(v.base, config.hostOf(v.base)), true)
      self.applyDevice(dev)
      self.setData({ showServers: false })
      self.setData({
        testOk: true,
        testMsg: '连接正常，服务端版本 ' + (body.version || '-'),
        connState: 'on',
        connText: '已连接 · 版本 ' + (body.version || '-')
      })
      if (v.warning) {
        wx.showToast({ title: v.warning, icon: 'none' })
      }
    }).catch(function (e) {
      self.setData({ saving: false })
      wx.showModal({
        title: '这个地址连不上',
        content: ((e && e.msg) || '请检查地址与网络') + '\n\n地址没有保存。可以先确认域名、端口和微信「request 合法域名」白名单。',
        showCancel: true,
        cancelText: '取消',
        confirmText: '仍然保存',
        success: function (r) {
          if (!r.confirm) return
          const dev = config.upsertDevice(config.makeDirect(v.base, config.hostOf(v.base)), true)
          self.applyDevice(dev)
          self.setData({ showServers: false })
          self.testConn(true)
        }
      })
    })
  },

  resetServer() {
    const self = this
    wx.showModal({
      title: '恢复默认地址',
      content: '会把当前服务器地址改回内置默认地址，并清掉登录状态，需要重新登录。',
      success: function (r) {
        if (!r.confirm) return
        const def = config.makeDirect(config.DEFAULT_BASE, '我的 NAS')
        const dev = config.upsertDevice(def, true)
        req.clearToken(dev)
        self.applyDevice(dev)
        self.setData({ showServers: false })
        self.testConn(true)
      }
    })
  },

  toggleMode() {
    this.setData({
      mode: this.data.mode === 'register' ? 'login' : 'register',
      regInvite: '',
      regName: ''
    })
  },

  onUser(e) { this.setData({ username: e.detail.value }) },
  onPwd(e) { this.setData({ password: e.detail.value }) },
  // bindtap 没有 detail.value，必须用取反，否则「记住账号」永远勾不上
  onRemember() { this.setData({ remember: !this.data.remember }) },
  onRegName(e) { this.setData({ regName: e.detail.value }) },
  onRegInvite(e) { this.setData({ regInvite: String(e.detail.value || '').toUpperCase() }) },

  onConfirm() {
    if (this.data.mode === 'register') {
      this.doRegister()
    } else {
      this.doLogin()
    }
  },

  doLogin() {
    const self = this
    if (this.data.loading) return
    if (!this.data.password) {
      wx.showToast({ title: '请输入密码', icon: 'none' })
      return
    }
    this.setData({ loading: true })
    req.login((this.data.username || 'admin').trim(), this.data.password).then(function (res) {
      config.setCredentials(config.getActive(), (self.data.username || 'admin').trim(), self.data.password, self.data.remember)
      self.setData({ loading: false })
      wx.showToast({ title: '登录成功', icon: 'success' })
      setTimeout(function () {
        wx.reLaunch({ url: '/pages/home/home' })
      }, 350)
      return res
    }).catch(function (e) {
      self.setData({ loading: false })
      wx.showToast({ title: (e && e.msg) || '登录失败', icon: 'none' })
    })
  },

  doRegister() {
    const self = this
    if (this.data.loading) return
    const username = (this.data.username || '').trim()
    const password = this.data.password
    const invite = String(this.data.regInvite || '').trim().toUpperCase()
    if (!username) return wx.showToast({ title: '请填用户名', icon: 'none' })
    if (!/^[A-Za-z0-9_\u3400-\u4dbf\u4e00-\u9fff\u00b7.\-]{2,20}$/.test(username)) {
      return wx.showToast({ title: '用户名需 2-20 位，可用中文、字母、数字、_ . -', icon: 'none' })
    }
    if (!password) return wx.showToast({ title: '请设一个密码', icon: 'none' })
    if (!invite) return wx.showToast({ title: '请填邀请码', icon: 'none' })
    this.setData({ loading: true })
    api.register({
      username: username,
      password: password,
      name: (this.data.regName || '').trim(),
      invite_code: invite
    }).then(function (res) {
      req.saveAuth(res)
      config.setCredentials(config.getActive(), username, password, self.data.remember)
      self.setData({ loading: false })
      wx.showToast({ title: '注册成功，已登录', icon: 'success' })
      setTimeout(function () {
        wx.reLaunch({ url: '/pages/home/home' })
      }, 450)
    }).catch(function (e) {
      self.setData({ loading: false })
      wx.showToast({ title: (e && e.msg) || '注册失败', icon: 'none' })
    })
  }
})
