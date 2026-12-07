const api = require('../../../utils/api')
const req = require('../../../utils/request')
const notify = require('../../../utils/notify')

// 授权成功后先把「+1 条」落在本地，再上报 NAS。
// 上报失败也不丢：下次进页面自动补记，用户那一次点击绝不白点。
const PENDING_KEY = 'dbk_sub_pending'

function getPending() {
  const n = Number(wx.getStorageSync(PENDING_KEY) || 0)
  return n > 0 ? n : 0
}

function setPending(n) {
  try {
    wx.setStorageSync(PENDING_KEY, Math.max(0, Number(n) || 0))
  } catch (e) {
    // 存储写不进去不影响本次上报
  }
}

function buildTimeRange() {
  const hours = []
  for (let i = 0; i < 24; i++) {
    hours.push((i < 10 ? '0' : '') + i)
  }
  return [hours, ['00', '15', '30', '45']]
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n
}

function fmtTs(ts) {
  if (!ts) return ''
  const d = new Date(Number(ts) * 1000)
  return (d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

function timeToIndex(t, range) {
  const parts = (t || '10:00').split(':')
  const h = Math.max(0, range[0].indexOf(parts[0]))
  const rawMin = Number(parts[1] || 0)
  let mi = Math.floor(rawMin / 15)
  if (mi > 3) mi = 3
  return [h, mi]
}

Page({
  data: {
    isAdmin: false,
    timeRange: buildTimeRange(),
    timeIndex: [10, 0],
    reminderTime: '10:00',
    reminderOn: false,
    quota: 0,
    quotaText: '0 条',
    daysText: '',
    pendingCount: 0,
    needText: '今天需要 1 条',
    lastOkText: '',
    needResub: false,
    openidSet: false,
    wxReady: false,
    alwaysSub: false,
    showWx: false,
    wxAppid: '',
    wxSecret: '',
    wxTmpl: '',
    reminderLastErr: '',
    wxState: 'formal',
    states: [
      { v: 'formal', label: '正式版' },
      { v: 'trial', label: '体验版' },
      { v: 'developer', label: '开发版' }
    ],
    testing: false,
    testMsg: '',
    testOk: false,
    testPending: false,
    diagRunning: false,
    diagSummary: '',
    diagSteps: [],
    subState: 'unset',
    subStateText: '未设置',
    mainSwitch: true,
    busy: false
  },

  onLoad() {
    const self = this
    req.ensureLogin().then(function () {
      return api.meta()
    }).then(function (res) {
      self.setData({ isAdmin: !!(res.data || {}).is_admin })
      self.load()
    }).catch(function (e) {
      if (e && e.code === 'need_login') {
        wx.reLaunch({ url: '/pages/login/login' })
      }
    })
  },

  onShow() {
    if (this.data.wxTmpl) {
      this.refreshAlways()
    }
    // 上次授权成功但没上报成功的条数，这里补记
    this.flushPending(true)
  },

  refreshAlways() {
    const self = this
    const tmpl = this.data.wxTmpl
    if (!tmpl) {
      this.setData({ alwaysSub: false, subState: 'unset', mainSwitch: true })
      return
    }
    notify.subState(tmpl).then(function (r) {
      let text = '未设置'
      if (!r.main) text = '微信总开关关闭'
      else if (r.state === 'accept') text = '允许（不再弹窗）'
      else if (r.state === 'reject') text = '拒绝（再点也不弹窗）'
      else if (r.state === 'ban') text = '已被封禁'
      else if (Number(self.data.quota) > 0) text = '每次点单独授权（没勾「总是保持」）'
      self.setData({
        alwaysSub: r.main && r.state === 'accept',
        subState: r.state,
        subStateText: text,
        mainSwitch: r.main
      })
    })
  },

  load() {
    const self = this
    api.pushGet().then(function (res) {
      const d = res.data || {}
      const t = d.time || '10:00'
      const need = Number(d.need_today || 1)
      const quota = Number(d.quota || 0)
      self.setData({
        reminderTime: t,
        timeIndex: timeToIndex(t, self.data.timeRange),
        reminderOn: !!d.enabled,
        quota: quota,
        quotaText: quota + ' 条',
        daysText: need > 0 ? Math.floor(quota / need) + ' 天' : '',
        needText: need > 1
          ? '今天需要 ' + need + ' 条（日历 1 条 + 生日/纪念日 ' + (need - 1) + ' 条）'
          : '今天需要 1 条',
        needResub: !!d.need_resub,
        lastOkText: fmtTs(d.last_ok_at),
        openidSet: !!d.openid_set,
        wxReady: !!d.wx_configured,
        wxAppid: d.appid || '',
        wxTmpl: d.template_id || '',
        wxState: d.miniprogram_state || 'formal',
        reminderLastErr: d.last_error || ''
      })
      self.refreshAlways()
    }).catch(function (e) {
      wx.showToast({ title: (e && e.msg) || '推送设置加载失败', icon: 'none' })
    })
  },

  // openid 只绑一次：为空时才换 code，之后订阅只报条数
  ensureOpenid(force) {
    const self = this
    if (!force && self.data.openidSet) {
      return Promise.resolve()
    }
    return notify.loginCode().then(function (code) {
      return api.pushOpenid(code)
    }).then(function () {
      self.setData({ openidSet: true })
    })
  },

  toggleReminder(e) {
    const self = this
    const on = e.detail.value
    api.pushSave({ enabled: on }).then(function () {
      self.setData({ reminderOn: on })
      wx.showToast({ title: on ? '已开启' : '已关闭', icon: 'none' })
    }).catch(function (e) {
      self.setData({ reminderOn: !on })
      wx.showToast({ title: (e && e.msg) || '保存失败', icon: 'none' })
    })
  },

  onTimeChange(e) {
    const self = this
    const idx = e.detail.value || [0, 0]
    const range = self.data.timeRange
    const t = range[0][idx[0]] + ':' + range[1][idx[1]]
    api.pushSave({ time: t }).then(function (res) {
      const d = (res && res.data) || {}
      self.setData({ reminderTime: (d.time || t), timeIndex: idx })
      wx.showToast({ title: '已改为 ' + (d.time || t), icon: 'none' })
    }).catch(function (e) {
      wx.showToast({ title: (e && e.msg) || '保存失败', icon: 'none' })
    })
  },

  // 把本地记下的「已授权、未上报」条数补给服务端
  flushPending(silent) {
    const self = this
    const n = getPending()
    if (n <= 0) {
      self.setData({ pendingCount: 0 })
      return Promise.resolve(0)
    }
    return api.pushSubscribe(n).then(function () {
      setPending(0)
      self.setData({ pendingCount: 0 })
      if (!silent) {
        wx.showToast({ title: '已加 ' + n + ' 条', icon: 'none' })
      }
      self.load()
      return n
    }).catch(function () {
      self.setData({ pendingCount: n })
      if (!silent) {
        wx.showToast({ title: '已记下 ' + n + ' 条，稍后自动补记', icon: 'none', duration: 2600 })
      }
      return 0
    })
  },

  // 微信里这条模板被设成「拒绝」：勾过「总是保持」后再点也不会弹窗，只能去小程序设置改。
  guideSetting() {
    wx.showModal({
      title: '微信里这个模板被设成了「拒绝」',
      content: '之前点过「拒绝」并勾了「总是保持以上选择」，之后微信不再弹窗，点订阅也不会加条数。\n\n改法：打开「拾光手账」→ 点右上角胶囊「…」→「设置」→ 把订阅消息开关改为「允许」，再回来点「订阅提醒」。',
      showCancel: false,
      confirmText: '知道了'
    })
  },

  // 订阅完全由用户自己点：一次点击 = 一次授权 = +1 条。
  // 这里必须先弹授权窗、再做网络请求——放到请求后面，微信会认为不是点击触发而弹不出来。
  subscribeOne() {
    const self = this
    if (self.data.busy) return
    if (!self.data.wxReady) {
      wx.showToast({ title: 'NAS 还没配置微信参数，先找管理员填 AppID / Secret', icon: 'none' })
      return
    }
    const tmpl = self.data.wxTmpl
    if (!tmpl) {
      wx.showToast({ title: '还没填订阅消息模板 ID', icon: 'none' })
      return
    }
    if (self.data.mainSwitch === false) {
      wx.showModal({
        title: '微信总开关是关的',
        content: '微信「设置 → 新消息通知 → 接收订阅消息」这个总开关被关了，或者这个小程序的通知被关掉了。先去打开，再回来点订阅。',
        showCancel: false
      })
      return
    }
    if (self.data.subState === 'reject' || self.data.subState === 'ban') {
      self.guideSetting()
      return
    }
    self.setData({ busy: true })
    notify.askSubscribe([tmpl]).then(function (r) {
      if (r.accepted.indexOf(tmpl) < 0) {
        self.setData({ busy: false })
        // 静默 reject 的典型表现：没弹窗、返回 reject —— 就是「总是保持」记住了拒绝
        self.refreshAlways()
        self.guideSetting()
        return
      }
      // 先落本地：这次点击已经拿到微信侧 1 条，任何后续失败都不能把它丢掉
      setPending(getPending() + 1)
      self.setData({ busy: false, pendingCount: getPending() })
      return self.flushPending(false).then(function () {
        // 顺手把 openid 绑上（只在第一次或换微信时真正发请求），失败不影响已加的条数
        return self.ensureOpenid().catch(function () {})
      })
    }).catch(function (e) {
      self.setData({ busy: false })
      wx.showToast({ title: (e && (e.msg || e.error || e.message)) || '订阅失败', icon: 'none' })
    })
  },

  testPush() {
    const self = this
    if (self.data.testing) return
    if (!self.data.openidSet) {
      wx.showToast({ title: '先点一次「订阅提醒」', icon: 'none' })
      return
    }
    if (Number(self.data.quota) <= 0) {
      wx.showToast({ title: '额度已用完，测试通知也会消耗 1 条', icon: 'none' })
      return
    }
    // 条数是用户自己一条一条点出来的，测试也要扣，先问一句
    wx.showModal({
      title: '发送测试通知',
      content: '测试会真的消耗 1 条额度（当前 ' + self.data.quota + ' 条），发完可在微信「服务通知」里看到。确定发送？',
      confirmText: '发送',
      success: function (r) {
        if (r.confirm) self.doTest()
      }
    })
  },

  doTest() {
    const self = this
    self.setData({ testing: true, testMsg: '正在发送测试通知…', testOk: false, testPending: false })
    api.pushTest().then(function (res) {
      const job = ((res.data || {}).job_id) || ''
      if (!job) throw { msg: '服务端没有返回测试任务' }
      return self.pollTest(job)
    }).then(function (d) {
      self.setData({
        testing: false,
        testMsg: d.message || (d.sent ? '已发送' : '发送失败'),
        testOk: !!d.sent,
        testPending: !!d.pending
      })
      self.load()
    }).catch(function (e) {
      self.setData({ testing: false, testMsg: (e && e.msg) || '发送失败', testOk: false, testPending: false })
    })
  },

  pollTest(job) {
    const self = this
    return new Promise(function (resolve, reject) {
      let tries = 0
      function tick() {
        tries += 1
        api.pushTestStatus(job).then(function (res) {
          const d = res.data || {}
          // 微信接口最慢会拖到 20–30 秒，轮询到 50 秒左右；仍 running 就提示后台继续，
          // 不再强行标成失败，后端任务还会自己写最终结果。
          if (d.status === 'running' && tries < 42) {
            setTimeout(tick, 1200)
            return
          }
          if (d.status === 'ok') {
            resolve(d)
          } else if (d.status === 'running') {
            resolve({
              status: 'running',
              pending: true,
              sent: false,
              message: '后台仍在发送，稍后请查看微信服务通知；本次预扣的 1 条不会重复扣。'
            })
          } else {
            reject({ msg: d.error || d.message || '推送失败' })
          }
        }).catch(function (e) {
          if (tries < 6) {
            setTimeout(tick, 1200)
            return
          }
          reject(e)
        })
      }
      tick()
    })
  },

  clearSubscribe() {
    const self = this
    wx.showModal({
      title: '清空订阅',
      content: '会清掉当前账号的 openid、剩余条数和发送记录，下次要重新订阅。',
      success: function (r) {
        if (!r.confirm) return
        api.pushClear().then(function () {
          self.load()
          wx.showToast({ title: '已清空', icon: 'none' })
        }).catch(function (e) {
          wx.showToast({ title: (e && e.msg) || '清空失败', icon: 'none' })
        })
      }
    })
  },

  toggleWx() {
    this.setData({ showWx: !this.data.showWx })
  },
  onWxAppid(e) { this.setData({ wxAppid: e.detail.value }) },
  onWxSecret(e) { this.setData({ wxSecret: e.detail.value }) },
  onWxTmpl(e) { this.setData({ wxTmpl: e.detail.value }) },
  pickWxState(e) { this.setData({ wxState: e.currentTarget.dataset.v || 'formal' }) },

  saveWx() {
    const self = this
    if (!self.data.isAdmin) return
    const body = {
      appid: (self.data.wxAppid || '').trim(),
      template_id: (self.data.wxTmpl || '').trim(),
      miniprogram_state: self.data.wxState || 'formal'
    }
    if (self.data.wxSecret) body.secret = self.data.wxSecret.trim()
    api.pushSave(body).then(function () {
      self.setData({ wxSecret: '' })
      wx.showToast({ title: '已保存', icon: 'success' })
      self.load()
    }).catch(function (e) {
      wx.showToast({ title: (e && e.msg) || '保存失败', icon: 'none' })
    })
  },

  // 一键自检：先起后台任务（立即返回），再轮询结果。
  // 探测最坏要 30~40 秒，同步等会被反向代理 504，所以必须走这一步。
  runDiagnose() {
    const self = this
    if (self.data.diagRunning) return
    self.setData({ diagRunning: true, diagSummary: '正在自检（最多等 90 秒，别重复点）…', diagSteps: [] })
    api.pushDiagnose().then(function (res) {
      const jobId = (res.data || {}).job_id
      if (!jobId) {
        throw { msg: '发起自检失败：NAS 没有返回任务号' }
      }
      return self.pollDiagnose(jobId, 0)
    }).catch(function (e) {
      const msg = (e && (e.msg || e.error)) || ''
      self.setData({
        diagRunning: false,
        diagSummary: msg.indexOf('接口不存在') >= 0
          ? 'NAS 上跑的还是旧版本，没有自检接口。装 diarybook-1.19.7.fpk 后再点（/api/health 要能看到 1.19.7）。'
          : (msg || '自检请求失败，多半是 NAS 没连上'),
        diagSteps: []
      })
    })
  },

  pollDiagnose(jobId, tries) {
    const self = this
    if (tries > 80) {
      self.setData({ diagRunning: false, diagSummary: '自检超时没返回结果，稍后再点一次' })
      return Promise.resolve()
    }
    return new Promise(function (resolve) {
      setTimeout(resolve, 1200)
    }).then(function () {
      return api.pushDiagnoseStatus(jobId)
    }).then(function (res) {
      const d = res.data || {}
      if (d.status === 'running') {
        return self.pollDiagnose(jobId, tries + 1)
      }
      const steps = (d.steps || []).map(function (s) {
        return { name: s.name, ok: !!s.ok, detail: s.detail }
      })
      self.setData({
        diagRunning: false,
        diagSummary: d.summary || (steps.length ? '' : '自检没有返回内容'),
        diagSteps: steps
      })
      self.load()
    })
  }
})
