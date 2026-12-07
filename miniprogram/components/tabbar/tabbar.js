// 自绘底栏：主页是根页面，日记 / 账本 / 我的 都是主页的子页
// 这样在子页按返回键（安卓物理键或左上角箭头）天然回到主页，不再直接退出小程序
const ROUTES = {
  home: '/pages/home/home',
  diary: '/pages/diary/diary',
  account: '/pages/account/account',
  mine: '/pages/mine/mine'
}

Component({
  properties: {
    active: { type: String, value: 'home' }
  },

  data: {
    items: [
      { key: 'home', text: '主页', off: 'tab-home.png', on: 'tab-home-on.png' },
      { key: 'diary', text: '日记', off: 'tab-diary.png', on: 'tab-diary-on.png' },
      { key: 'account', text: '账本', off: 'tab-acc.png', on: 'tab-acc-on.png' },
      { key: 'mine', text: '我的', off: 'tab-me.png', on: 'tab-me-on.png' }
    ]
  },

  methods: {
    go(e) {
      const key = e.currentTarget.dataset.key
      if (!key || key === this.data.active) {
        return
      }
      const url = ROUTES[key]
      const stack = getCurrentPages()
      const depth = stack.length

      if (key === 'home') {
        if (depth > 1) {
          wx.navigateBack({ delta: 1 })
        } else {
          wx.reLaunch({ url: url })
        }
        return
      }

      if (depth <= 1) {
        // 从主页进子页：入栈一层
        wx.navigateTo({
          url: url,
          fail() {
            wx.redirectTo({ url: url })
          }
        })
      } else {
        // 已在子页之间切换：替换当前子页，栈深始终 2，返回一定回主页
        wx.redirectTo({
          url: url,
          fail() {
            wx.reLaunch({ url: url })
          }
        })
      }
    }
  }
})
