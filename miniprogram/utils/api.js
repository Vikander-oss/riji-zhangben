const { request } = require('./request')

function currentAppId() {
  try {
    const info = wx.getAccountInfoSync ? wx.getAccountInfoSync() : null
    return (info && info.miniProgram && info.miniProgram.appId) || ''
  } catch (e) {
    return ''
  }
}

function qs(params) {
  if (!params) {
    return ''
  }
  const parts = []
  Object.keys(params).forEach(function (k) {
    const v = params[k]
    if (v === undefined || v === null || v === '') {
      return
    }
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v))
  })
  return parts.length ? '?' + parts.join('&') : ''
}

module.exports = {
  qs: qs,

  // 公开接口
  health: function () {
    return request({ path: '/api/health', auth: false })
  },
  status: function () {
    return request({ path: '/api/auth/status', auth: false })
  },

  // 概览
  meta: function () {
    return request({ path: '/api/meta' })
  },

  // 账本
  bookList: function (year) {
    return request({ path: '/api/book/list' + qs({ year: year }) })
  },
  bookSave: function (data) {
    return request({ path: '/api/book', method: 'POST', data: data })
  },
  bookUpdate: function (data) {
    return request({ path: '/api/book', method: 'PUT', data: data })
  },
  bookDelete: function (name) {
    return request({ path: '/api/book' + qs({ name: name }), method: 'DELETE' })
  },
  // 1.20.12：账本手动排序（names 为当前完整顺序）
  bookOrder: function (names) {
    return request({ path: '/api/account/books/order', method: 'PUT', data: { names: names } })
  },

  // 日记
  diaryMarks: function () {
    return request({ path: '/api/diary/marks' })
  },
  diaryList: function (opt) {
    return request({ path: '/api/diary/list' + qs(opt) })
  },
  // 主页整月数据一次拿回：日记 + 账目标记 + 有日记的年份
  home: function (opt) {
    return request({ path: '/api/home' + qs(opt), silent: true })
  },
  month: function (opt) {
    return request({ path: '/api/month' + qs(opt) })
  },
  diaryGet: function (d) {
    return request({ path: '/api/diary/' + d })
  },
  diarySave: function (d, content) {
    return request({
      path: '/api/diary',
      method: 'POST',
      data: { diary_date: d, content: content }
    })
  },
  diaryDelete: function (d) {
    return request({ path: '/api/diary/' + d, method: 'DELETE' })
  },

  // 账目
  accountMarks: function () {
    return request({ path: '/api/account/marks' })
  },
  accountYears: function () {
    // 老后端没这个接口时不弹「接口不存在」，静默失败
    return request({ path: '/api/account/years', silent: true })
  },
  accountList: function (opt) {
    return request({ path: '/api/account/list' + qs(opt) })
  },
  // 1.20.0：一次拿「所选账本全部账目」的统计 + 年×月矩阵
  accountSummary: function (opt) {
    return request({ path: '/api/account/summary' + qs(opt) })
  },
  // 1.20.0：游标分页明细
  accountPage: function (opt) {
    return request({ path: '/api/account/page' + qs(opt) })
  },
  // 1.20.0：分类候选（含每分类笔数）
  accountCategories: function () {
    return request({ path: '/api/account/categories', silent: true })
  },
  accountCategoryAdd: function (data) {
    return request({ path: '/api/account/categories', method: 'POST', data: data })
  },
  accountCategoryRename: function (id, name) {
    return request({ path: '/api/account/categories/' + id, method: 'PUT', data: { name: name } })
  },
  accountCategoryDelete: function (id) {
    return request({ path: '/api/account/categories/' + id, method: 'DELETE' })
  },
  // 1.20.4：分类手动排序（ids 为同类型下的完整顺序）
  accountCategoryOrder: function (kind, ids) {
    return request({ path: '/api/account/categories/order', method: 'PUT', data: { kind: kind, ids: ids } })
  },
  // 1.20.4：恢复按记账笔数自动排序
  accountCategoryReset: function (kind) {
    return request({ path: '/api/account/categories/reset', method: 'POST', data: { kind: kind } })
  },
  accountStats: function (opt) {
    return request({ path: '/api/account/stats' + qs(opt) })
  },
  accountSave: function (data) {
    return request({ path: '/api/account', method: 'POST', data: data })
  },
  accountUpdate: function (id, data) {
    return request({ path: '/api/account/' + id, method: 'PUT', data: data })
  },
  accountDelete: function (id) {
    return request({ path: '/api/account/' + id, method: 'DELETE' })
  },

  // 生日 / 纪念日
  annivList: function (days) {
    return request({ path: '/api/anniv' + qs({ days: days }) })
  },
  annivUpcoming: function (days) {
    return request({ path: '/api/anniv/upcoming' + qs({ days: days }), silent: true })
  },
  annivSave: function (data) {
    return request({ path: '/api/anniv', method: 'POST', data: data })
  },
  annivUpdate: function (id, data) {
    return request({ path: '/api/anniv/' + id, method: 'PUT', data: data })
  },
  annivDelete: function (id) {
    return request({ path: '/api/anniv' + qs({ id: id }), method: 'DELETE' })
  },

  // 账号
  register: function (data) {
    return request({ path: '/api/auth/register', method: 'POST', data: data, auth: false })
  },
  changePassword: function (data) {
    return request({ path: '/api/auth/password', method: 'POST', data: data })
  },

  // 服务通知（只保存当前账号自己的 openid、开关、额度和时间，不与账号关联）
  pushGet: function () {
    return request({ path: '/api/push/settings' })
  },
  // 一键自检：后台任务 + 轮询，避免反向代理 30 秒超时（504）
  pushDiagnose: function () {
    return request({ path: '/api/push/diagnose', method: 'POST', data: {}, timeout: 15000 })
  },
  pushDiagnoseStatus: function (jobId) {
    return request({
      path: '/api/push/diagnose?job=' + encodeURIComponent(jobId),
      timeout: 15000
    })
  },
  pushSave: function (data) {
    return request({ path: '/api/push/settings', method: 'POST', data: data })
  },
  // 订阅次数只报条数，不再每次换 openid
  pushSubscribe: function (count) {
    return request({
      path: '/api/push/subscribe',
      method: 'POST',
      data: { count: count, appid: currentAppId() },
      timeout: 20000
    })
  },
  // openid 只绑一次：为空或换微信时才调
  pushOpenid: function (code) {
    return request({
      path: '/api/push/openid',
      method: 'POST',
      data: { code: code, appid: currentAppId() },
      timeout: 20000
    })
  },
  pushTest: function () {
    // 后台发送 + 轮询结果：接口立即返回 job_id，避免反向代理等 60 秒后 504
    return request({ path: '/api/push/test', method: 'POST', data: {}, timeout: 20000 })
  },
  pushTestStatus: function (jobId) {
    return request({ path: '/api/push/test/status' + qs({ job: jobId }), timeout: 20000 })
  },
  pushClear: function () {
    return request({ path: '/api/push/clear', method: 'POST', data: {} })
  },

  // 1.20.4：邀请码（仅管理员可见）
  adminInvite: function () {
    return request({ path: '/api/admin/invite' })
  },
  adminInviteRotate: function () {
    return request({ path: '/api/admin/invite/rotate', method: 'POST', data: {} })
  }
}
