const api = require('../../../utils/api')
const req = require('../../../utils/request')
const lunar = require('../../../utils/lunar')

Page({
  data: {
    filter: 'all',
    filters: [
      { v: 'all', label: '全部' },
      { v: 'birthday', label: '生日' },
      { v: 'anniv', label: '纪念日' }
    ],
    allList: [],
    list: [],
    counts: { all: 0, birthday: 0, anniv: 0 },

    annivShow: false,
    annivId: 0,
    aName: '',
    aDate: '',
    aY: 0,
    aM: 0,
    aD: 0,
    years: [],
    months: [],
    days: [],
    datePreview: '',
    lunarPreview: '',
    aRepeat: 'solar',
    repeats: [
      { v: 'solar', label: '按公历' },
      { v: 'lunar', label: '按农历' },
      { v: 'both', label: '都提醒' }
    ],
    aAheads: [0],
    aheads: [
      { v: 0, label: '当天', on: true },
      { v: 1, label: '提前1天', on: false },
      { v: 2, label: '提前2天', on: false },
      { v: 3, label: '提前3天', on: false },
      { v: 5, label: '提前5天', on: false },
      { v: 7, label: '提前1周', on: false },
      { v: 15, label: '提前15天', on: false },
      { v: 30, label: '提前30天', on: false }
    ],
    aRemind: '10:00',
    aKind: 'birthday',
    aNote: '',
    aSaving: false,
    kinds: [
      { key: 'birthday', label: '生日' },
      { key: 'anniv', label: '纪念日' },
      { key: 'other', label: '其他' }
    ]
  },

  onLoad(options) {
    const kind = options && options.kind
    const filter = (kind === 'birthday' || kind === 'anniv') ? kind : 'all'
    this.setData({ filter: filter })
    this.setTitle(filter)
  },

  onShow() {
    const self = this
    req.ensureLogin().then(function () {
      self.loadAnniv()
    }).catch(function (e) {
      if (e && e.code === 'need_login') {
        wx.reLaunch({ url: '/pages/login/login' })
      }
    })
  },

  setTitle(filter) {
    const t = filter === 'birthday' ? '生日设置' : (filter === 'anniv' ? '纪念日设置' : '生日与纪念日')
    wx.setNavigationBarTitle({ title: t })
  },

  setFilter(e) {
    const v = e.currentTarget.dataset.v
    if (v !== 'all' && v !== 'birthday' && v !== 'anniv') return
    this.setData({ filter: v })
    this.setTitle(v)
    this.applyFilter()
  },

  applyFilter() {
    const all = this.data.allList || []
    const f = this.data.filter
    let list = all
    if (f === 'birthday' || f === 'anniv') {
      list = all.filter(function (it) { return it.kind === f })
    }
    const counts = { all: all.length, birthday: 0, anniv: 0 }
    all.forEach(function (it) {
      if (it.kind === 'birthday') counts.birthday++
      if (it.kind === 'anniv') counts.anniv++
    })
    // 设置页按剩余天数从少到多；没有下次日期的放最后。
    list = list.slice().sort(function (a, b) {
      const da = a.daysLeft >= 0 ? a.daysLeft : 99999
      const db = b.daysLeft >= 0 ? b.daysLeft : 99999
      if (da !== db) return da - db
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh')
    })
    this.setData({ list: list, counts: counts })
  },

  loadAnniv() {
    const self = this
    api.annivList(365).then(function (res) {
      const d = res.data || {}
      const today = new Date()
      const list = (d.list || []).map(function (it) {
        const solarYear = Number(it.solarYear || 0)
        const age = it.kind === 'birthday' && solarYear > 1900
          ? (today.getFullYear() - solarYear) : 0
        return {
          id: it.id,
          name: it.name,
          kind: it.kind,
          solarDate: it.solarDate || it.date || '',
          repeat: it.repeat || 'solar',
          repeatText: it.repeat === 'lunar' ? '按农历' : (it.repeat === 'both' ? '公历+农历' : '按公历'),
          remindTime: it.remindTime || '10:00',
          remindAheads: (it.remindAheads && it.remindAheads.length) ? it.remindAheads.slice() : [Number(it.remindAhead || 0)],
          aheadText: it.aheadText || '',
          kindText: it.kind === 'birthday' ? '生日' : (it.kind === 'anniv' ? '纪念日' : '其他'),
          dateText: it.dateText || String(it.solarDate || ''),
          nextText: it.nextText || '',
          daysLeft: it.daysLeft,
          leftText: it.daysLeft === 0 ? '今天' : (it.daysLeft > 0 ? '还有 ' + it.daysLeft + ' 天' : ''),
          ageText: age > 0 ? age + ' 岁' : '',
          note: it.note || ''
        }
      })
      self.setData({ allList: list })
      self.applyFilter()
    }).catch(function (e) {
      wx.showToast({ title: (e && e.msg) || '纪念日加载失败', icon: 'none' })
    })
  },

  pad2(n) {
    return (n < 10 ? '0' : '') + n
  },

  // 三列：公历年 / 月 / 日，每一列后面跟着这一天的真实农历
  buildCols(y, m, d) {
    const pad = this.pad2
    const dim = new Date(y, m, 0).getDate()
    const dd = Math.min(Math.max(1, d || 1), dim)
    const years = []
    for (let yy = 1900; yy <= 2099; yy++) {
      let l = null
      if (m <= 2) {
        const dm = Math.min(dd, new Date(yy, m, 0).getDate())
        l = lunar.lunarOf(yy + '-' + pad(m) + '-' + pad(dm))
      }
      years.push(yy + '年·' + this.ganzhi(l ? l.y : yy).replace('年', ''))
    }
    const months = []
    for (let mm = 1; mm <= 12; mm++) {
      const dm = Math.min(dd, new Date(y, mm, 0).getDate())
      const l = lunar.lunarOf(y + '-' + pad(mm) + '-' + pad(dm))
      months.push(mm + '月·' + (l ? (l.isLeap ? '闰' : '') + l.monthName : ''))
    }
    const days = []
    for (let i = 1; i <= dim; i++) {
      const l = lunar.lunarOf(y + '-' + pad(m) + '-' + pad(i))
      days.push(i + '日·' + (l ? l.dayName : ''))
    }
    return { years: years, months: months, days: days }
  },

  ganzhi(lunarYear) {
    const GAN = '甲乙丙丁戊己庚辛壬癸'
    const ZHI = '子丑寅卯辰巳午未申酉戌亥'
    const n = Number(lunarYear) - 4
    if (!(n >= 0)) return ''
    return GAN.charAt(n % 10) + ZHI.charAt(n % 12) + '年'
  },

  syncDate(y, m, d) {
    const dateStr = y + '-' + this.pad2(m) + '-' + this.pad2(d)
    const l = lunar.lunarOf(dateStr)
    this.setData({
      aY: y - 1900,
      aM: m - 1,
      aD: d - 1,
      aDate: dateStr,
      datePreview: y + '年' + m + '月' + d + '日',
      lunarPreview: l ? '农历 ' + this.ganzhi(l.y) + ' ' + l.text : ''
    })
  },

  addAnniv() {
    const t = new Date()
    const y = t.getFullYear()
    const m = t.getMonth() + 1
    const d = t.getDate()
    const cols = this.buildCols(y, m, d)
    const aheads = this.data.aheads.map(function (x) {
      return { v: x.v, label: x.label, on: x.v === 0 }
    })
    this.setData({
      annivShow: true,
      annivId: 0,
      aName: '',
      aKind: this.data.filter === 'anniv' ? 'anniv' : 'birthday',
      aNote: '',
      aRepeat: 'solar',
      aAheads: [0],
      aheads: aheads,
      aRemind: '10:00',
      years: cols.years,
      months: cols.months,
      days: cols.days
    })
    this.syncDate(y, m, d)
  },

  editAnniv(e) {
    const id = Number(e.currentTarget.dataset.id)
    const it = this.data.allList.find(function (x) { return x.id === id })
    if (!it) return
    let y = 0
    let m = 0
    let d = 0
    const p = String(it.solarDate || '').split('-')
    if (p.length === 3 && p[0]) {
      y = Number(p[0])
      m = Number(p[1])
      d = Number(p[2])
    }
    if (!y || !m || !d) {
      const t = new Date()
      y = t.getFullYear()
      m = t.getMonth() + 1
      d = t.getDate()
    }
    const cols = this.buildCols(y, m, d)
    const selected = (it.remindAheads && it.remindAheads.length) ? it.remindAheads : [Number(it.remindAhead || 0)]
    const aheads = this.data.aheads.map(function (x) {
      return { v: x.v, label: x.label, on: selected.indexOf(Number(x.v)) >= 0 }
    })
    this.setData({
      annivShow: true,
      annivId: id,
      aName: it.name,
      aKind: it.kind,
      aNote: it.note,
      aRepeat: (it.repeat === 'lunar' || it.repeat === 'both') ? it.repeat : 'solar',
      aAheads: selected,
      aheads: aheads,
      aRemind: it.remindTime || '10:00',
      years: cols.years,
      months: cols.months,
      days: cols.days
    })
    this.syncDate(y, m, d)
  },

  closeAnniv() {
    this.setData({ annivShow: false })
  },

  stopTouch() {},

  onAName(e) {
    this.setData({ aName: e.detail.value })
  },

  onDateColumn(e) {
    const col = Number(e.detail.column)
    let y = 1900 + this.data.aY
    let m = this.data.aM + 1
    let d = this.data.aD + 1
    if (col === 0) {
      y = 1900 + Number(e.detail.value)
    } else if (col === 1) {
      m = Number(e.detail.value) + 1
    } else if (col === 2) {
      d = Number(e.detail.value) + 1
    } else {
      return
    }
    d = Math.min(Math.max(1, d), new Date(y, m, 0).getDate())
    const cols = this.buildCols(y, m, d)
    this.setData({ years: cols.years, months: cols.months, days: cols.days })
    this.syncDate(y, m, d)
  },

  onDateChange(e) {
    const v = e.detail.value || []
    const y = 1900 + Number(v[0] || 0)
    const m = Number(v[1] || 0) + 1
    const max = new Date(y, m, 0).getDate()
    const d = Math.min(Number(v[2] || 0) + 1, max)
    const cols = this.buildCols(y, m, d)
    this.setData({ years: cols.years, months: cols.months, days: cols.days })
    this.syncDate(y, m, d)
  },

  pickAhead(e) {
    const v = Number(e.currentTarget.dataset.v)
    if (!(v >= 0)) return
    const aheads = this.data.aheads.map(function (x) { return { v: x.v, label: x.label, on: x.on } })
    const hit = aheads.find(function (x) { return x.v === v })
    if (!hit) return
    if (hit.on) {
      if (aheads.filter(function (x) { return x.on }).length <= 1) {
        wx.showToast({ title: '至少保留一个提醒档位', icon: 'none' })
        return
      }
      hit.on = false
    } else {
      hit.on = true
    }
    const selected = aheads.filter(function (x) { return x.on }).map(function (x) { return x.v })
    this.setData({ aheads: aheads, aAheads: selected })
  },

  pickRepeat(e) {
    const v = e.currentTarget.dataset.v
    if (v === 'solar' || v === 'lunar' || v === 'both') {
      this.setData({ aRepeat: v })
    }
  },

  onRemindChange(e) {
    this.setData({ aRemind: e.detail.value || '10:00' })
  },

  onANote(e) {
    this.setData({ aNote: e.detail.value })
  },

  pickKind(e) {
    this.setData({ aKind: e.currentTarget.dataset.kind })
  },

  saveAnniv() {
    const self = this
    const name = (this.data.aName || '').trim()
    if (!name) {
      wx.showToast({ title: '填个名字', icon: 'none' })
      return
    }
    if (this.data.aSaving) return
    const selected = (this.data.aAheads || []).map(function (n) { return Number(n) })
    const payload = {
      name: name,
      date: this.data.aDate,
      repeat: this.data.aRepeat,
      remind_aheads: selected.length ? selected : [0],
      remind_time: this.data.aRemind || '10:00',
      kind: this.data.aKind,
      note: this.data.aNote || ''
    }
    this.setData({ aSaving: true })
    const done = this.data.annivId
      ? api.annivUpdate(this.data.annivId, payload)
      : api.annivSave(payload)
    done.then(function () {
      self.setData({ aSaving: false, annivShow: false })
      wx.showToast({ title: '已保存', icon: 'success' })
      self.loadAnniv()
    }).catch(function (e) {
      self.setData({ aSaving: false })
      wx.showToast({ title: (e && e.msg) || '保存失败', icon: 'none' })
    })
  },

  deleteAnniv(e) {
    const self = this
    const id = Number(e.currentTarget.dataset.id)
    const it = this.data.allList.find(function (x) { return x.id === id })
    wx.showModal({
      title: '删掉「' + (it ? it.name : '') + '」？',
      content: '删掉后主页和通知里都不再提醒。',
      confirmText: '删除',
      confirmColor: '#e5533d',
      success: function (r) {
        if (!r.confirm) return
        api.annivDelete(id).then(function () {
          wx.showToast({ title: '已删除', icon: 'success' })
          self.setData({ annivShow: false })
          self.loadAnniv()
        }).catch(function (err) {
          wx.showToast({ title: (err && err.msg) || '删除失败', icon: 'none' })
        })
      }
    })
  }
})
