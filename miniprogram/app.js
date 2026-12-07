App({
  globalData: {
    version: '',
    pendingAccountDate: ''
  },

  onLaunch() {
    // 不在启动阶段发请求：各页面 onLoad 里按需 ensureLogin，避免冷启动比接口还慢
  },

  onShow() {}
})
