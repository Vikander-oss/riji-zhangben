// 统一的 wx.request 封装（1.18.0）：
// 1) 自动取当前 NAS 的请求地址（base + /api/*）
// 2) 自动带当前设备的 token
// 3) 401 不再用保存的密码静默重登，直接回登录页（符合「无 token / token 失效才进登录页」）
const config = require('./config')

const TIMEOUT = 20000
let redirectingLogin = false

function goLogin(msg) {
  const pages = getCurrentPages ? getCurrentPages() : []
  const cur = pages[pages.length - 1]
  // 已经在登录页：不要再 reLaunch，避免 401 连环跳
  if (cur && cur.route === 'pages/login/login') {
    return
  }
  if (redirectingLogin) {
    return
  }
  redirectingLogin = true
  config.clearToken()
  wx.setStorageSync('dbk_login_msg', msg || '登录已过期，请重新登录')
  wx.reLaunch({
    url: '/pages/login/login',
    complete: function () { redirectingLogin = false }
  })
}

function clearToken() {
  config.clearToken()
}

function saveAuth(res) {
  config.saveAuth(res)
}

function rawRequest(opts) {
  const { path, method, data, header, timeout } = opts
  return new Promise((resolve, reject) => {
    const base = opts.base || config.apiBase()
    if (!base) {
      return reject({ code: 'no_device', msg: '还没有绑定 NAS 设备' })
    }
    const headers = Object.assign({}, header || {})
    wx.request({
      url: base + path,
      method: method || 'GET',
      data: data,
      header: headers,
      timeout: timeout || TIMEOUT,
      success: function (res) {
        resolve(res)
      },
      fail: function (err) {
        reject({
          code: 'network',
          msg: '连不上服务器：' + ((err && err.errMsg) || '未知错误'),
          raw: err
        })
      }
    })
  })
}

function request(opts) {
  const path = opts.path
  const method = opts.method || 'GET'
  const auth = opts.auth === undefined ? true : opts.auth

  const header = { 'Content-Type': 'application/json' }
  if (auth) {
    const token = config.getToken()
    if (!token) {
      return Promise.reject({ code: 'unauthorized', msg: '未登录，请先登录' })
    }
    header.Authorization = 'Bearer ' + token
  }

  return rawRequest({
    path: path,
    method: method,
    data: opts.data,
    header: header,
    timeout: opts.timeout,
    base: opts.base
  }).then(function (res) {
    if (res.statusCode === 401 && auth) {
      goLogin('登录已过期，请重新登录')
      return Promise.reject({ code: 'need_login', msg: '登录已过期，请重新登录' })
    }
    const body = res.data
    if (res.statusCode >= 200 && res.statusCode < 300 && body && body.ok !== false) {
      return body
    }
    const msg = (body && (body.error || (body.data && body.data.hint))) || ('HTTP ' + res.statusCode)
    if (!opts.silent) {
      wx.showToast({ title: msg, icon: 'none' })
    }
    return Promise.reject({
      code: 'api',
      msg: msg,
      status: res.statusCode,
      body: body
    })
  })
}

function login(username, password) {
  return rawRequest({
    path: '/api/auth/login',
    method: 'POST',
    data: { username: username, password: password },
    header: { 'Content-Type': 'application/json' }
  }).then(function (res) {
    const body = res.data || {}
    if (res.statusCode === 200 && body.ok) {
      saveAuth(body)
      return body
    }
    throw {
      code: 'login',
      msg: body.error || '登录失败',
      status: res.statusCode
    }
  })
}

// 有 token 且没到期直接放行；否则要求回登录页（不做静默重登）
function ensureLogin() {
  const token = config.getToken()
  const expire = config.getExpire()
  if (token && (!expire || Date.now() < expire)) {
    return Promise.resolve(token)
  }
  config.clearToken()
  return Promise.reject({ code: 'need_login', msg: '请先登录' })
}

function logout() {
  const token = config.getToken()
  const dev = config.getActive()
  clearToken()
  if (!token) {
    return Promise.resolve()
  }
  return rawRequest({
    path: '/api/auth/logout',
    method: 'POST',
    header: { Authorization: 'Bearer ' + token },
    base: dev ? config.apiBase(dev) : ''
  }).catch(function () {})
}

module.exports = {
  request: request,
  rawRequest: rawRequest,
  login: login,
  ensureLogin: ensureLogin,
  logout: logout,
  saveAuth: saveAuth,
  clearToken: clearToken,
  doRelogin: function () { return Promise.reject({ code: 'need_login', msg: '请先登录' }) }
}
