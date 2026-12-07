const api = require('../../utils/api')
const dU = require('../../utils/date')
const fmt = require('../../utils/fmt')
const req = require('../../utils/request')

// 每页 30 条：滚到距底 300px 就提前取下一页，只往 groups 里追加，不整表重绘
const PAGE = 30

// 老后端没有分类接口时的兜底，别让分类区空着
const CAT_FALLBACK = {
  expense: ['餐饮', '买菜', '交通', '购物', '居住', '水电燃气', '通讯', '医疗', '教育', '娱乐', '人情', '孩子', '其他'],
  income: ['工资', '奖金', '兼职', '理财收益', '报销', '红包', '其他']
}

function dateHead(s) {
  const d = dU.parseDate(s)
  return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'
}

// 把一批流水按日期并成「分日分组」，同一天只出现一个日期头
function mergeInto(groups, list) {
  const out = groups || []
  ;(list || []).forEach(function (r) {
    let g = out.length ? out[out.length - 1] : null
    if (!g || g.date !== r.record_date) {
      g = {
        date: r.record_date,
        dateText: dateHead(r.record_date),
        week: dU.weekdayCN(r.record_date),
        rows: [],
        inc: 0,
        exp: 0,
        incText: '',
        expText: ''
      }
      out.push(g)
    }
    const amt = Number(r.amount || 0)
    if (r.type === 'income') {
      g.inc += amt
    } else {
      g.exp += amt
    }
    g.rows.push({
      id: r.id,
      date: r.record_date,
      category: r.category,
      remark: r.remark || '',
      book: r.book || '',
      type: r.type,
      icon: String(r.category || '其').slice(0, 1),
      time: (r.create_time || '').slice(11, 16),
      amountText: fmt.signedMoney(r.type, amt),
      amountClass: r.type === 'income' ? 'in' : 'ex'
    })
  })
  out.forEach(function (g) {
    g.incText = g.inc ? '收 ' + fmt.money(g.inc) : ''
    g.expText = g.exp ? '支 ' + fmt.money(g.exp) : ''
  })
  return out
}

Page({
  data: {
    book: 'all',
    books: [],
    bookOptions: [],

    sum: { income: '0.00', expense: '0.00', balance: '0.00', balanceClass: '', count: 0 },
    years: [],
    showMore: false,   // 按年汇总：默认只看近五年，更早的折进「更多」
    moreCount: 0,
    openYear: 0,
    filterYear: 0,
    filterMonth: 0,

    detailTitle: '全部账目',
    detailSub: '',
    groups: [],
    hasMore: false,
    loadingMore: false,
    detailCount: 0,
    loadedCount: 0,

    keyword: '',
    searching: false,
    searchTotal: 0,
    searchGroups: [],

    loading: true,
    loadError: '',

    // 记账 / 编辑
    editorShow: false,
    editorStyle: '',
    kbHeight: 0,
    editorId: 0,
    editorType: 'expense',
    editorAmount: '',
    editorCategory: '餐饮',
    editorRemark: '',
    editorDate: '',
    editorBook: '',
    catList: { expense: [], income: [] },
    // 1.20.9：分类就地编辑
    catEdit: false,
    editCats: [],
    newCatName: '',
    dragIndex: -1,
    dropIndex: -1,
    dragDX: 0,
    dragDY: 0,
    gripPress: -1,
    editorCats: CAT_FALLBACK.expense.slice(),
    catMore: false,
    catExpand: false,
    catAddShow: false,
    catNewName: '',
    saving: false,

    // 查看态
    viewShow: false,
    viewItem: {},

    // 新建自定义账本
    bookNewShow: false,
    newBookName: '',
    newBookKeys: ''
  },

  onLoad(e) {
    this.setData({ editorDate: dU.todayStr() })
    // 主页「本月账目」会带 year/month 过来，直接落到那个月的明细
    const y = Number((e && e.year) || 0)
    const m = Number((e && e.month) || 0)
    if (y && m) {
      this.setData({ filterYear: y, filterMonth: m, openYear: y })
    }
    this.boot()
  },

  onShow() {
    // 从日历页记完账切回来、或改过分类：静默刷一遍，不闪「正在加载」
    if (this.__loaded) {
      this.refresh()
    }
    // 1.20.4：从分类管理页回来，重取分类（顺序 / 新旧项以服务端为准）
    if (this.__reloadCats) {
      this.__reloadCats = false
      this.loadCats()
    }
  },

  // 滚到底：还有下一页就接着取
  onReachBottom() {
    if (this.data.searching || !this.data.hasMore || this.data.loadingMore) {
      return
    }
    this.loadMore()
  },

  boot() {
    const self = this
    this.setData({ loading: true, loadError: '' })
    req.ensureLogin().then(function () {
      return self.loadCats().then(function () {
        return self.reload()
      })
    }).catch(function (e) {
      self.setData({ loading: false })
      if (e && e.code === 'need_login') {
        wx.navigateTo({ url: '/pages/login/login' })
      } else {
        self.setData({ loadError: (e && e.msg) || '加载失败' })
      }
    })
  },

  // 账本 + 统计 + 年矩阵 + 首屏明细；共 3 个请求（分类只取一次）
  reload() {
    const self = this
    const book = this.data.book === 'all' ? '' : this.data.book
    return Promise.all([
      api.bookList(),
      api.accountSummary({ book: book })
    ]).then(function (res) {
      const bookData = res[0].data || {}
      const sd = res[1].data || {}
      const books = [{ name: 'all', label: '综合', count: (bookData.all || {}).count || 0 }]
      const options = []
      ;(bookData.books || []).forEach(function (b) {
        books.push({ name: b.name, label: b.name, count: b.count })
        options.push({ name: b.name, label: b.name, builtin: !!b.builtin })
      })

      const st = sd.stats || {}
      const years = (sd.years || [])
      const ys = years.map(function (x) { return x.year })
      let openY = self.data.openYear
      if (!openY || ys.indexOf(openY) < 0) {
        openY = ys.length ? ys[0] : 0
      }

      self.__loaded = true
      self.__years = years
      self.setData({
        loading: false,
        books: books,
        bookOptions: options,
        sum: {
          income: fmt.money(st.income || 0),
          expense: fmt.money(st.expense || 0),
          balance: fmt.money(st.balance || 0),
          balanceClass: Number(st.balance || 0) < 0 ? 'neg' : '',
          count: st.count || 0
        },
        years: self.decorateYears(years, openY),
        moreCount: self.folds(years).count,
        openYear: openY
      })
      return self.loadFirstPage()
    }).catch(function (e) {
      self.setData({ loading: false })
      wx.showToast({ title: (e && e.msg) || '加载失败', icon: 'none' })
    })
  },

  // 静默刷新：不清空已有明细，避免页面闪一下
  refresh() {
    const self = this
    api.accountSummary({ book: this.data.book === 'all' ? '' : this.data.book }).then(function (res) {
      const sd = res.data || {}
      const st = sd.stats || {}
      const ys = (sd.years || []).map(function (x) { return x.year })
      let openY = self.data.openYear
      if (!openY || ys.indexOf(openY) < 0) {
        openY = ys.length ? ys[0] : 0
      }
      self.__years = sd.years || []
      self.setData({
        sum: {
          income: fmt.money(st.income || 0),
          expense: fmt.money(st.expense || 0),
          balance: fmt.money(st.balance || 0),
          balanceClass: Number(st.balance || 0) < 0 ? 'neg' : '',
          count: st.count || 0
        },
        years: self.decorateYears(sd.years || [], openY),
        moreCount: self.folds(sd.years || []).count
      })
      return self.loadFirstPage()
    }).catch(function () {})
  },

  // 近五年之外的年份折进「更多」（当前年份往前共 5 个自然年）
  folds(years) {
    const list = years || []
    const cut = new Date().getFullYear() - 4
    let recent = list.filter(function (y) { return Number(y.year) >= cut })
    if (!recent.length) {
      recent = list.slice(0, 5)
    }
    const keep = recent.map(function (y) { return y.year })
    const folded = list.filter(function (y) { return keep.indexOf(y.year) < 0 })
    return { keep: keep, count: folded.length }
  },

  decorateYears(years, openY, showMoreOpt) {
    const f = this.folds(years)
    /* setData 是异步的，展开「更多」时必须把新值显式传进来，不能读 this.data.showMore */
    const showMore = (typeof showMoreOpt === 'boolean') ? showMoreOpt : !!this.data.showMore
    return (years || []).map(function (y) {
      const bal = Number(y.balance || 0)
      return {
        year: y.year,
        count: y.count,
        hidden: !showMore && f.keep.indexOf(y.year) < 0,
        incText: '+' + fmt.money(y.income || 0),
        expText: '−' + fmt.money(y.expense || 0),
        balText: fmt.money(bal),
        balClass: bal < 0 ? 'neg' : 'pos',
        open: y.year === openY,
        months: (y.months || []).map(function (m) {
          return {
            month: m.month,
            label: m.month + ' 月',
            name: m.month + '月',
            count: m.count,
            hasData: m.count > 0,
            expText: m.count ? '支 ' + fmt.money(m.expense) : '',
            incText: m.count && m.income ? '收 ' + fmt.money(m.income) : ''
          }
        })
      }
    })
  },

  // 当前筛选条件下总共多少笔（标题右侧「已加载 x / 共 n 笔」）
  countOf(filterYear, filterMonth) {
    if (!filterMonth) {
      return Number(this.data.sum.count || 0)
    }
    const y = this.data.years.find(function (it) {
      return it.year === filterYear
    })
    if (!y) {
      return 0
    }
    const m = (y.months || []).find(function (it) {
      return it.month === filterMonth
    })
    return m ? m.count : 0
  },

  loadFirstPage() {
    const self = this
    const seq = (this.__seq || 0) + 1
    this.__seq = seq
    const book = this.data.book === 'all' ? '' : this.data.book
    const fy = this.data.filterYear
    const fm = this.data.filterMonth
    const opt = { book: book, limit: PAGE }
    if (fm) {
      opt.year = fy
      opt.month = fm
    }
    this.setData({ loadingMore: true })
    return api.accountPage(opt).then(function (res) {
      if (seq !== self.__seq) {
        return
      }
      const d = res.data || {}
      const list = d.list || []
      const total = self.countOf(fy, fm)
      self.setData({
        groups: mergeInto([], list),
        hasMore: !!d.hasMore,
        loadingMore: false,
        detailCount: total,
        loadedCount: list.length,
        detailTitle: fm ? fy + ' 年 ' + fm + ' 月明细' : '全部账目',
        detailSub: list.length + (total > list.length ? ' / 共 ' + total : '') + ' 笔'
      })
      self.__cursor = d.nextCursor || ''
    }).catch(function () {
      if (seq === self.__seq) {
        self.setData({ loadingMore: false })
      }
    })
  },

  loadMore() {
    const self = this
    const book = this.data.book === 'all' ? '' : this.data.book
    const fy = this.data.filterYear
    const fm = this.data.filterMonth
    const opt = { book: book, limit: PAGE, cursor: this.__cursor }
    if (fm) {
      opt.year = fy
      opt.month = fm
    }
    const seq = this.__seq
    this.setData({ loadingMore: true })
    api.accountPage(opt).then(function (res) {
      if (seq !== self.__seq) {
        return
      }
      const d = res.data || {}
      const list = d.list || []
      const groups = mergeInto(self.data.groups.slice(), list)
      const loaded = self.data.loadedCount + list.length
      self.setData({
        groups: groups,
        hasMore: !!d.hasMore,
        loadingMore: false,
        loadedCount: loaded,
        detailSub: loaded + (self.data.detailCount > loaded ? ' / 共 ' + self.data.detailCount : '') + ' 笔'
      })
      self.__cursor = d.nextCursor || ''
    }).catch(function () {
      if (seq === self.__seq) {
        self.setData({ loadingMore: false })
      }
    })
  },

  // ---------- 账本 / 年 / 月 ----------
  pickBook(e) {
    const name = e.currentTarget.dataset.name
    if (name === this.data.book) {
      return
    }
    this.setData({
      book: name,
      filterYear: 0,
      filterMonth: 0,
      openYear: this.data.years.length ? this.data.years[0].year : 0
    })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    this.reload()
  },

  // 展开/收起「更多 N 年」
  toggleMore() {
    const next = !this.data.showMore
    this.setData({
      showMore: next,
      years: this.decorateYears(this.__years || [], this.data.openYear, next)
    })
  },

  toggleYear(e) {
    const y = Number(e.currentTarget.dataset.year)
    const openY = this.data.openYear === y ? 0 : y
    const target = this.data.years.find(function (it) { return it.year === y })
    /* 点的是折叠区里的年份：顺手展开「更多」，别让月份格子藏在 hidden 里 */
    const needMore = !!(target && target.hidden)
    const nextMore = this.data.showMore || needMore
    const list = this.__years && this.__years.length
      ? this.decorateYears(this.__years, openY, nextMore)
      : this.data.years.map(function (it) {
        it.open = it.year === openY
        return it
      })
    this.setData({
      showMore: nextMore,
      openYear: openY,
      years: list
    })
  },

  pickMonth(e) {
    const y = Number(e.currentTarget.dataset.year)
    const m = Number(e.currentTarget.dataset.month)
    const has = e.currentTarget.dataset.has === true || e.currentTarget.dataset.has === 'true'
    if (!has) {
      wx.showToast({ title: '这个月还没有账目', icon: 'none' })
      return
    }
    if (this.data.filterYear === y && this.data.filterMonth === m) {
      return
    }
    this.setData({
      filterYear: y,
      filterMonth: m,
      openYear: y,
      years: this.data.years.map(function (it) {
        it.open = it.year === y
        return it
      })
    })
    this.loadFirstPage()
    this.scrollToDetail()
  },

  showAll() {
    if (!this.data.filterMonth) {
      return
    }
    this.setData({ filterYear: 0, filterMonth: 0 })
    this.loadFirstPage()
  },

  scrollToDetail() {
    const self = this
    setTimeout(function () {
      wx.createSelectorQuery().select('#detailCard').boundingClientRect().selectViewport().scrollOffset().exec(function (r) {
        if (!r || !r[0] || !r[1]) {
          return
        }
        const top = r[0].top + r[1].scrollTop - 8
        wx.pageScrollTo({ scrollTop: top > 0 ? top : 0, duration: 200 })
      })
    }, 60)
  },

  // ---------- 分类 ----------
  // 使用频率排序：笔数多的在前；笔数一样按原来的顺序
  sortCats(list, fallback) {
    const arr = (list && list.length)
      ? list
      : (fallback || []).map(function (n) { return { name: n, count: 0 } })
    return arr.map(function (x, i) {
      return { name: x.name, count: Number(x.count || 0), idx: i }
    }).sort(function (a, b) {
      return b.count - a.count || a.idx - b.idx
    }).map(function (x) { return x.name })
  },

  // 常用分类（前 8 个）直接摆出来，其余收进「更多」
  applyCats() {
    const type = this.data.editorType
    const all = (this.__catNames || {})[type] || []
    const LIMIT = 8
    let show = all
    if (!this.data.catExpand && all.length > LIMIT) {
      show = all.slice(0, LIMIT)
    }
    const sel = this.data.editorCategory
    if (sel && show.indexOf(sel) < 0) {
      show = show.concat([sel])
    }
    this.setData({ editorCats: show, catMore: all.length > LIMIT })
  },

  toggleCatExpand() {
    const self = this
    this.setData({ catExpand: !this.data.catExpand }, function () {
      self.applyCats()
    })
  },

  loadCats() {
    const self = this
    return api.accountCategories().then(function (res) {
      const d = (res && res.data) || {}
      const man = d.manual || {}
      self.__catRows = {
        expense: self.orderCats(d.expense, CAT_FALLBACK.expense, man.expense),
        income: self.orderCats(d.income, CAT_FALLBACK.income, man.income)
      }
      self.__catNames = {
        expense: self.__catRows.expense.map(function (x) { return x.name }),
        income: self.__catRows.income.map(function (x) { return x.name })
      }
      self.setData({ catList: d })
      self.applyCats()
      if (self.data.catEdit) {
        self.buildEditCats()
      }
    }).catch(function () {
      self.__catRows = {
        expense: CAT_FALLBACK.expense.map(function (n) { return { id: 0, name: n, count: 0 } }),
        income: CAT_FALLBACK.income.map(function (n) { return { id: 0, name: n, count: 0 } })
      }
      self.__catNames = {
        expense: CAT_FALLBACK.expense.slice(),
        income: CAT_FALLBACK.income.slice()
      }
      self.applyCats()
    })
  },

  // 1.20.4：手动排过序就照服务端顺序，否则按用得多到少排（同时留 id 给编辑态用）
  orderCats(list, fallback, manual) {
    const arr = (list && list.length) ? list : []
    if (!arr.length) {
      return (fallback || []).map(function (n) { return { id: 0, name: n, count: 0 } })
    }
    const rows = arr.map(function (x, i) {
      return { id: Number(x.id || 0), name: x.name, count: Number(x.count || 0), idx: i }
    })
    if (!manual) {
      rows.sort(function (a, b) { return b.count - a.count || a.idx - b.idx })
    }
    return rows.map(function (x) { return { id: x.id, name: x.name, count: x.count } })
  },

  // 1.20.4：手动排过序就照服务端顺序，否则按用得多到少排
  pickCats(list, fallback, manual) {
    if (manual) {
      const names = (list || []).map(function (x) { return x.name })
      return names.length ? names : (fallback || []).slice()
    }
    return this.sortCats(list, fallback)
  },

  // ---------- 分类就地编辑（1.20.9） ----------
  // 点「自定义」不跳页，直接把分类区切成可编辑：手柄拖动排序 / 输入框改名 / × 删除 / 底部新增
  toggleCatEdit() {
    if (this.data.catEdit) {
      this.exitCatEdit()
    } else {
      this.enterCatEdit()
    }
  },

  enterCatEdit() {
    const type = this.data.editorType || 'expense'
    const rows = (this.__catRows || {})[type] || []
    if (!rows.length || !rows.some(function (x) { return x.id > 0 })) {
      wx.showToast({ title: '还没取到分类，联网后再试', icon: 'none' })
      return
    }
    this.setData({ catEdit: true, newCatName: '', dragIndex: -1, dropIndex: -1 })
    this.buildEditCats()
  },

  exitCatEdit() {
    this.setData({ catEdit: false, newCatName: '', dragIndex: -1, dropIndex: -1 })
    this.loadCats()
  },

  buildEditCats() {
    const type = this.data.editorType || 'expense'
    const rows = (this.__catRows || {})[type] || []
    const list = rows.map(function (x) { return { id: x.id, name: x.name } })
    this.setData({ editCats: list }, this.measureCatCells)
  },

  // 量一遍每个格子的位置，拖动时用它判断落点
  measureCatCells() {
    const self = this
    if (!wx.createSelectorQuery) return
    const q = wx.createSelectorQuery().in(this)
    q.select('.cat-edit-grid').boundingClientRect()
    q.selectAll('.cat-cell').boundingClientRect()
    q.exec(function (res) {
      self.__gridRect = res[0] || null
      self.__cellRects = res[1] || []
    })
  },

  // 拖动时拦住页面滚动（空方法，只在 wxml 上用 catchtouchmove 占位）
  noopMove() {},

  // 1.20.16：手柄按下去就算开始拖（80ms 内手指动了也直接激活），不再要求长按死死不动
  onCatGripStart(e) {
    const i = Number(e.currentTarget.dataset.index)
    const t = (e.touches && e.touches[0]) || null
    if (!t) return
    if (this.__dragTimer) clearTimeout(this.__dragTimer)
    this.__drag = { from: i, to: i, x0: t.clientX, y0: t.clientY, active: false }
    this.setData({ gripPress: i })
    this.measureCatCells()
    this.__dragTimer = setTimeout(() => {
      if (!this.__drag || this.__drag.active) return
      this.__drag.active = true
      this.setData({ dragIndex: i, dropIndex: i, dragDX: 0, dragDY: 0 })
      if (wx.vibrateShort) wx.vibrateShort({ type: 'light' })
    }, 80)
  },

  onCatGripMove(e) {
    const d = this.__drag
    if (!d) return
    const t = (e.touches && e.touches[0]) || null
    if (!t) return
    // 手指一动就直接进入拖动，不等计时器
    if (!d.active) {
      if (Math.abs(t.clientX - d.x0) < 4 && Math.abs(t.clientY - d.y0) < 4) return
      if (this.__dragTimer) { clearTimeout(this.__dragTimer); this.__dragTimer = null }
      d.active = true
      this.setData({ dragIndex: d.from, dropIndex: d.from, dragDX: 0, dragDY: 0 })
      if (wx.vibrateShort) wx.vibrateShort({ type: 'light' })
    }
    const to = this.hitCatIndex(t.clientX, t.clientY)
    if (to < 0) return
    this.setData({
      dragDX: t.clientX - d.x0,
      dragDY: t.clientY - d.y0,
      dropIndex: to
    })
    d.to = to
  },

  onCatGripEnd() {
    if (this.__dragTimer) {
      clearTimeout(this.__dragTimer)
      this.__dragTimer = null
    }
    const d = this.__drag
    this.__drag = null
    this.setData({ gripPress: -1 })
    if (!d || !d.active) return
    const from = d.from
    const to = d.to
    this.setData({ dragIndex: -1, dropIndex: -1, dragDX: 0, dragDY: 0 })
    if (from === to || from < 0 || to < 0) return
    const list = this.data.editCats.slice()
    const item = list.splice(from, 1)[0]
    list.splice(to, 0, item)
    const self = this
    this.setData({ editCats: list }, function () {
      self.measureCatCells()
      self.saveCatOrder()
    })
  },

  // 手指落在哪个格子上；落在空隙就取中心最近的那个
  hitCatIndex(x, y) {
    const rects = this.__cellRects || []
    /* 还没量到格子：返回 -1，保持原位置，不要误判成第 1 个 */
    if (!rects.length) return -1
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i]
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return i
    }
    let best = 0
    let bd = -1
    rects.forEach(function (r, i) {
      const cx = (r.left + r.right) / 2
      const cy = (r.top + r.bottom) / 2
      const dd = Math.pow(x - cx, 2) + Math.pow(y - cy, 2)
      if (bd < 0 || dd < bd) { bd = dd; best = i }
    })
    return best
  },

  saveCatOrder() {
    const self = this
    const type = this.data.editorType || 'expense'
    const ids = this.data.editCats.map(function (x) { return x.id })
    api.accountCategoryOrder(type, ids).then(function () {
      self.__catRows[type] = self.data.editCats.map(function (x) { return { id: x.id, name: x.name, count: 0 } })
      self.__catNames[type] = self.data.editCats.map(function (x) { return x.name })
      wx.showToast({ title: '顺序已保存', icon: 'none' })
    }).catch(function () {
      wx.showToast({ title: '排序没存上，重进再试', icon: 'none' })
      self.buildEditCats()
    })
  },

  // 输入过程中只记草稿，不回写 data，避免光标乱跳（尤其拼音输入时）
  onCatNameInput(e) {
    const i = Number(e.currentTarget.dataset.index)
    if (!this.__nameDraft) this.__nameDraft = {}
    this.__nameDraft[i] = e.detail.value
  },

  saveCatName(e) {
    const self = this
    const i = Number(e.currentTarget.dataset.index)
    const type = this.data.editorType || 'expense'
    const cur = this.data.editCats[i]
    if (!cur) return
    const row = (this.__catRows[type] || []).filter(function (x) { return x.id === cur.id })[0] || {}
    const old = row.name || ''
    const typed = (e && e.detail && typeof e.detail.value === 'string')
      ? e.detail.value
      : ((this.__nameDraft || {})[i] || cur.name)
    if (this.__nameDraft) delete this.__nameDraft[i]
    const name = String(typed || '').trim()
    if (!name || name === old) {
      const list = this.data.editCats.slice()
      list[i] = { id: cur.id, name: old || cur.name }
      this.setData({ editCats: list })
      return
    }
    api.accountCategoryRename(cur.id, name).then(function () {
      const r = (self.__catRows[type] || []).filter(function (x) { return x.id === cur.id })[0]
      if (r) r.name = name
      self.__catNames[type] = (self.__catRows[type] || []).map(function (x) { return x.name })
      // 只改这一格的名字，不整表重建：否则输入框失焦时列表被重画，紧跟着点「×」会点空
      const patch = {}
      patch['editCats[' + i + '].name'] = name
      self.setData(patch)
      self.applyCats()
      if (self.data.editorCategory === old) {
        self.setData({ editorCategory: name })
      }
      wx.showToast({ title: '已改名', icon: 'none' })
    }).catch(function (err) {
      const list = self.data.editCats.slice()
      list[i] = { id: cur.id, name: old || cur.name }
      self.setData({ editCats: list }, self.measureCatCells)
      wx.showToast({ title: (err && err.message) || '改名没成功', icon: 'none' })
    })
  },

  deleteCat(e) {
    const self = this
    const i = Number(e.currentTarget.dataset.index)
    const type = this.data.editorType || 'expense'
    const item = this.data.editCats[i]
    if (!item) return
    wx.showModal({
      title: '删掉这个分类？',
      content: '「' + item.name + '」删掉后，已经记在它下面的账目不会丢，会归到「其他」。',
      confirmText: '删除',
      confirmColor: '#d23b3b',
      success: function (r) {
        if (!r.confirm) return
        api.accountCategoryDelete(item.id).then(function () {
          const list = self.data.editCats.slice()
          list.splice(i, 1)
          // 本地同步，不整表重载，避免闪一下又回到旧位置
          const rows = (self.__catRows[type] || []).filter(function (x) { return x.id !== item.id })
          self.__catRows[type] = rows
          self.__catNames[type] = rows.map(function (x) { return x.name })
          self.setData({ editCats: list }, function () {
            self.measureCatCells()
            self.applyCats()
          })
          wx.showToast({ title: '已删除', icon: 'none' })
        }).catch(function (err) {
          wx.showToast({ title: (err && err.message) || '删除没成功', icon: 'none' })
        })
      }
    })
  },

  onNewCatInput(e) {
    this.setData({ newCatName: e.detail.value })
  },

  addCat() {
    const self = this
    const type = this.data.editorType || 'expense'
    const name = String(this.data.newCatName || '').trim()
    if (!name) {
      wx.showToast({ title: '先写个分类名', icon: 'none' })
      return
    }
    api.accountCategoryAdd({ kind: type, name: name }).then(function () {
      self.setData({ newCatName: '' })
      return self.loadCats()
    }).then(function () {
      self.buildEditCats()
      wx.showToast({ title: '已添加', icon: 'none' })
    }).catch(function (err) {
      wx.showToast({ title: (err && err.message) || '添加没成功', icon: 'none' })
    })
  },

  switchType(e) {
    const self = this
    const type = e.currentTarget.dataset.type
    const cats = (this.__catNames || CAT_FALLBACK)[type] || []
    const keep = cats.indexOf(this.data.editorCategory) >= 0
    this.setData({
      editorType: type,
      editorCategory: keep ? this.data.editorCategory : (cats[0] || '其他')
    }, function () {
      self.applyCats()
      if (self.data.catEdit) {
        self.buildEditCats()
      }
    })
  },

  pickCategory(e) {
    this.setData({ editorCategory: e.currentTarget.dataset.cat })
  },

  toggleCatAdd() {
    this.setData({ catAddShow: !this.data.catAddShow, catNewName: '' })
  },

  onCatNewInput(e) {
    this.setData({ catNewName: e.detail.value })
  },

  addCategory() {
    const self = this
    const name = (this.data.catNewName || '').trim()
    if (!name) {
      wx.showToast({ title: '写个分类名', icon: 'none' })
      return
    }
    api.accountCategoryAdd({ kind: this.data.editorType, name: name }).then(function () {
      wx.showToast({ title: '已添加', icon: 'success' })
      return self.loadCats().then(function () {
        self.setData({ editorCategory: name, catAddShow: false, catNewName: '' })
      })
    }).catch(function (e) {
      wx.showToast({ title: (e && e.msg) || '添加失败', icon: 'none' })
    })
  },

  // ---------- 搜索 ----------
  onKeyword(e) {
    const kw = e.detail.value
    this.setData({ keyword: kw })
    if (this.__kwTimer) {
      clearTimeout(this.__kwTimer)
    }
    const self = this
    if (!kw.trim()) {
      this.__searchSeq = (this.__searchSeq || 0) + 1
      this.setData({ searching: false, searchGroups: [], searchTotal: 0 })
      return
    }
    this.__kwTimer = setTimeout(function () {
      self.doSearch()
    }, 400)
  },

  doSearch() {
    const self = this
    const kw = this.data.keyword.trim()
    if (!kw) {
      return
    }
    const seq = (this.__searchSeq || 0) + 1
    this.__searchSeq = seq
    this.setData({ searching: true })
    api.accountList({ q: kw, limit: 300 }).then(function (res) {
      // 输入框已经改了、又发了一次搜索：旧响应不能覆盖新结果
      if (seq !== self.__searchSeq) {
        return
      }
      const list = ((res.data || {}).list) || []
      self.setData({
        searchGroups: mergeInto([], list),
        searchTotal: list.length
      })
    }).catch(function () {
      if (seq !== self.__searchSeq) {
        return
      }
      self.setData({ searchGroups: [], searchTotal: 0 })
    })
  },

  clearKeyword() {
    this.__searchSeq = (this.__searchSeq || 0) + 1
    this.setData({ keyword: '', searching: false, searchGroups: [], searchTotal: 0 })
  },

  // ---------- 记账 / 编辑 ----------
  defaultBook() {
    if (this.data.book !== 'all') {
      return this.data.book
    }
    const opts = this.data.bookOptions || []
    const life = opts.find(function (b) {
      return b.name === '生活账本'
    })
    return life ? life.name : (opts.length ? opts[0].name : '')
  },

  openEditor() {
    const self = this
    const cats = (this.__catNames || CAT_FALLBACK).expense
    this.setData({
      editorShow: true,
      editorId: 0,
      editorType: 'expense',
      editorAmount: '',
      editorCategory: cats[0] || '餐饮',
      editorRemark: '',
      editorDate: dU.todayStr(),
      editorBook: this.defaultBook(),
      catExpand: false,
      catAddShow: false,
      catNewName: ''
    }, function () {
      self.applyCats()
    })
  },

  // 点一条账目：先看，不直接进编辑
  viewRecord(e) {
    const id = e.currentTarget.dataset.id
    const flat = []
    ;(this.data.groups || []).forEach(function (g) {
      g.rows.forEach(function (r) { flat.push(r) })
    })
    ;(this.data.searchGroups || []).forEach(function (g) {
      g.rows.forEach(function (r) { flat.push(r) })
    })
    const item = flat.find(function (x) {
      return x.id === id
    })
    if (!item) {
      return
    }
    this.setData({
      viewShow: true,
      viewItem: {
        id: item.id,
        typeText: item.type === 'income' ? '收入' : '支出',
        typeClass: item.type === 'income' ? 'in' : 'ex',
        amountText: item.amountText,
        amountClass: item.amountClass,
        category: item.category,
        book: item.book,
        date: item.date || '',
        remark: item.remark || '（没填）',
        raw: item
      }
    })
  },

  closeView() {
    this.setData({ viewShow: false })
  },

  // 查看态点「编辑」：带上这条数据进编辑表单
  editFromView() {
    const it = this.data.viewItem.raw
    if (!it) {
      return
    }
    this.setData({ viewShow: false })
    this.openEdit(it)
  },

  openEdit(item) {
    const self = this
    const type = item.type || 'expense'
    this.setData({
      editorShow: true,
      editorId: item.id,
      editorType: type,
      editorAmount: String(item.amount),
      editorCategory: item.category,
      editorRemark: item.remark,
      editorDate: item.date,
      editorBook: item.book,
      catExpand: false,
      catAddShow: false,
      catNewName: ''
    }, function () {
      // applyCats 会把这笔的分类补进展示（哪怕它不在常用 8 个里）
      self.applyCats()
    })
  },

  closeEditor() {
    this.setData({ editorShow: false, kbHeight: 0, editorStyle: '' })
  },

  onKbHeight(e) {
    const h = Math.max(0, Number((e && e.detail && e.detail.height) || 0))
    if (h === this.data.kbHeight) {
      return
    }
    this.setData({
      kbHeight: h,
      editorStyle: h
        ? 'margin-bottom:' + h + 'px;max-height:calc(100vh - ' + h + 'px - 24rpx);transition:margin-bottom .18s ease-out;'
        : ''
    })
  },

  onKbBlur() {
    if (this.data.kbHeight) {
      this.setData({ kbHeight: 0, editorStyle: '' })
    }
  },

  stopTouch() {},

  pickEditorBook(e) {
    this.setData({ editorBook: e.currentTarget.dataset.name })
  },

  // ---------- 新建自定义账本 ----------
  openBookNew() {
    this.setData({ bookNewShow: true, newBookName: '', newBookKeys: '' })
  },

  closeBookNew() {
    this.setData({ bookNewShow: false })
  },

  onNewBookName(e) {
    this.setData({ newBookName: e.detail.value })
  },

  onNewBookKeys(e) {
    this.setData({ newBookKeys: e.detail.value })
  },

  saveBook() {
    const self = this
    const name = (this.data.newBookName || '').trim()
    if (!name) {
      wx.showToast({ title: '给账本起个名字', icon: 'none' })
      return
    }
    if (this.data.saving) {
      return
    }
    this.setData({ saving: true })
    api.bookSave({ name: name, keywords: this.data.newBookKeys }).then(function () {
      self.setData({ saving: false, bookNewShow: false, book: name })
      wx.showToast({ title: '账本已建好', icon: 'success' })
      return self.reload()
    }).catch(function (e) {
      self.setData({ saving: false })
      wx.showToast({ title: (e && e.msg) || '新建失败', icon: 'none' })
    })
  },

  onAmountInput(e) {
    this.setData({ editorAmount: e.detail.value })
  },

  onRemarkInput(e) {
    this.setData({ editorRemark: e.detail.value })
  },

  onEditorDateChange(e) {
    this.setData({ editorDate: e.detail.value })
  },

  submitAccount(e) {
    const self = this
    // 「再记一笔」：保存当前这笔后不关弹层，直接清空金额/备注接着记下一笔
    const more = !!(e && e.currentTarget && e.currentTarget.dataset && Number(e.currentTarget.dataset.more))
    const amount = Number(this.data.editorAmount)
    if (!amount || amount <= 0) {
      wx.showToast({ title: '请输入金额', icon: 'none' })
      return
    }
    if (this.data.saving) {
      return
    }
    this.setData({ saving: true })
    const isEdit = !!this.data.editorId
    const payload = {
      record_date: this.data.editorDate,
      type: this.data.editorType,
      category: this.data.editorCategory,
      amount: amount,
      remark: this.data.editorRemark,
      book: this.data.editorBook
    }
    const done = isEdit
      ? api.accountUpdate(this.data.editorId, payload)
      : api.accountSave(payload)

    done.then(function () {
      // 再记一笔只对新增有意义；编辑态照旧保存后关闭
      if (more && !isEdit) {
        self.setData({ saving: false, editorAmount: '', editorRemark: '' })
        wx.showToast({ title: '已记 1 笔，接着记下一笔', icon: 'none' })
        self.loadCats()
        self.reload()
        return
      }
      self.setData({ saving: false, editorShow: false })
      wx.showToast({ title: isEdit ? '已修改' : '已记账', icon: 'success' })
      if (self.data.keyword) {
        self.doSearch()
      }
      // 记完可能多出新分类（手打的），顺带把候选刷一遍
      return self.loadCats().then(function () {
        return self.reload()
      })
    }).catch(function (e) {
      self.setData({ saving: false })
      wx.showToast({ title: (e && e.msg) || '保存失败', icon: 'none' })
    })
  },

  deleteRecord(e) {
    const id = e.currentTarget.dataset.id
    const self = this
    wx.showModal({
      title: '删除这笔账？',
      content: '删掉后不可恢复',
      success: function (r) {
        if (!r.confirm) {
          return
        }
        api.accountDelete(id).then(function () {
          self.setData({ viewShow: false })
          wx.showToast({ title: '已删除', icon: 'success' })
          if (self.data.keyword) {
            self.doSearch()
          }
          return self.reload()
        }).catch(function (e) {
          wx.showToast({ title: (e && e.msg) || '删除失败', icon: 'none' })
        })
      }
    })
  }
})
