const api = require('../../utils/api')
const dU = require('../../utils/date')
const fmt = require('../../utils/fmt')
const req = require('../../utils/request')
const lunar = require('../../utils/lunar')
const holiday = require('../../utils/holiday')

// 拿不到服务端分类时的兜底（正常情况下用 /api/account/categories）
const CAT_FALLBACK = {
  expense: ['餐饮', '买菜', '交通', '购物', '居住', '水电燃气', '通讯', '医疗', '教育', '娱乐', '人情', '孩子', '其他'],
  income: ['工资', '奖金', '兼职', '理财收益', '报销', '红包', '其他']
}

Page({
  data: {
    year: 2026,
    month: 12,
    weekdays: ['一', '二', '三', '四', '五', '六', '日'],
    cells: [],
    monthIncome: '0.00',
    monthExpense: '0.00',
    monthCount: 0,
    todayStr: '',

    selectedDate: '',

    // 点日期弹出的当天弹层
    sheetShow: false,
    sheetTab: 'diary',
    sheetStyle: '',          // 键盘弹起时整体上移，底部保存始终可见
    kbHeight: 0,
    sheetDate: '',
    sheetLabel: '',
    diaryContent: '',
    diaryLen: 0,
    diarySaving: false,
    diaryEditing: false,   // false = 查看态，点「编辑」才进编辑
    diarySaved: '',
    dayRecords: [],
    dayIncome: '0.00',
    dayExpense: '0.00',

    // 生日 / 纪念日提醒
    upcoming: [],
    upcomingMore: 0,

    // 弹层里的记账表单
    editorType: 'expense',
    editorAmount: '',
    editorCategory: '餐饮',
    editorRemark: '',
    editorBook: '',
    bookOptions: [],
    editorCats: ['餐饮', '买菜', '交通', '购物', '居住', '水电燃气', '通讯', '医疗'],
    catMore: true,
    catExpand: false,
    // 1.20.9：分类就地编辑（不跳分类管理页）
    catEdit: false,
    editCats: [],
    newCatName: '',
    dragIndex: -1,
    dropIndex: -1,
    dragDX: 0,
    dragDY: 0,
    gripPress: -1,
    saving: false,

    loading: true,
    loadError: '',
    needLogin: false,
    offline: false,
    stats: [],
    statsIncome: '0.00',
    statsExpense: '0.00',
    statsBalance: '0.00',
    hasStats: false
  },

  onLoad(options) {
    const t = new Date()
    this.setData({
      year: t.getFullYear(),
      month: t.getMonth() + 1,
      todayStr: dU.todayStr()
    })
    // 从订阅消息点进来会带 ?d=2026-12-02，登录后直接展开那一天
    if (options && /^\d{4}-\d{2}-\d{2}$/.test(options.d || '')) {
      this.__pendingDate = options.d
    }
    // 先用本地日期把日历格子画出来，不等网络：没数据也是完整一个月
    this.applyMonth(this.data.year, this.data.month)
    // 节假日表先兜底渲染，线上数据回来后再补一次角标，不阻塞首屏
    const self = this
    holiday.ensure().then(function () {
      self.patchTags()
    })
    this.boot()
  },

  // 从别的页面回来刷一次：返回主页一定能看到最新日历
  onShow() {
    // 跨午夜再回到小程序时，“今天”高亮不能还停在昨天
    const today = dU.todayStr()
    if (today !== this.data.todayStr) {
      this.setData({ todayStr: today })
    }
    const jump = wx.getStorageSync('dbk_goto_date')
    if (jump) {
      wx.removeStorageSync('dbk_goto_date')
      if (this.__booted) {
        this.jumpToDate(jump)
        return
      }
      this.__pendingDate = jump
    }
    this.refresh()
    // 从分类管理页回来：重取分类顺序（含新加、删掉的）
    if (this.__reloadCats) {
      this.__reloadCats = false
      this.loadCats()
    }
  },

  refresh() {
    if (!this.__booted) {
      return
    }
    const self = this
    // 一次请求刷新整页，避免返回主页时连发三次
    self.loadHome().catch(function () {})
  },

  /* 节假日数据晚到：只改动角标两个字段，不重排整月 */
  patchTags() {
    const cells = this.data.cells
    if (!cells || !cells.length) {
      return
    }
    const updates = {}
    cells.forEach(function (c, i) {
      if (!c.inMonth) {
        return
      }
      const t = holiday.tagOf(c.dateStr)
      const name = t === 'rest' ? '休' : (t === 'work' ? '班' : '')
      if (name !== (c.tagName || '')) {
        updates['cells[' + i + '].tag'] = t
        updates['cells[' + i + '].tagName'] = name
      }
    })
    if (Object.keys(updates).length) {
      this.setData(updates)
    }
  },

  boot() {
    const self = this
    this.setData({ loading: true, loadError: '', needLogin: false, offline: false })
    req.ensureLogin().then(function () {
      // 首屏一次请求拿齐，不再四路各自握手
      return self.loadHome()
    }).then(function () {
      // 分类只拉一次（带笔数），弹层记账时按常用度排序
      self.loadCats()
      self.__booted = true
      self.flushPending()
    }).catch(function (e) {
      // 不跳转、不清空：日历已经用本地日期画好了，这里只挂一条提示
      self.__booted = true
      self.setData({ loading: false, offline: true })
      if (e && e.code === 'need_login') {
        self.setData({ needLogin: true })
      } else if (e && e.status === 401) {
        self.setData({ loadError: '登录已过期，请到「我的」重新登录' })
      } else {
        self.setData({ loadError: (e && e.msg) || '连不上服务器' })
      }
      self.flushPending()
    })
  },

  // 从日记页带过来的日期：登录后补一次跳转
  flushPending() {
    const d = this.__pendingDate
    if (!d) {
      return
    }
    this.__pendingDate = ''
    this.jumpToDate(d)
  },

  // 账本列表只拉一次，弹层记账时用来选账本
  loadBooks() {
    const self = this
    return api.bookList().then(function (res) {
      self.applyBookList((res.data || {}).books || [])
    }).catch(function () {})
  },

  // 分类候选：带每类笔数，按用得多到少排；只摆前 8 个常用的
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

  // 1.20.4：手动排过序就照服务端顺序，否则按用得多到少排
  pickCats(list, fallback, manual) {
    if (manual) {
      const names = (list || []).map(function (x) { return x.name })
      return names.length ? names : (fallback || []).slice()
    }
    return this.sortCats(list, fallback)
  },

  loadCats() {
    const self = this
    return api.accountCategories().then(function (res) {
      const d = (res && res.data) || {}
      const man = d.manual || {}
      // 1.20.9：同时留一份带 id 的分类，供就地编辑改名/删除/排序用
      self.__catRows = {
        expense: self.orderCats(d.expense, CAT_FALLBACK.expense, man.expense),
        income: self.orderCats(d.income, CAT_FALLBACK.income, man.income)
      }
      self.__catsAll = {
        expense: self.__catRows.expense.map(function (x) { return x.name }),
        income: self.__catRows.income.map(function (x) { return x.name })
      }
      if (!self.__catsAll.expense.length) self.__catsAll.expense = CAT_FALLBACK.expense.slice()
      if (!self.__catsAll.income.length) self.__catsAll.income = CAT_FALLBACK.income.slice()
      self.applyCats()
      if (self.data.catEdit) {
        self.buildEditCats()
      }
    }).catch(function () {
      self.__catRows = {
        expense: CAT_FALLBACK.expense.map(function (n) { return { id: 0, name: n, count: 0 } }),
        income: CAT_FALLBACK.income.map(function (n) { return { id: 0, name: n, count: 0 } })
      }
      self.__catsAll = {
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

  applyCats() {
    const type = this.data.editorType
    const all = ((this.__catsAll || {})[type]) || []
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
      self.__catsAll[type] = self.data.editCats.map(function (x) { return x.name })
      self.applyCats()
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
      self.__catsAll[type] = (self.__catRows[type] || []).map(function (x) { return x.name })
      // 只改这一格，不整表重建：否则输入框失焦时列表被重画，紧跟着点「×」会点空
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
          const rows = (self.__catRows[type] || []).filter(function (x) { return x.id !== item.id })
          self.__catRows[type] = rows
          self.__catsAll[type] = rows.map(function (x) { return x.name })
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

  firstCat(type) {
    const all = ((this.__catsAll || {})[type]) || CAT_FALLBACK[type] || []
    return all[0] || '其他'
  },

  applyBookList(books) {
    const opts = (books || []).map(function (b) {
      return { name: b.name, label: b.name, builtin: !!b.builtin }
    })
    this.setData({ bookOptions: opts })
  },

  // 所有生日 / 纪念日：永远显示最近 3 条，不再因为超过 30 天整卡消失
  loadAnniv() {
    const self = this
    return api.annivUpcoming(365).then(function (res) {
      self.applyAnnivList(res.data || [])
    }).catch(function () {
      self.setData({ upcoming: [], upcomingMore: 0 })
    })
  },

  applyAnnivList(raw) {
    const list = (raw || []).map(function (it) {
      const kindLabel = it.kind === 'birthday' ? '生日' : (it.kind === 'anniv' ? '纪念日' : '')
      const ahead = Number(it.remindAhead || 0)
      const rep = it.repeat || 'solar'
      const lunarText = it.nextLunarText ? '农历' + it.nextLunarText : ''
      let when = '还有 ' + it.daysLeft + ' 天'
      if (it.daysLeft === 0) {
        when = '今天'
      } else if (it.daysLeft === 1) {
        when = '明天'
      } else if (ahead > 0 && it.daysLeft === ahead) {
        // 提前提醒的那一天：今天会收到通知，但日子还没到
        when = '今天提醒'
      }
      // 按农历的日子，卡片上直接写农历月日，别再只给公历日期
      let dateText = it.nextText || it.dateText
      if (rep === 'lunar' && lunarText) {
        dateText = lunarText
      } else if (rep === 'both' && lunarText) {
        dateText = (it.nextText || '') + ' · ' + lunarText
      }
      return {
        id: it.id,
        name: it.name + (kindLabel ? '·' + kindLabel : ''),
        dateText: dateText,
        daysLeft: it.daysLeft,
        remindAhead: ahead,
        whenText: when
      }
    })
    this.setData({
      upcoming: list.slice(0, 3),
      upcomingMore: Math.max(0, list.length - 3),
      upcomingHead: (list.length && list[0].daysLeft <= 30) ? '🎂 快到了' : '🎂 最近的日子',
      upcomingFoot: list.length > 3 ? '还有 ' + (list.length - 3) + ' 个日子' : ''
    })
  },

  // 默认账本：上次记过的 → 生活账本 → 第一本
  defaultBook() {
    const opts = this.data.bookOptions || []
    if (!opts.length) {
      return ''
    }
    const last = wx.getStorageSync('dbk_last_book')
    if (last && opts.some(function (b) { return b.name === last })) {
      return last
    }
    const life = opts.find(function (b) {
      return b.name === '生活账本'
    })
    return life ? life.name : opts[0].name
  },

  // 本月账目分类统计（主页只保留账目汇总，不再拉近期日记）
  loadExtras() {
    const self = this
    const y = this.data.year
    const m = this.data.month
    return api.accountStats({ year: y, month: m }).then(function (res) {
      self.applyStats(res.data || {})
    }).catch(function () {})
  },

  applyStats(st) {
    const s = st.stats || {}
    const cats = (st.categories || []).map(function (c) {
      return {
        key: c.type + '_' + c.category,
        category: c.category,
        isIncome: c.type === 'income',
        totalText: (c.type === 'income' ? '+' : '−') + fmt.money(c.total),
        count: c.count,
        cls: c.type === 'income' ? 'in' : 'ex'
      }
    })
    this.setData({
      stats: cats,
      hasStats: cats.length > 0,
      statsIncome: fmt.money(s.income || 0),
      statsExpense: fmt.money(s.expense || 0),
      statsBalance: fmt.money((s.income || 0) - (s.expense || 0))
    })
  },

  // 首屏/返回主页：一次请求拿齐整月、账目统计、纪念日、账本，少三次握手
  loadHome() {
    const self = this
    const y = this.data.year
    const m = this.data.month
    return api.home({ year: y, month: m, limit: 200 }).then(function (res) {
      self.setData({ loading: false, loadError: '', offline: false, needLogin: false })
      self.applyMonth(y, m, res.list || [], res.marks || [])
      if (res.stats) {
        self.applyStats(res.stats)
      }
      self.applyAnnivList(res.anniv || [])
      if (res.books) {
        self.applyBookList(res.books)
      }
    }).catch(function (e) {
      // 旧版服务端没有 /api/home（1.16.0 及更早）：
      // 回退到原来的 month + stats + anniv + books 组合，别把「接口不存在」甩给用户。
      if (!self.isMissingApi(e)) {
        throw e
      }
      return self.loadHomeLegacy(y, m)
    })
  },

  isMissingApi(e) {
    return !!(e && (e.status === 404 || /接口不存在/.test(e.msg || '')))
  },

  loadHomeLegacy(y, m) {
    const self = this
    return Promise.all([
      api.month({ year: y, month: m, limit: 200 }),
      api.accountStats({ year: y, month: m }).catch(function () { return null }),
      api.annivUpcoming(365).catch(function () { return null }),
      api.bookList(y).catch(function () { return null })
    ]).then(function (r) {
      const monthRes = r[0] || {}
      const statsRes = r[1]
      const annivRes = r[2]
      const booksRes = r[3]
      self.setData({ loading: false, loadError: '', offline: false, needLogin: false })
      self.applyMonth(y, m, monthRes.list || [], monthRes.marks || [])
      if (statsRes && statsRes.data) {
        self.applyStats(statsRes.data)
      }
      self.applyAnnivList((annivRes && annivRes.data) || [])
      const books = booksRes && booksRes.data && booksRes.data.books
      if (books) {
        self.applyBookList(books)
      }
    })
  },

  // 当月日记 + 全量账目标记，后端一次返回（少一次往返）
  loadMonth() {
    const self = this
    const y = this.data.year
    const m = this.data.month
    return api.month({ year: y, month: m, limit: 200 }).then(function (res) {
      const diaries = res.list || []
      const marks = res.marks || []
      self.setData({ loading: false, loadError: '', offline: false, needLogin: false })
      self.applyMonth(y, m, diaries, marks)
    })
  },

  applyMonth(year, month, diaries, marks) {
    diaries = diaries || []
    marks = marks || []
    const diaryMap = {}
    diaries.forEach(function (d) {
      diaryMap[d.diary_date] = fmt.clampText(d.preview || d.content, 14)
    })

    const markMap = {}
    marks.forEach(function (m) {
      markMap[m.date] = m
    })

    const firstIdx = dU.weekdayIndexMon(year, month, 1)
    const dim = dU.daysInMonth(year, month)
    const total = Math.ceil((firstIdx + dim) / 7) * 7

    const today = this.data.todayStr || dU.todayStr()
    const cells = []
    let mIncome = 0
    let mExpense = 0
    let mCount = 0

    for (let i = 0; i < total; i++) {
      const dayNum = i - firstIdx + 1
      const inMonth = dayNum >= 1 && dayNum <= dim
      let dateStr = ''
      let day = 0
      if (inMonth) {
        day = dayNum
        dateStr = dU.toStr(year, month, dayNum)
      } else if (dayNum < 1) {
        const prev = dU.shiftMonth(year, month, -1)
        day = dU.daysInMonth(prev.year, prev.month) + dayNum
        dateStr = dU.toStr(prev.year, prev.month, day)
      } else {
        const next = dU.shiftMonth(year, month, 1)
        day = dayNum - dim
        dateStr = dU.toStr(next.year, next.month, day)
      }

      const mk = markMap[dateStr]
      let income = 0
      let expense = 0
      if (mk) {
        income = mk.income || 0
        expense = mk.expense || 0
      }
      if (inMonth) {
        mIncome += income
        mExpense += expense
        mCount += mk ? mk.count || 0 : 0
      }

      const lr = inMonth ? lunar.lunarOf(dateStr) : null
      const fest = inMonth ? lunar.festivalOf(dateStr) : ''
      const tag = inMonth ? holiday.tagOf(dateStr) : ''
      const hasDiary = !!diaryMap[dateStr]

      cells.push({
        key: i,
        day: day,
        dateStr: dateStr,
        inMonth: inMonth,
        isToday: dateStr === today,
        isPast: inMonth && dateStr < today,
        miss: inMonth && dateStr < today && !hasDiary,
        lunarText: fest || (lr ? lr.short : ''),
        lunarFest: !!fest || !!(lr && lr.fest),
        tag: tag,
        tagName: tag === 'rest' ? '休' : (tag === 'work' ? '班' : ''),
        hasDiary: hasDiary,
        diaryText: inMonth ? diaryMap[dateStr] || '' : '',
        income: income,
        expense: expense,
        incomeText: income > 0 ? '+' + fmt.moneyShort(income) : '',
        expenseText: expense > 0 ? '−' + fmt.moneyShort(expense) : ''
      })
    }

    // 默认选中今天；翻到别的月就选中该月 1 号（只做高亮，不弹层）
    let sel = this.data.selectedDate
    if (!sel || sel.slice(0, 7) !== dU.toStr(year, month, 1).slice(0, 7)) {
      const inThisMonth = today.slice(0, 7) === dU.toStr(year, month, 1).slice(0, 7)
      sel = inThisMonth ? today : dU.toStr(year, month, 1)
    }

    this.setData({
      cells: cells,
      monthIncome: fmt.money(mIncome),
      monthExpense: fmt.money(mExpense),
      monthCount: mCount,
      selectedDate: sel
    })
  },

  // ---------- 点日期 → 弹层 ----------
  tapDay(e) {
    const d = e.currentTarget.dataset.date
    if (!d) {
      return
    }
    const inMonth = e.currentTarget.dataset.in
    const self = this
    if (!inMonth) {
      // 上下月补齐格：先切到那个月，再弹
      const y = Number(d.slice(0, 4))
      const m = Number(d.slice(5, 7))
      this.setData({ year: y, month: m, selectedDate: d })
      this.loadMonth().then(function () {
        self.openDay(d)
        return self.loadExtras()
      }).catch(function () {
        self.openDay(d)
      })
      return
    }
    this.openDay(d)
  },

  openDay(d) {
    const lr = lunar.lunarOf(d)
    const fest = lunar.festivalOf(d)
    this.setData({
      selectedDate: d,
      sheetShow: true,
      sheetTab: 'diary',
      sheetDate: d,
      sheetLabel: d.slice(0, 4) + ' 年 ' + Number(d.slice(5, 7)) + ' 月 ' +
        Number(d.slice(8, 10)) + ' 日 · ' + dU.weekdayCN(d) + ' · ' + (fest ? fest : '农历' + (lr ? lr.text : '')),
      diaryContent: '',
      diaryLen: 0,
      diarySaved: '',
      diaryEditing: false,
      dayRecords: [],
      dayIncome: '0.00',
      dayExpense: '0.00',
      editorType: 'expense',
      editorAmount: '',
      editorCategory: '餐饮',
      editorRemark: '',
      editorBook: this.defaultBook()
    })
    // 分类按常用度排（餐饮不一定排第一，用真实排行覆盖默认值）
    const self = this
    this.setData({ editorCategory: this.firstCat('expense'), catExpand: false }, function () {
      self.applyCats()
    })
    this.loadDay(d)
  },

  closeSheet() {
    this.setData({
      sheetShow: false,
      kbHeight: 0,
      sheetStyle: '',
      catEdit: false,
      newCatName: '',
      dragIndex: -1,
      dropIndex: -1
    })
  },

  // 键盘高度变化：整个弹层上移同样高度，并把最大高度收紧，保存按钮不会被挡
  onKbHeight(e) {
    const h = Math.max(0, Number((e && e.detail && e.detail.height) || 0))
    if (h === this.data.kbHeight) {
      return
    }
    this.setData({
      kbHeight: h,
      sheetStyle: h
        ? 'margin-bottom:' + h + 'px;max-height:calc(100vh - ' + h + 'px - 24rpx);transition:margin-bottom .18s ease-out;'
        : ''
    })
  },

  onKbBlur() {
    if (this.data.kbHeight) {
      this.setData({ kbHeight: 0, sheetStyle: '' })
    }
  },

  stopTouch() {},

  switchSheetTab(e) {
    const t = e.currentTarget.dataset.tab
    if (t) {
      this.setData({ sheetTab: t })
    }
  },

  loadDay(d) {
    const self = this
    const seq = (this.__daySeq || 0) + 1
    this.__daySeq = seq
    return Promise.all([
      api.diaryGet(d),
      api.accountList({ date: d })
    ]).then(function (res) {
      const diary = res[0].data || {}
      const acc = res[1].data || {}
      const records = (acc.list || []).map(function (r) {
        return {
          id: r.id,
          type: r.type,
          fullDate: r.record_date,
          dateText: r.record_date.slice(5).replace('-', '/'),
          category: r.category,
          remark: r.remark,
          book: r.book,
          amountText: fmt.signedMoney(r.type, r.amount),
          amountClass: r.type === 'income' ? 'in' : 'ex'
        }
      })
      // 弹层已经切到别的日期了，晚到的响应直接丢掉
      if (seq !== self.__daySeq || self.data.sheetDate !== d) {
        return
      }
      const body = diary.content || ''
      self.setData({
        diaryContent: body,
        diarySaved: body,
        diaryLen: body.length,
        // 有正文先给「查看」，空白那天直接进编辑（等于新增）
        diaryEditing: !body.trim(),
        dayRecords: records,
        dayIncome: fmt.money(acc.stats ? acc.stats.income : 0),
        dayExpense: fmt.money(acc.stats ? acc.stats.expense : 0)
      })
    }).catch(function (e) {
      // 当前这一天加载失败：给明确提示，别只留一个空弹层
      if (seq === self.__daySeq && self.data.sheetDate === d) {
        wx.showToast({ title: (e && e.msg) || '当天数据加载失败', icon: 'none' })
      }
    })
  },

  // 查看态 → 编辑态
  editDiary() {
    this.setData({ diaryEditing: true })
  },

  // 取消编辑：正文退回上一次保存的样子
  cancelDiary() {
    const saved = this.data.diarySaved || ''
    this.setData({ diaryEditing: false, diaryContent: saved, diaryLen: saved.length })
  },

  // ---------- 翻月 ----------
  prevMonth() {
    this.turnMonth(-1)
  },

  nextMonth() {
    this.turnMonth(1)
  },

  turnMonth(step) {
    const p = dU.shiftMonth(this.data.year, this.data.month, step)
    const self = this
    this.setData({ year: p.year, month: p.month, selectedDate: '' })
    this.loadMonth().then(function () {
      return self.loadExtras()
    }).catch(function (e) {
      wx.showToast({ title: (e && e.msg) || '加载失败', icon: 'none' })
    })
  },

  goToday() {
    const t = new Date()
    const y = t.getFullYear()
    const m = t.getMonth() + 1
    const self = this
    const today = dU.todayStr()
    if (y !== this.data.year || m !== this.data.month) {
      this.setData({ year: y, month: m, selectedDate: today })
      this.loadMonth().then(function () {
        self.loadExtras()
      }).catch(function () {})
    }
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },

  // 日历区左右滑动切月：横向位移超过 60px 且明显大于纵向，才认作切月，避免和上下滚动抢
  onGridTouchStart(e) {
    const t = e.touches && e.touches[0]
    if (!t) {
      return
    }
    this.__tx = t.clientX
    this.__ty = t.clientY
  },

  onGridTouchEnd(e) {
    const t = e.changedTouches && e.changedTouches[0]
    if (!t || this.__tx === undefined) {
      return
    }
    const dx = t.clientX - this.__tx
    const dy = t.clientY - this.__ty
    this.__tx = undefined
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.6) {
      return
    }
    if (dx < 0) {
      this.nextMonth()
    } else {
      this.prevMonth()
    }
  },

  // ---------- 日记 ----------
  onDiaryInput(e) {
    const v = e.detail.value || ''
    this.setData({ diaryContent: v, diaryLen: v.length })
  },

  saveDiary() {
    const self = this
    const d = this.data.sheetDate
    if (!d || this.data.diarySaving) {
      return
    }
    this.setData({ diarySaving: true })
    api.diarySave(d, this.data.diaryContent).then(function () {
      const saved = self.data.diaryContent
      self.setData({ diarySaving: false, diaryEditing: false, diarySaved: saved })
      self.closeSheet()
      wx.showToast({ title: '日记已保存', icon: 'success' })
      self.loadMonth()
      self.loadExtras()
    }).catch(function (e) {
      self.setData({ diarySaving: false })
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
          self.setData({ diaryContent: '', diaryLen: 0, diarySaved: '', diaryEditing: true })
          wx.showToast({ title: '已清空', icon: 'success' })
          self.loadMonth()
          self.loadExtras()
        }).catch(function (e) {
          wx.showToast({ title: (e && e.msg) || '删除失败', icon: 'none' })
        })
      }
    })
  },

  // ---------- 弹层里记账 ----------
  switchType(e) {
    const self = this
    const type = e.currentTarget.dataset.type
    if (!type || type === this.data.editorType) {
      return
    }
    const all = ((this.__catsAll || {})[type]) || []
    const keep = all.indexOf(this.data.editorCategory) >= 0
    this.setData({
      editorType: type,
      editorCategory: keep ? this.data.editorCategory : (all[0] || '其他')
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

  pickEditorBook(e) {
    this.setData({ editorBook: e.currentTarget.dataset.name })
  },

  onAmountInput(e) {
    this.setData({ editorAmount: e.detail.value })
  },

  onRemarkInput(e) {
    this.setData({ editorRemark: e.detail.value })
  },

  submitAccount(e) {
    const self = this
    // 「再记一笔」：存下这笔但不关弹层，清掉金额备注接着记下一笔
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
    api.accountSave({
      record_date: this.data.sheetDate,
      type: this.data.editorType,
      category: this.data.editorCategory,
      amount: amount,
      remark: this.data.editorRemark,
      book: this.data.editorBook
    }).then(function () {
      if (self.data.editorBook) {
        wx.setStorageSync('dbk_last_book', self.data.editorBook)
      }
      if (more) {
        self.setData({ saving: false, editorAmount: '', editorRemark: '' })
        wx.showToast({ title: '已记 1 笔，接着记下一笔', icon: 'none' })
        self.loadDay(self.data.sheetDate)
        self.loadMonth()
        self.loadExtras()
        // 记完这一类笔数变了，重新排一次常用分类
        self.loadCats()
        return
      }
      self.setData({ saving: false, editorAmount: '', editorRemark: '' })
      self.closeSheet()
      wx.showToast({ title: '已记账', icon: 'success' })
      self.loadDay(self.data.sheetDate)
      self.loadMonth()
      self.loadExtras()
      self.loadCats()
    }).catch(function (e) {
      self.setData({ saving: false })
      wx.showToast({ title: (e && e.msg) || '记账失败', icon: 'none' })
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
          wx.showToast({ title: '已删除', icon: 'success' })
          self.loadDay(self.data.sheetDate)
          self.loadMonth()
          self.loadExtras()
        }).catch(function (e) {
          wx.showToast({ title: (e && e.msg) || '删除失败', icon: 'none' })
        })
      }
    })
  },

  // ---------- 打某个日期（跨月也能跳过去） ----------
  jumpToDate(d) {
    if (!d) {
      return
    }
    const y = Number(d.slice(0, 4))
    const m = Number(d.slice(5, 7))
    const self = this
    if (y !== this.data.year || m !== this.data.month) {
      this.setData({ year: y, month: m, selectedDate: d })
      this.loadMonth().then(function () {
        self.openDay(d)
        return self.loadExtras()
      }).catch(function () {
        self.openDay(d)
      })
    } else {
      this.openDay(d)
    }
  },

  // 点左上角年月 → 选任意日期跳过去（只切月并高亮，不自动弹层）
  onJumpDate(e) {
    const d = e.detail.value
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) {
      return
    }
    const y = Number(d.slice(0, 4))
    const m = Number(d.slice(5, 7))
    const self = this
    const needLoad = y !== this.data.year || m !== this.data.month
    this.setData({ year: y, month: m, selectedDate: d })
    const done = function () {
      wx.pageScrollTo({ scrollTop: 0, duration: 200 })
    }
    if (needLoad) {
      this.loadMonth().then(function () {
        self.loadExtras()
        done()
      }).catch(done)
    } else {
      done()
    }
  },

  // 顶部「＋」：直接编辑今天的日记和账本
  addToday() {
    this.jumpToDate(dU.todayStr())
  },

  // 子页都是主页的下一层：navigateTo 入栈，返回键就回到主页
  openMine() {
    wx.navigateTo({
      url: '/pages/mine/mine',
      fail: function () {
        wx.redirectTo({ url: '/pages/mine/mine' })
      }
    })
  },

  goDiaryTab() {
    wx.navigateTo({
      url: '/pages/diary/diary',
      fail: function () {
        wx.redirectTo({ url: '/pages/diary/diary' })
      }
    })
  },

  // 本月账目卡：带上当前年月，账本页直接定位到这个月的明细
  goAccountTab() {
    const url = '/pages/account/account?year=' + this.data.year + '&month=' + this.data.month
    wx.navigateTo({
      url: url,
      fail: function () {
        wx.redirectTo({ url: url })
      }
    })
  },

  // 纪念日条：直接进「生日 / 纪念日」二级页
  goAnniv() {
    wx.navigateTo({
      url: '/pages/settings/anniv/anniv',
      fail: function () {
        wx.redirectTo({ url: '/pages/settings/anniv/anniv' })
      }
    })
  }
})
