// NAS 直连配置（1.18.0）
// - 只保留直连模式：小程序直接访问用户自己的 NAS 地址。
// - 一个微信可保存多台 NAS；每台独立保存 token / 记住的账号密码。
// - 直连域名必须加进微信「request 合法域名」白名单，且 HTTPS 证书、域名、端口要完全一致。

const DEFAULT_BASE = 'https://your-nas.example.com:5556'

const DEVICES_KEY = 'dbk_devices'
const ACTIVE_KEY = 'dbk_active_device'

function encKey(id) {
  return encodeURIComponent(String(id || 'none'))
}

// 统一地址：必须 https（本机调试允许 http://127.0.0.1 / localhost），
// 去掉末尾 /，去掉路径、查询和 hash，只保留 scheme + host + port。
function normalizeBase(v) {
  let s = String(v || '').trim()
  if (!s) {
    return ''
  }
  if (!/^https?:\/\//i.test(s)) {
    s = 'https://' + s
  }
  const m = s.match(/^(https?:\/\/[^\/?#]+)(?:[\/?#].*)?$/i)
  if (!m) {
    return ''
  }
  return m[1].replace(/\/+$/, '')
}

function validateBase(v, allowHttpLocal) {
  let raw = String(v || '').trim()
  if (!raw) {
    return { ok: false, error: '请填写服务器地址' }
  }
  let autoHttps = false
  if (!/^https?:\/\//i.test(raw)) {
    raw = 'https://' + raw
    autoHttps = true
  }
  const base = normalizeBase(raw)
  if (!base) {
    return { ok: false, error: '地址格式不对' }
  }
  if (base.indexOf('?') >= 0 || base.indexOf('#') >= 0) {
    return { ok: false, error: '地址不能带 ? 或 #' }
  }
  const lower = base.toLowerCase()
  const isLocal = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(lower)
  if (lower.indexOf('http://') === 0 && !isLocal) {
    return { ok: false, error: '正式环境必须用 https://，不能用 http://' }
  }
  if (lower.indexOf('https://') !== 0 && !isLocal) {
    return { ok: false, error: '地址必须以 https:// 开头' }
  }
  if (!allowHttpLocal && isLocal && lower.indexOf('http://') === 0) {
    return { ok: true, base: base, warning: 'http://127.0.0.1 只适合开发者工具调试，真机连不上' }
  }
  return { ok: true, base: base, warning: autoHttps ? '已自动补全 https://' : '' }
}

function hasPort(url) {
  return /:\d+(\/|$)/.test(String(url || '').replace(/^https?:\/\//, ''))
}

function hostOf(base) {
  const m = String(base || '').match(/^https?:\/\/([^\/?#]+)/i)
  return m ? m[1] : String(base || '')
}

// 把旧版误存成 443 网关地址的直连地址纠正到 NAS 后端端口
function fixLegacyBase(base) {
  const b = normalizeBase(base)
  if (b === 'https://your-nas.example.com') {
    return DEFAULT_BASE
  }
  return b
}

// 旧版网关设备没有 NAS 地址，无法继续使用；把它们迁成默认 NAS 直连设备，
// 并尽量把原来那台设备的 token / 账号密码带过来。
function migrateGatewayDevices(list) {
  const gateways = list.filter(function (d) { return d && d.mode === 'gateway' })
  const directs = list.filter(function (d) { return d && d.mode === 'direct' && d.base })
  if (!gateways.length) {
    return list
  }
  if (!directs.length) {
    const old = gateways[0]
    const dev = makeDirect(DEFAULT_BASE, hostOf(DEFAULT_BASE))
    // 迁移保存在旧网关设备 id 下的登录态，迁移失败也不影响重新登录
    try {
      const kinds = ['t', 'e', 'u', 'p', 'o']
      for (let i = 0; i < kinds.length; i++) {
        const from = 'dbk_' + kinds[i] + '_' + encKey(old.id)
        const to = 'dbk_' + kinds[i] + '_' + encKey(dev.id)
        const val = wx.getStorageSync(from)
        if (val) {
          wx.setStorageSync(to, val)
        }
      }
    } catch (e) { /* 存储异常时忽略，用户重新登录即可 */ }
    directs.push(dev)
  }
  const merged = directs
  saveDevices(merged)
  const activeId = getActiveId()
  const stillThere = merged.some(function (d) { return d.id === activeId })
  if (!stillThere && merged.length) {
    setActive(merged[0].id)
  }
  return merged
}

function getDevices() {
  let list = wx.getStorageSync(DEVICES_KEY)
  if (!Array.isArray(list)) {
    list = []
    // 兼容更早版本：把 dbk_base + 全局 token/账号密码迁成一台直连设备
    const legacy = fixLegacyBase(wx.getStorageSync('dbk_base') || '')
    if (legacy) {
      const dev = makeDirect(legacy, hostOf(legacy))
      const token = wx.getStorageSync('dbk_token')
      const expire = Number(wx.getStorageSync('dbk_expire') || 0)
      if (token) {
        wx.setStorageSync('dbk_t_' + encKey(dev.id), token)
        wx.setStorageSync('dbk_e_' + encKey(dev.id), expire)
      }
      const u = wx.getStorageSync('dbk_user') || ''
      const p = wx.getStorageSync('dbk_pwd') || ''
      if (u) {
        wx.setStorageSync('dbk_u_' + encKey(dev.id), u)
      }
      if (p) {
        wx.setStorageSync('dbk_p_' + encKey(dev.id), p)
      }
      list.push(dev)
      wx.setStorageSync(DEVICES_KEY, list)
      wx.setStorageSync(ACTIVE_KEY, dev.id)
    }
  }
  return migrateGatewayDevices(list)
}

function saveDevices(list) {
  wx.setStorageSync(DEVICES_KEY, Array.isArray(list) ? list : [])
}

function getActiveId() {
  return String(wx.getStorageSync(ACTIVE_KEY) || '')
}

function setActive(id) {
  wx.setStorageSync(ACTIVE_KEY, String(id || ''))
  return getActive()
}

function getActive() {
  const list = getDevices()
  if (!list.length) {
    return null
  }
  const id = getActiveId()
  let hit = null
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === id) {
      hit = list[i]
      break
    }
  }
  if (!hit) {
    hit = list[0]
    wx.setStorageSync(ACTIVE_KEY, hit.id)
  }
  return hit
}

function upsertDevice(dev, makeActive) {
  if (!dev || !dev.id) {
    return null
  }
  const list = getDevices().filter(function (x) { return x.id !== dev.id })
  list.push(dev)
  saveDevices(list)
  if (makeActive) {
    setActive(dev.id)
  }
  return dev
}

function removeDevice(id) {
  const list = getDevices().filter(function (x) { return x.id !== id })
  saveDevices(list)
  if (getActiveId() === id) {
    wx.removeStorageSync(ACTIVE_KEY)
  }
  // 删除设备时把令牌、账号、密码、openid 一起清掉，
  // 否则旧地址的登录信息会一直留在本地存储里。
  const fake = { id: id }
  ;['t', 'e', 'u', 'p', 'o'].forEach(function (kind) {
    wx.removeStorageSync(tokenKey(fake, kind))
  })
  return list
}

function makeDirect(base, name) {
  const b = normalizeBase(base)
  return {
    id: 'direct:' + b,
    mode: 'direct',
    name: name || hostOf(b) || '直连 NAS',
    base: b,
    created_at: Date.now()
  }
}

function apiBase(dev) {
  const d = dev || getActive()
  if (!d) {
    return ''
  }
  return normalizeBase(d.base)
}

function getBaseUrl() {
  return apiBase(getActive()) || ''
}

// 兼容旧接口：直接写直连地址，并把当前设备切过去
function setBaseUrl(v) {
  const n = normalizeBase(v)
  const target = n ? makeDirect(n, hostOf(n)) : makeDirect(DEFAULT_BASE, hostOf(DEFAULT_BASE))
  // 当前就是一台直连设备时，改地址等于改这台设备：
  // 先把它连同旧令牌/账号一起移除，避免设备列表里堆一串看不见的旧地址。
  const cur = getActive()
  if (cur && cur.mode === 'direct') {
    removeDevice(cur.id)
  }
  upsertDevice(target, true)
  return n || DEFAULT_BASE
}

// ---------- 每台设备独立的 token / 账号 ----------
function tokenKey(dev, kind) {
  return 'dbk_' + kind + '_' + encKey(dev && dev.id)
}

function saveAuth(res, dev) {
  const d = dev || getActive()
  if (!d) {
    return
  }
  wx.setStorageSync(tokenKey(d, 't'), (res && res.token) || '')
  wx.setStorageSync(tokenKey(d, 'e'), Number((res && res.expire_ts) || 0) * 1000)
  if (res && res.username) {
    const list = getDevices().map(function (x) {
      if (x.id === d.id) {
        x.username = res.username
        x.name = x.name || res.username
      }
      return x
    })
    saveDevices(list)
  }
}

function getToken(dev) {
  const d = dev || getActive()
  if (!d) {
    return ''
  }
  return String(wx.getStorageSync(tokenKey(d, 't')) || '')
}

function getExpire(dev) {
  const d = dev || getActive()
  if (!d) {
    return 0
  }
  return Number(wx.getStorageSync(tokenKey(d, 'e')) || 0)
}

function clearToken(dev) {
  const d = dev || getActive()
  if (!d) {
    return
  }
  wx.removeStorageSync(tokenKey(d, 't'))
  wx.removeStorageSync(tokenKey(d, 'e'))
}

function setCredentials(dev, username, password, remember) {
  const d = dev || getActive()
  if (!d) {
    return
  }
  const oldUser = String(wx.getStorageSync(tokenKey(d, 'u')) || '')
  if (oldUser && oldUser !== String(username || '')) {
    // 换账号了：旧账号的 openid 不能继续用，避免把通知推给上一个微信号
    wx.removeStorageSync(tokenKey(d, 'o'))
  }
  wx.setStorageSync(tokenKey(d, 'u'), String(username || ''))
  // 只记账号，不再把明文密码写进微信本地存储。
  // 免登录靠服务端 30 天令牌；旧版本留下的 dbk_p_ 这里一并清掉。
  wx.removeStorageSync(tokenKey(d, 'p'))
  const list = getDevices().map(function (x) {
    if (x.id === d.id) {
      x.remember = !!remember
    }
    return x
  })
  saveDevices(list)
}

function getCredentials(dev) {
  const d = dev || getActive()
  if (!d) {
    return { username: '', password: '' }
  }
  // 兼容旧版：读到明文密码就立即删掉，不再回填登录框。
  wx.removeStorageSync(tokenKey(d, 'p'))
  return {
    username: String(wx.getStorageSync(tokenKey(d, 'u')) || ''),
    password: ''
  }
}

function clearCredentials(dev) {
  const d = dev || getActive()
  if (!d) {
    return
  }
  // 退出登录时 token 由 req.logout 清；这里只清微信 openid。
  // 勾了「记住账号」就保留用户名；密码从不落盘。
  const keep = !!d.remember
  wx.removeStorageSync(tokenKey(d, 'o'))
  wx.removeStorageSync(tokenKey(d, 'p'))
  if (!keep) {
    wx.removeStorageSync(tokenKey(d, 'u'))
  }
  // 兼容旧版本的全局缓存，避免切换账号后继续用上一个微信号
  wx.removeStorageSync('dbk_openid')
}

module.exports = {
  DEFAULT_BASE,
  normalizeBase,
  validateBase,
  hasPort,
  hostOf,
  getDevices,
  saveDevices,
  getActiveId,
  setActive,
  getActive,
  upsertDevice,
  removeDevice,
  makeDirect,
  apiBase,
  getBaseUrl,
  setBaseUrl,
  saveAuth,
  getToken,
  getExpire,
  clearToken,
  setCredentials,
  getCredentials,
  clearCredentials,
}
