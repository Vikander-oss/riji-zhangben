const api = require('../../../utils/api')
const fmt = require('../../../utils/fmt')
const req = require('../../../utils/request')

Page({
  data: {
    books: [],
    booksLoading: false,

    // 分类候选管理（1.20.0）
    ckind: 'expense',
    cats: [],
    catLoading: false,
    newCatName: '',

    // 账本拖动排序（1.20.15）：shifts 是其余账本为被拖行让位时的位移
    dragIdx: -1,
    dragDy: 0,
    shifts: []
  },

  onShow() {
    const self = this
    req.ensureLogin().then(function () {
      self.loadBooks()
      return self.loadCats()
    }).catch(function (e) {
      if (e && e.code === 'need_login') {
        wx.reLaunch({ url: '/pages/login/login' })
      }
    })
  },

  loadBooks() {
    const self = this
    this.setData({ booksLoading: true })
    api.bookList().then(function (res) {
      const d = res.data || {}
      const list = (d.books || []).map(function (b) {
        return {
          name: b.name,
          builtin: !!b.builtin,
          count: b.count,
          income: fmt.money(b.income || 0),
          expense: fmt.money(b.expense || 0),
          keywords: (b.keywords || []).join('、')
        }
      })
      self.setData({ books: list, booksLoading: false })
    }).catch(function (e) {
      self.setData({ booksLoading: false })
      wx.showToast({ title: (e && e.msg) || '账本加载失败', icon: 'none' })
    })
  },

  addBook() {
    const self = this
    wx.showModal({
      title: '新建账本',
      editable: true,
      placeholderText: '例如：装修账本、孩子账本',
      success: function (r) {
        if (!r.confirm) return
        const name = (r.content || '').trim()
        if (!name) {
          wx.showToast({ title: '名字不能空', icon: 'none' })
          return
        }
        api.bookSave({ name: name }).then(function () {
          wx.showToast({ title: '已新建', icon: 'success' })
          self.loadBooks()
        }).catch(function (e) {
          wx.showToast({ title: (e && e.msg) || '新建失败', icon: 'none' })
        })
      }
    })
  },

  renameBook(e) {
    const self = this
    const name = e.currentTarget.dataset.name
    wx.showModal({
      title: '账本改名',
      editable: true,
      placeholderText: '新名字',
      content: name,
      success: function (r) {
        if (!r.confirm) return
        const nn = (r.content || '').trim()
        if (!nn || nn === name) return
        api.bookUpdate({ name: name, new_name: nn }).then(function () {
          wx.showToast({ title: '已改名', icon: 'success' })
          self.loadBooks()
        }).catch(function (err) {
          wx.showToast({ title: (err && err.msg) || '改名失败', icon: 'none' })
        })
      }
    })
  },

  deleteBook(e) {
    const self = this
    const name = e.currentTarget.dataset.name
    wx.showModal({
      title: '删除「' + name + '」？',
      content: '名下的账目会退回生活账本，不会丢，只是改归类。',
      confirmText: '删除',
      confirmColor: '#e5533d',
      success: function (r) {
        if (!r.confirm) return
        api.bookDelete(name).then(function () {
          wx.showToast({ title: '已删除', icon: 'success' })
          self.loadBooks()
        }).catch(function (err) {
          wx.showToast({ title: (err && err.msg) || '删除失败', icon: 'none' })
        })
      }
    })
  },

  // ---------- 账本排序（1.20.15）：被拖行跟手 + 其余账本实时让位 + 松手落位 ----------
  onGripStart(e) {
    const idx = Number(e.currentTarget.dataset.idx)
    if (isNaN(idx) || !this.data.books.length) return
    const t = e.touches[0] || {}
    this.__drag = { idx: idx, y: t.clientY || 0, target: idx, moved: false }
    this.__rows = null
    this.__h0 = 0
    const zero = []
    for (let i = 0; i < this.data.books.length; i++) zero.push(0)
    this.setData({ dragIdx: idx, dragDy: 0, shifts: zero })
    this.measureRows(idx)
  },

  measureRows(idx) {
    const self = this
    wx.createSelectorQuery().in(this).selectAll('.bk-row').boundingClientRect(function (rects) {
      self.__rows = rects || []
      if (self.__rows[idx]) self.__h0 = self.__rows[idx].height
      else if (self.__rows.length) self.__h0 = self.__rows[0].height
    }).exec()
  },

  onGripMove(e) {
    const st = this.__drag
    if (!st) return
    const t = e.touches[0] || {}
    const y = t.clientY
    if (y === undefined) return
    const rows = this.__rows || []
    const n = this.data.books.length
    if (rows.length < n) return            // 行坐标还没量到，等下一次移动
    const from = st.idx
    const h0 = this.__h0
    let d = y - st.y
    if (Math.abs(d) > 5) st.moved = true

    // 被拖行限制在列表范围内：顶部对齐第一行，底部对齐最后一行
    const topLimit = rows[0].top - rows[from].top
    const botLimit = rows[n - 1].top + rows[n - 1].height - rows[from].top - rows[from].height
    if (d < topLimit) d = topLimit
    if (d > botLimit) d = botLimit

    const others = []
    for (let i = 0; i < n; i++) if (i !== from) others.push(i)

    // 目标位：看被拖行当前的中心越过了其余几行（行高不等也准）
    const center = rows[from].top + d + h0 / 2
    let target = 0
    for (let i = 0; i < n; i++) {
      if (i === from) continue
      if (center >= rows[i].top + rows[i].height / 2) target++
    }
    // 顶到底：贴住列表两端就锁到最前/最后，避免行高相同导致落不到头
    if (d <= topLimit + 2) target = 0
    else if (d >= botLimit - 2) target = others.length

    // 让位：往下拖，中间的行整体上移一行高；往上拖，中间的行整体下移一行高
    const q = target >= others.length ? n : others[target]
    const shifts = []
    for (let i = 0; i < n; i++) {
      if (i === from) { shifts.push(0); continue }
      let dy = 0
      if (q > from && i > from && i < q) dy = -h0
      else if (q < from && i >= q && i < from) dy = h0
      shifts.push(dy)
    }

    const changed = target !== st.target
    st.target = target
    if (this.data.dragDy === d && !changed) return
    this.setData({ dragDy: d, shifts: shifts })
    if (changed && wx.vibrateShort) wx.vibrateShort({ type: 'light' })
  },

  onGripEnd() {
    const st = this.__drag
    if (!st) return
    this.__endAt = Date.now()
    this.__drag = null
    const from = st.idx
    const to = st.target
    const moved = st.moved
    const zero = []
    for (let i = 0; i < this.data.books.length; i++) zero.push(0)

    if (!moved) {
      this.setData({ dragIdx: -1, dragDy: 0, shifts: zero })
      this.openOrderMenu(from)
      return
    }

    // 其余账本保持相对次序，把被拖的插到目标位置；此时视觉位置与最终位置一致，不会跳
    const list = this.data.books.slice()
    const item = list.splice(from, 1)[0]
    list.splice(to, 0, item)
    const self = this
    this.setData({ books: list, dragIdx: -1, dragDy: 0, shifts: zero }, function () {
      self.persistOrder()
    })
  },

  onGripCancel() {
    this.__endAt = Date.now()
    if (!this.__drag) return
    this.__drag = null
    const zero = []
    for (let i = 0; i < this.data.books.length; i++) zero.push(0)
    this.setData({ dragIdx: -1, dragDy: 0, shifts: zero })
  },

  // 兜底：万一某些机型 catchtouch 系列没派发，单击手柄也能排序
  onGripTap(e) {
    if (Date.now() - (this.__endAt || 0) < 600) return
    const idx = Number(e.currentTarget.dataset.idx)
    if (!isNaN(idx)) this.openOrderMenu(idx)
  },

  persistOrder() {
    const self = this
    const names = this.data.books.map(function (b) { return b.name })
    if (!names.length) return
    api.bookOrder(names).then(function () {
      wx.showToast({ title: '顺序已保存', icon: 'success' })
    }).catch(function (err) {
      const msg = (err && err.msg) || '顺序保存失败'
      // 404 / 接口不存在 = NAS 上的服务端还是旧版本，重启应用才生效
      if (/404|不存在/.test(msg)) {
        wx.showModal({
          title: '排序没生效',
          content: 'NAS 上的服务端版本较旧，缺少排序接口。请在飞牛应用中心把「日记账本」停止后再启动，然后回来重试。',
          showCancel: false
        })
      } else {
        wx.showToast({ title: msg, icon: 'none' })
      }
      self.loadBooks()
    })
  },

  openOrderMenu(idx) {
    const n = this.data.books.length
    const opts = []
    const steps = []
    if (idx > 0) { opts.push('上移一格'); steps.push(-1) }
    if (idx < n - 1) { opts.push('下移一格'); steps.push(1) }
    if (idx > 1) { opts.push('移到最前'); steps.push(-idx) }
    if (idx < n - 2) { opts.push('移到最后'); steps.push(n - 1 - idx) }
    if (!opts.length) return
    const self = this
    wx.showActionSheet({
      itemList: opts,
      success: function (r) {
        const step = steps[r.tapIndex]
        if (!step) return
        const list = self.data.books.slice()
        const item = list.splice(idx, 1)[0]
        list.splice(idx + step, 0, item)
        self.setData({ books: list }, function () {
          self.persistOrder()
        })
      }
    })
  },

  // ---------- 分类候选 ----------
  loadCats() {
    const self = this
    this.setData({ catLoading: true })
    return api.accountCategories().then(function (res) {
      const d = (res && res.data) || {}
      self.__all = { expense: d.expense || [], income: d.income || [] }
      self.setData({ catLoading: false })
      self.applyCats()
    }).catch(function () {
      self.__all = { expense: [], income: [] }
      self.setData({ catLoading: false, cats: [] })
    })
  },

  applyCats() {
    const all = this.__all || { expense: [], income: [] }
    this.setData({
      cats: (all[this.data.ckind] || []).map(function (c) {
        return { id: c.id, name: c.name, count: c.count || 0 }
      })
    })
  },

  switchCatKind(e) {
    const kind = e.currentTarget.dataset.kind
    if (kind === this.data.ckind) {
      return
    }
    this.setData({ ckind: kind, newCatName: '' })
    this.applyCats()
  },

  onNewCatInput(e) {
    this.setData({ newCatName: e.detail.value })
  },

  addCat() {
    const self = this
    const name = (this.data.newCatName || '').trim()
    if (!name) {
      wx.showToast({ title: '写个分类名', icon: 'none' })
      return
    }
    api.accountCategoryAdd({ kind: this.data.ckind, name: name }).then(function () {
      wx.showToast({ title: '已添加', icon: 'success' })
      self.setData({ newCatName: '' })
      return self.loadCats()
    }).catch(function (e) {
      wx.showToast({ title: (e && e.msg) || '添加失败', icon: 'none' })
    })
  },

  renameCat(e) {
    const self = this
    const id = e.currentTarget.dataset.id
    const name = e.currentTarget.dataset.name
    wx.showModal({
      title: '分类改名',
      editable: true,
      placeholderText: '新名字',
      content: name,
      success: function (r) {
        if (!r.confirm) return
        const nn = (r.content || '').trim()
        if (!nn || nn === name) return
        api.accountCategoryRename(id, nn).then(function () {
          wx.showToast({ title: '已改名', icon: 'success' })
          self.loadCats()
        }).catch(function (err) {
          wx.showToast({ title: (err && err.msg) || '改名失败', icon: 'none' })
        })
      }
    })
  },

  deleteCat(e) {
    const self = this
    const id = e.currentTarget.dataset.id
    const name = e.currentTarget.dataset.name
    const count = Number(e.currentTarget.dataset.count || 0)
    const extra = count > 0 ? '已有 ' + count + ' 笔用这个名字，历史账目还是原来的分类名，不会变。' : ''
    wx.showModal({
      title: '删除分类「' + name + '」？',
      content: extra + '删掉后下次记账就不再出现它了。',
      confirmText: '删除',
      confirmColor: '#e5533d',
      success: function (r) {
        if (!r.confirm) return
        api.accountCategoryDelete(id).then(function () {
          wx.showToast({ title: '已删除', icon: 'success' })
          self.loadCats()
        }).catch(function (err) {
          wx.showToast({ title: (err && err.msg) || '删除失败', icon: 'none' })
        })
      }
    })
  }
})
