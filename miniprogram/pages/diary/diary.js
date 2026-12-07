const api = require('../../utils/api')
const dU = require('../../utils/date')
const fmt = require('../../utils/fmt')
const req = require('../../utils/request')
const lunar = require('../../utils/lunar')
const holiday = require('../../utils/holiday')

Page({
  data: {
    loading: true,
    loadError: '',
    needLogin: false,
    groups: [],
    total: 0,
    hasMore: false,
    loadingMore: false,
    countExact: false,

    // 显示范围：空串 = 全部；'2026' = 整年；'2026-12' = 某月
    scope: '',
    scopeLabel: '全部月份',
    years: [],
    yearLabels: [],
    yearIdx: 0,
    yearLabel: '全部年',
    months: [],
    monthLabels: ['全部月份', '1 月', '2 月', '3 月', '4 月', '5 月', '6 月',
      '7 月', '8 月', '9 月', '10 月', '11 月', '12 月'],
    monthIdx: 0,
    monthLabel: '全部月份',
    monthPick: [],          // 1~12 月的点选格子
    monthShow: false,       // 月份选择面板

    searchKey: '',
    searching: false,
    searchDone: false,
    searchList: [],

    sheetShow: false,
    sheetDate: '',
    sheetLabel: '',
    content: '',
    saved: '',
    chars: 0,
    editing: false,
    saving: false
  },

  onLoad() {
    /* 节假日「休 / 班」角标：ensure() 内部同步铺好本地兜底，首屏就能标；
       线上数据取回后只重建视图，不再重新拉日记（1.20.10 修：原来这里多调了一次 load，
       两次请求同时落在一个列表上，同一篇日记就被 concat 了两遍，60 篇其实是 30 篇） */
    holiday.ensure().then(() => {
      if (this.__loaded && this.__list && this.__list.length) {
        this.buildGroups(this.__list)
      }
    }).catch(() => {})
    this.buildYearPicker(new Date().getFullYear())
    this.buildMonthGrid()
    this.load()
  },

  // 1~12 月直接列成格子点选，不出波轮
  buildMonthGrid() {
    const rows = []
    for (let m = 1; m <= 12; m++) {
      rows.push({ month: m, label: m + ' 月' })
    }
    this.setData({ monthPick: rows })
  },

  openMonthPick() {
    this.setData({ monthShow: true })
  },

  closeMonthPick() {
    this.setData({ monthShow: false })
  },

  // 点某个月：0 = 全年；1~12 = 那个月
  pickMonth(e) {
    const mi = Number(e.currentTarget.dataset.month)
    const y = this.data.years[this.data.yearIdx] || new Date().getFullYear()
    this.setData({
      monthShow: false,
      monthIdx: mi,
      monthLabel: mi > 0 ? mi + ' 月' : '全年',
      searchDone: false,
      searchList: []
    })
    this.applyScope(y, mi)
  },

  onShow() {
    if (this.__loaded) {
      this.load()
    }
  },

  load() {
    const self = this
    // 重入保护：onLoad 与 onShow 可能连着触发，两个请求会往同一个列表里塞两遍
    if (this.__loading) {
      return Promise.resolve()
    }
    this.__loading = true
    this.__list = []
    this.__offset = 0
    this.__hasMore = true
    this.__countExact = false
    this.setData({
      loading: true,
      loadError: '',
      needLogin: false,
      loadingMore: false,
      hasMore: false,
      countExact: false,
      total: 0,
      groups: []
    })
    return req.ensureLogin().then(function () {
      return self.fetchPage()
    }).then(function (page) {
      self.__loading = false
      self.__loaded = true
      self.buildGroups(self.__list)
      self.syncYears()
      self.setData({
        loading: false,
        total: page.total,
        hasMore: self.__hasMore,
        countExact: self.__countExact,
        loadingMore: false
      })
    }).catch(function (e) {
      self.__loading = false
      self.__loaded = true
      const st = { loading: false, loadingMore: false }
      if (e && e.code === 'need_login') {
        st.needLogin = true
        st.loadError = '还没有登录，先去「我的」登录一次'
      } else {
        st.loadError = (e && e.msg) || '连不上服务器'
      }
      self.setData(st)
    })
  },

  onReachBottom() {
    this.loadMore()
  },

  loadMore() {
    const self = this
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore || this.data.searchDone) {
      return
    }
    this.setData({ loadingMore: true })
    this.fetchPage().then(function (page) {
      self.buildGroups(self.__list)
      self.setData({
        loadingMore: false,
        total: page.total,
        hasMore: self.__hasMore,
        countExact: self.__countExact
      })
    }).catch(function (e) {
      self.setData({ loadingMore: false })
      wx.showToast({ title: (e && e.msg) || '加载失败', icon: 'none' })
    })
  },

  // 服务端回传的 years 到了：补全年份下拉，保持当前选中的年
  syncYears() {
    const ys = this.__years
    if (!ys || !ys.length) {
      return
    }
    const cur = this.data.years[this.data.yearIdx] || Number(this.data.scope.slice(0, 4)) || new Date().getFullYear()
    this.setData({ years: ys })
    this.buildYearPicker(cur)
  },

  // 年份下拉：有日记的年份 + 今年，倒序；单选年份就是整年
  buildYearPicker(curYear) {
    const ys = (this.data.years && this.data.years.length) ? this.data.years : []
    const list = ys.slice()
    if (list.indexOf(curYear) < 0) {
      list.push(curYear)
    }
    list.sort(function (a, b) { return b - a })
    this.setData({
      years: list,
      yearLabels: list.map(function (y) { return y + ' 年' }),
      yearIdx: Math.max(0, list.indexOf(curYear)),
      yearLabel: curYear + ' 年'
    })
  },

  // 每次只取一页（默认 60 篇），上滑再取下一页；不再一次性拉全部
  fetchPage() {
    const self = this
    const scope = this.data.scope
    const step = 60
    const opt = { limit: step, offset: this.__offset }
    if (scope) {
      opt.year = Number(scope.slice(0, 4))
      if (scope.length > 4) {
        opt.month = Number(scope.slice(5, 7))
      }
    }
    return api.diaryList(opt).then(function (res) {
      if (res.years && res.years.length) {
        self.__years = res.years
      }
      const list = res.list || []
      self.__list = (self.__list || []).concat(list)
      self.__offset = (self.__offset || 0) + list.length
      self.__hasMore = list.length === step
      self.__countExact = typeof res.total === 'number'
      return { total: self.__countExact ? res.total : self.__list.length }
    })
  },
  // 年份：只选年 → 整年；已选过月份则保留那个月
  onYearChange(e) {
    const idx = Number(e.detail.value)
    const y = this.data.years[idx]
    if (!y) {
      return
    }
    const mi = this.data.monthIdx
    this.setData({
      yearIdx: idx,
      yearLabel: y + ' 年',
      searchDone: false,
      searchList: []
    })
    this.applyScope(y, mi)
  },

  // 月份：0 = 该年全部；n = 该年 n 月
  onMonthChange(e) {
    const mi = Number(e.detail.value)
    const y = this.data.years[this.data.yearIdx] || new Date().getFullYear()
    this.setData({
      monthIdx: mi,
      monthLabel: this.data.monthLabels[mi],
      searchDone: false,
      searchList: []
    })
    this.applyScope(y, mi)
  },

  applyScope(y, mi) {
    let scope = String(y)
    let label = y + ' 年'
    if (mi > 0) {
      scope = y + '-' + (mi < 10 ? '0' : '') + mi
      label = y + ' 年 ' + mi + ' 月'
    }
    this.setData({ scope: scope, scopeLabel: label })
    this.load()
  },

  showAllMonths() {
    if (!this.data.scope) {
      return
    }
    const cur = new Date().getFullYear()
    this.buildYearPicker(cur)
    this.setData({
      scope: '',
      scopeLabel: '全部月份',
      monthIdx: 0,
      monthLabel: '全部月份',
      searchDone: false,
      searchList: []
    })
    this.load()
  },

  /* 一行日记的展示数据：大号日号 + 周几 + 农历 + 节日/休息/调休标注 */
  decorateRow(d) {
    const date = String(d.diary_date || '')
    const lr = lunar.lunarOf(date)
    const wk = dU.weekdayCN(date).replace('星期', '周')
    const isWeekend = (wk === '周六' || wk === '周日')
    const tag = holiday.tagOf(date)          // 'rest' | 'work' | ''
    const isWork = (tag === 'work')          // 调休上班
    const isRest = (tag === 'rest') || (isWeekend && !isWork)
    const fest = lunar.festivalOf(date) || ''
    return {
      date: date,
      dayNum: date.slice(8, 10),             // 只留「日」，月份已在分组标题里
      week: wk,
      lunar: lr ? '农历' + lr.text : '',
      fest: fest,
      isRest: isRest,
      isWork: isWork,
      text: fmt.clampText(d.preview || d.content, 60),
      chars: d.length || 0
    }
  },

  buildGroups(list) {
    const map = {}
    const order = []
    const seen = {}
    // 1.20.9：组内按日期倒序，不能信后端返回顺序（补记的旧日记会插到前面去）
    const rows = (list || []).slice().sort(function (a, b) {
      const x = String(a.diary_date || '')
      const y = String(b.diary_date || '')
      return x < y ? 1 : (x > y ? -1 : 0)
    })
    rows.forEach(function (d) {
      const key = String(d.diary_date || '').slice(0, 7)
      if (!key) return
      // 一天一篇：同一天重复进来的只留一条（并发请求叠过也会有这事）
      if (seen[String(d.diary_date)]) return
      seen[String(d.diary_date)] = 1
      if (!map[key]) {
        map[key] = []
        order.push(key)
      }
      map[key].push(this.decorateRow(d))
    }, this)
    order.sort()
    order.reverse()
    const groups = order.map(function (key) {
      return {
        key: key,
        title: key.slice(0, 4) + ' 年 ' + Number(key.slice(5, 7)) + ' 月',
        count: map[key].length,
        items: map[key]
      }
    })
    this.setData({ groups: groups })
  },

  // ---------- 搜索（搜全部日记） ----------
  onSearchInput(e) {
    this.setData({ searchKey: e.detail.value })
  },

  clearSearch() {
    this.__searchSeq = (this.__searchSeq || 0) + 1
    this.setData({ searchKey: '', searching: false, searchDone: false, searchList: [] })
  },

  doSearch() {
    const self = this
    const key = (this.data.searchKey || '').trim()
    if (!key) {
      wx.showToast({ title: '输入关键词或日期', icon: 'none' })
      return
    }
    if (this.data.searching) {
      return
    }
    const seq = (this.__searchSeq || 0) + 1
    this.__searchSeq = seq
    this.setData({ searching: true })
    api.diaryList({ q: key, limit: 100 }).then(function (res) {
      if (seq !== self.__searchSeq) {
        return
      }
      const list = (res.list || []).map(function (d) {
        const row = self.decorateRow(d)
        row.text = d.preview || fmt.clampText(d.content, 60)
        return row
      })
      self.setData({ searching: false, searchDone: true, searchList: list })
      if (!list.length) {
        wx.showToast({ title: '没搜到，换个词', icon: 'none' })
      }
    }).catch(function () {
      if (seq !== self.__searchSeq) {
        return
      }
      self.setData({ searching: false, searchDone: true, searchList: [] })
    })
  },

  // ---------- 点一条 → 编辑那天的日记 ----------
  tapItem(e) {
    const d = e.currentTarget.dataset.date
    if (!d) {
      return
    }
    const self = this
    const lr = lunar.lunarOf(d)
    this.setData({
      sheetShow: true,
      sheetDate: d,
      sheetLabel: d.slice(0, 4) + ' 年 ' + Number(d.slice(5, 7)) + ' 月 ' +
        Number(d.slice(8, 10)) + ' 日 · ' + dU.weekdayCN(d) + (lr ? ' · ' + (lunar.festivalOf(d) || '农历' + lr.text) : ''),
      content: '',
      saved: '',
      chars: 0,
      editing: false
    })
    api.diaryGet(d).then(function (res) {
      const body = res.data || {}
      if (self.data.sheetDate !== d) {
        return
      }
      const text = body.content || ''
      self.setData({ content: text, saved: text, chars: text.length, editing: !text.trim() })
    }).catch(function () {})
  },

  editDiary() {
    this.setData({ editing: true })
  },

  cancelEdit() {
    const saved = this.data.saved || ''
    this.setData({ editing: false, content: saved, chars: saved.length })
  },

  closeSheet() {
    this.setData({ sheetShow: false })
  },

  stopTouch() {},

  onInput(e) {
    const v = e.detail.value || ''
    this.setData({ content: v, chars: v.length })
  },

  saveDiary() {
    const self = this
    const d = this.data.sheetDate
    if (!d || this.data.saving) {
      return
    }
    if (!(this.data.content || '').trim()) {
      wx.showToast({ title: '写点什么再保存', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    api.diarySave(d, this.data.content).then(function () {
      const saved = self.data.content
      self.setData({ saving: false, sheetShow: false, saved: saved, editing: false })
      wx.showToast({ title: '日记已保存', icon: 'success' })
      self.load()
    }).catch(function (e) {
      self.setData({ saving: false })
      wx.showToast({ title: (e && e.msg) || '保存失败', icon: 'none' })
    })
  },

  deleteDiary() {
    const self = this
    const d = this.data.sheetDate
    if (!d) {
      return
    }
    wx.showModal({
      title: '清空这篇日记？',
      content: d + ' 的正文会删掉',
      success: function (r) {
        if (!r.confirm) {
          return
        }
        api.diaryDelete(d).then(function () {
          self.setData({ sheetShow: false, content: '', saved: '', chars: 0, editing: false })
          wx.showToast({ title: '已清空', icon: 'success' })
          self.load()
        }).catch(function (e) {
          wx.showToast({ title: (e && e.msg) || '删除失败', icon: 'none' })
        })
      }
    })
  },

  // 去主页看这一天的账本：主页在下一层，直接返回即可
  goHome() {
    const d = this.data.sheetDate
    if (d) {
      wx.setStorageSync('dbk_goto_date', d)
    }
    this.setData({ sheetShow: false })
    const stack = getCurrentPages()
    if (stack.length > 1) {
      wx.navigateBack({ delta: 1 })
    } else {
      wx.reLaunch({ url: '/pages/home/home' })
    }
  },

  // 右边「写日记」：回主页直接打开今天的编辑框（主页在下一层，返回即可）
  writeToday() {
    wx.setStorageSync('dbk_goto_date', dU.todayStr())
    const stack = getCurrentPages()
    if (stack.length > 1) {
      wx.navigateBack({ delta: 1 })
    } else {
      wx.reLaunch({ url: '/pages/home/home' })
    }
  },

  goLogin() {
    wx.navigateTo({
      url: '/pages/mine/mine',
      fail: function () {
        wx.redirectTo({ url: '/pages/mine/mine' })
      }
    })
  }
})
