// 1.20.4：分类自定义页（记一笔里的「自定义」进来）
// 能做的事：加分类、改名、删除、手动上下移排序、一键恢复按常用排序
const api = require('../../../utils/api')
const req = require('../../../utils/request')

Page({
  data: {
    kind: 'expense',
    cats: [],
    manual: false,
    loading: false,
    newName: '',
    saving: false
  },

  onLoad(opt) {
    const kind = (opt && opt.kind) === 'income' ? 'income' : 'expense'
    this.setData({ kind: kind, newName: '' })
  },

  onShow() {
    const self = this
    req.ensureLogin().then(function () {
      self.loadCats()
    }).catch(function (e) {
      if (e && e.code === 'need_login') {
        wx.reLaunch({ url: '/pages/login/login' })
      }
    })
  },

  loadCats() {
    const self = this
    this.setData({ loading: true })
    return api.accountCategories().then(function (res) {
      const d = (res && res.data) || {}
      const man = d.manual || {}
      self.__all = { expense: d.expense || [], income: d.income || [] }
      self.applyCats(man)
    }).catch(function (e) {
      self.setData({ loading: false, cats: [] })
      wx.showToast({ title: (e && e.msg) || '分类加载失败', icon: 'none' })
    })
  },

  // manual 为真时按服务端顺序原样展示；否则按记账笔数从多到少
  applyCats(man) {
    const all = this.__all || { expense: [], income: [] }
    const m = man || this.__manual || {}
    this.__manual = m
    const kind = this.data.kind
    let list = (all[kind] || []).map(function (c) {
      return { id: c.id, name: c.name, count: c.count || 0 }
    })
    if (!m[kind]) {
      list = list.slice().sort(function (a, b) {
        if ((b.count || 0) !== (a.count || 0)) {
          return (b.count || 0) - (a.count || 0)
        }
        return 0
      })
    }
    this.setData({ cats: list, manual: !!m[kind], loading: false })
  },

  switchKind(e) {
    const kind = e.currentTarget.dataset.kind
    if (kind === this.data.kind) {
      return
    }
    this.setData({ kind: kind, newName: '' })
    this.applyCats(this.__manual)
  },

  onNewName(e) {
    this.setData({ newName: e.detail.value })
  },

  addCat() {
    const self = this
    const name = (this.data.newName || '').trim()
    if (!name) {
      wx.showToast({ title: '写个分类名', icon: 'none' })
      return
    }
    if (name.length > 12) {
      wx.showToast({ title: '最多 12 个字', icon: 'none' })
      return
    }
    api.accountCategoryAdd({ kind: this.data.kind, name: name }).then(function () {
      wx.showToast({ title: '已添加', icon: 'success' })
      self.setData({ newName: '' })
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
    const extra = count > 0 ? '已有 ' + count + ' 笔记在这类上，历史账目还是原来的分类名，不会变。' : ''
    wx.showModal({
      title: '删除「' + name + '」？',
      content: extra + '删掉后记一笔时就不再出现它了。',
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
  },

  // dir: -1 上移，1 下移
  moveCat(e) {
    const self = this
    const id = Number(e.currentTarget.dataset.id)
    const dir = Number(e.currentTarget.dataset.dir)
    const list = (this.data.cats || []).slice()
    let idx = -1
    for (let i = 0; i < list.length; i++) {
      if (Number(list[i].id) === id) {
        idx = i
        break
      }
    }
    if (idx < 0) return
    const to = idx + dir
    if (to < 0 || to >= list.length) return
    const tmp = list[idx]
    list[idx] = list[to]
    list[to] = tmp
    // 先本地生效，再写库，手感不卡
    this.setData({ cats: list, manual: true, saving: true })
    this.saveOrder(list)
  },

  saveOrder(list) {
    const self = this
    const ids = (list || []).map(function (c) { return c.id })
    api.accountCategoryOrder(this.data.kind, ids).then(function (res) {
      const d = (res && res.data) || {}
      self.__all = { expense: d.expense || [], income: d.income || [] }
      self.applyCats(d.manual || {})
      self.setData({ saving: false })
    }).catch(function (e) {
      self.setData({ saving: false })
      wx.showToast({ title: (e && e.msg) || '排序保存失败', icon: 'none' })
      self.loadCats()
    })
  },

  resetOrder() {
    const self = this
    wx.showModal({
      title: '恢复按常用排序？',
      content: '会改成按每个分类的记账笔数从多到少排，笔数一样时保持你现在的先后。',
      success: function (r) {
        if (!r.confirm) return
        api.accountCategoryReset(self.data.kind).then(function (res) {
          const d = (res && res.data) || {}
          self.__all = { expense: d.expense || [], income: d.income || [] }
          self.applyCats(d.manual || {})
          wx.showToast({ title: '已恢复', icon: 'success' })
        }).catch(function (e) {
          wx.showToast({ title: (e && e.msg) || '恢复失败', icon: 'none' })
        })
      }
    })
  }
})
