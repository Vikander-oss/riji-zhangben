// 服务通知：只负责微信订阅弹窗与 wx.login code，不再做微信账号绑定。

function loginCode() {
  return new Promise(function (resolve, reject) {
    wx.login({
      success: function (r) {
        if (!r.code) {
          reject({ code: 'wx_login', msg: '微信登录失败，拿不到 code' })
          return
        }
        resolve(r.code)
      },
      fail: function (e) {
        reject({ code: 'wx_login', msg: (e && e.errMsg) || '微信登录失败' })
      }
    })
  })
}

// 订阅消息授权：一次授权 = 服务端可推一条
function askSubscribe(tmplIds) {
  return new Promise(function (resolve, reject) {
    if (!tmplIds || !tmplIds.length) {
      reject({ code: 'no_tpl', msg: '还没配置模板 ID' })
      return
    }
    if (!wx.requestSubscribeMessage) {
      reject({ code: 'unsupported', msg: '当前微信版本不支持订阅消息' })
      return
    }
    wx.requestSubscribeMessage({
      tmplIds: tmplIds,
      success: function (r) {
        const accepted = tmplIds.filter(function (id) {
          return r[id] === 'accept'
        })
        resolve({ accepted: accepted, raw: r })
      },
      fail: function (e) {
        const msg = (e && e.errMsg) || '订阅失败'
        if (msg.indexOf('No template data return') >= 0 || msg.indexOf('template id') >= 0) {
          reject({
            code: 'no_tpl_data',
            msg: '模板 ID 对不上：这个小程序后台里没有这条模板。到公众平台「订阅消息 → 我的模板」重新复制模板 ID，填到「微信参数」里保存后再订阅。'
          })
          return
        }
        if (msg.indexOf('cancel') >= 0) {
          reject({ code: 'cancel', msg: '你在弹窗里点了拒绝，再点一次「订阅提醒」重新授权就行。' })
          return
        }
        reject({ code: 'sub_fail', msg: msg })
      }
    })
  })
}

function isAlwaysAccepted(tmplId) {
  return new Promise(function (resolve) {
    if (!wx.getSetting || !tmplId) {
      resolve(false)
      return
    }
    wx.getSetting({
      withSubscriptions: true,
      success: function (res) {
        const s = res.subscriptionsSetting || {}
        const items = s.itemSettings || {}
        resolve(s.mainSwitch !== false && items[tmplId] === 'accept')
      },
      fail: function () { resolve(false) }
    })
  })
}

// 微信侧这条模板的真实开关状态。
// accept=允许；reject=拒绝（勾过「总是保持」时会一直静默拒绝，点订阅也不弹窗）；unset=没选过。
function subState(tmplId) {
  return new Promise(function (resolve) {
    if (!wx.getSetting || !tmplId) {
      resolve({ main: true, state: 'unset', known: false })
      return
    }
    wx.getSetting({
      withSubscriptions: true,
      success: function (res) {
        const s = res.subscriptionsSetting || {}
        const items = s.itemSettings || {}
        resolve({
          main: s.mainSwitch !== false,
          state: items[tmplId] || 'unset',
          known: true
        })
      },
      fail: function () { resolve({ main: true, state: 'unset', known: false }) }
    })
  })
}

// 订阅由用户自己点：一次点击只换一次弹窗、只 +1 条，不做静默批量补满。
module.exports = {
  loginCode: loginCode,
  askSubscribe: askSubscribe,
  isAlwaysAccepted: isAlwaysAccepted,
  subState: subState
}
