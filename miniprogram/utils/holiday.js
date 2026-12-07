// 法定节假日「休 / 班」角标数据。
// 1) 内置 2026 年兜底（国办发明电〔2025〕7 号），离线可用；
// 2) 启动时向 NAS 后端要 /api/holiday —— 后端已落地自动同步（每 6 小时刷一次，缓存落盘），
//    这里只负责取回来按年整年覆盖内置表；
// 3) 取到后写本地缓存，之后断网也按上次数据渲染，不会变空。
const req = require('./request')
const config = require('./config')

// { 年: { rest: [[起, 止], …], work: ['YYYY-MM-DD', …] } }
const BUILTIN = {
  2026: {
    rest: [
      ['2026-01-01', '2026-01-03'], // 元旦
      ['2026-02-15', '2026-02-23'], // 春节
      ['2026-04-04', '2026-04-06'], // 清明
      ['2026-05-01', '2026-05-05'], // 劳动节
      ['2026-06-19', '2026-06-21'], // 端午
      ['2026-09-25', '2026-09-27'], // 中秋
      ['2026-10-01', '2026-10-07']  // 国庆
    ],
    work: ['2026-01-04', '2026-02-14', '2026-02-28', '2026-05-09', '2026-09-20', '2026-10-10']
  }
}

const TAGS_KEY = 'dbk_holiday_tags'
const META_KEY = 'dbk_holiday_meta'

let TAGS = null
let META = { updated_at: 0, source: '', years: [] }

function toKey(y, m, d) {
  return y + '-' + (m < 10 ? '0' + m : m) + '-' + (d < 10 ? '0' + d : d)
}

// 规则表 → { 'YYYY-MM-DD': 'rest' | 'work' }
function expand(rules) {
  const map = {}
  Object.keys(rules || {}).forEach(function (y) {
    const r = rules[y] || {}
    ;(r.rest || []).forEach(function (pair) {
      const a = String(pair[0]).split('-')
      const b = String(pair[1]).split('-')
      const dt = new Date(Number(a[0]), Number(a[1]) - 1, Number(a[2]))
      const end = new Date(Number(b[0]), Number(b[1]) - 1, Number(b[2]))
      let guard = 0
      while (dt <= end && guard < 400) {
        map[toKey(dt.getFullYear(), dt.getMonth() + 1, dt.getDate())] = 'rest'
        dt.setDate(dt.getDate() + 1)
        guard++
      }
    })
    ;(r.work || []).forEach(function (d) {
      map[String(d)] = 'work'
    })
  })
  return map
}

// 后端 years 数据 → 规则表；有数据的年份整年覆盖内置
function rulesFromYears(years) {
  const rules = {}
  Object.keys(BUILTIN).forEach(function (y) {
    rules[y] = BUILTIN[y]
  })
  Object.keys(years || {}).forEach(function (y) {
    const days = ((years[y] || {}).days) || []
    if (!days.length) {
      return
    }
    const rest = []
    const work = []
    days.forEach(function (d) {
      if (!d || !d.date) {
        return
      }
      if (d.isOffDay) {
        rest.push([d.date, d.date])
      } else {
        work.push(d.date)
      }
    })
    rules[y] = { rest: rest, work: work }
  })
  return rules
}

function applyYears(years, meta) {
  TAGS = expand(rulesFromYears(years))
  META = {
    updated_at: Number((meta && meta.updated_at) || Date.now() / 1000),
    source: (meta && meta.source) || 'local',
    years: Object.keys(years || {}).filter(function (y) {
      return ((years[y] || {}).days || []).length > 0
    })
  }
  try {
    wx.setStorageSync(TAGS_KEY, TAGS)
    wx.setStorageSync(META_KEY, META)
  } catch (e) {}
}

function tagOf(dateStr) {
  if (!TAGS) {
    TAGS = expand(BUILTIN)
  }
  return TAGS[dateStr] || ''
}

// 只读后端缓存（GET /api/holiday），失败静默
function pull(force) {
  const token = config.getToken()
  const path = force ? '/api/holiday/refresh' : '/api/holiday'
  return req.rawRequest({
    path: path,
    method: force ? 'POST' : 'GET',
    data: force ? {} : undefined,
    header: token
      ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
      : { 'Content-Type': 'application/json' },
    timeout: 25000
  }).then(function (res) {
    const body = res.data || {}
    if (res.statusCode !== 200 || !body.ok) {
      throw new Error('holiday api ' + res.statusCode)
    }
    const data = body.data || {}
    const years = data.years || (body.snapshot && body.snapshot.years) || {}
    if (!Object.keys(years).length) {
      throw new Error('empty')
    }
    applyYears(years, data)
    return META
  })
}

// 进页面调一次：先用缓存/内置兜底立即可渲染，再静默拉线上覆盖
function ensure() {
  if (!TAGS) {
    const cached = wx.getStorageSync(TAGS_KEY)
    if (cached && Object.keys(cached).length) {
      TAGS = cached
      META = wx.getStorageSync(META_KEY) || META
    } else {
      TAGS = expand(BUILTIN)
      META = { updated_at: 0, source: 'builtin', years: ['2026'] }
    }
  }
  return pull(false).catch(function () {
    return META
  })
}

module.exports = {
  BUILTIN: BUILTIN,
  ensure: ensure,
  pull: pull,
  tagOf: tagOf,
  meta: function () {
    return META
  }
}

