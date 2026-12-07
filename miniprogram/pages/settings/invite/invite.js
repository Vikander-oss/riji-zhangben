// 1.20.4：邀请码管理（我的 - 设置进来，仅管理员）
// 后端：GET /api/admin/invite 取当前码，POST /api/admin/invite/rotate 换一个新的
const api = require('../../../utils/api')
const req = require('../../../utils/request')

function pad(n) {
  return n < 10 ? '0' + n : '' + n
}

Page({
  data: {
    loading: true,
    code: '',
    days: 0,
    hours: 0,
    remainText: '',
    usedCount: 0,
    expireText: '',
    rotating: false,
    denied: false,
    errMsg: ''
  },

  onShow() {
    const self = this
    req.ensureLogin().then(function () {
      self.load()
    }).catch(function (e) {
      if (e && e.code === 'need_login') {
        wx.reLaunch({ url: '/pages/login/login' })
      }
    })
  },

  load() {
    const self = this
    this.setData({ loading: true, errMsg: '' })
    return api.adminInvite().then(function (res) {
      self.fill((res && res.data) || {})
    }).catch(function (e) {
      const msg = (e && e.msg) || '取不到邀请码'
      const denied = /管理员|权限|403|无权限/.test(msg)
      self.setData({ loading: false, denied: denied, errMsg: denied ? '这个功能只有管理员能用，当前账号不是管理员。' : msg })
    })
  },

  fill(d) {
    const sec = Number(d.remaining_seconds || 0)
    const days = Math.floor(sec / 86400)
    const hours = Math.floor((sec % 86400) / 3600)
    const mins = Math.floor((sec % 3600) / 60)
    let remain = ''
    if (sec <= 0) {
      remain = '已过期'
    } else if (days > 0) {
      remain = days + ' 天 ' + hours + ' 小时'
    } else if (hours > 0) {
      remain = hours + ' 小时 ' + mins + ' 分'
    } else {
      remain = Math.max(1, mins) + ' 分钟'
    }
    let expireText = ''
    if (d.expire_ts) {
      const dt = new Date(Number(d.expire_ts) * 1000)
      expireText = dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()) + ' ' +
        pad(dt.getHours()) + ':' + pad(dt.getMinutes()) + ' 到期'
    }
    this.setData({
      loading: false,
      denied: false,
      code: d.code || '',
      days: days,
      hours: hours,
      remainText: remain,
      usedCount: Number(d.used_count || 0),
      expireText: expireText
    })
  },

  copyCode() {
    const code = this.data.code
    if (!code) return
    wx.setClipboardData({
      data: code,
      success: function () {
        wx.showToast({ title: '已复制', icon: 'success' })
      }
    })
  },

  rotate() {
    const self = this
    if (this.data.rotating) return
    wx.showModal({
      title: '换一个新邀请码？',
      content: '换完旧的立刻失效，已经用旧码进来的人不受影响。新码 7 天内有效。',
      success: function (r) {
        if (!r.confirm) return
        self.setData({ rotating: true })
        api.adminInviteRotate().then(function (res) {
          self.setData({ rotating: false })
          self.fill((res && res.data) || {})
          wx.showToast({ title: '已换新码', icon: 'success' })
        }).catch(function (e) {
          self.setData({ rotating: false })
          wx.showToast({ title: (e && e.msg) || '换码失败', icon: 'none' })
        })
      }
    })
  }
})
