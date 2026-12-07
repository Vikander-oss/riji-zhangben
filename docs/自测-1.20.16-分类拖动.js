// 1.20.16 分类标签拖动自测（Node 桩化，不依赖开发者工具）
// 覆盖：按下即拖（不再等长按）、4px 阈值、未量到格子不误判、松手落位与保存、gripPress 按下态
const path = require('path')
const Module = require('module')

const ROOT = 'D:\\Program Files\\fnAPP\\日历账本\\miniprogram'
const results = []
function ok(name, cond, extra) {
  results.push({ name, pass: !!cond, extra: extra || '' })
}

// ---------- 桩：wx ----------
const calls = { toast: [], vibrate: 0, saved: [] }
let cellRects = []
let gridRect = { left: 16, top: 600, right: 339, bottom: 1000, width: 323, height: 400 }

global.wx = {
  createSelectorQuery() {
    const obj = {
      in() { return obj },
      select() { return obj },
      selectAll() { return obj },
      boundingClientRect(cb) { if (cb) cb(); return obj },
      exec(cb) { cb([gridRect, cellRects]) }
    }
    return obj
  },
  vibrateShort() { calls.vibrate++ },
  showToast(o) { calls.toast.push(o && o.title) },
  showModal() {},
  showActionSheet() {},
  getSystemInfoSync() { return { windowWidth: 375, windowHeight: 812, pixelRatio: 2 } },
  getStorageSync() { return '' },
  setStorageSync() {},
  nextTick(fn) { fn && fn() }
}
global.getApp = () => ({ globalData: {} })
global.getCurrentPages = () => []

// ---------- 桩：utils ----------
const stubApi = {
  accountCategoryOrder(type, ids) {
    calls.saved.push({ type, ids: ids.slice() })
    return Promise.resolve({ ok: true })
  },
  accountCategories() { return Promise.resolve({ ok: true }) },
  accountList() { return Promise.resolve({ ok: true, items: [], total: 0 }) },
  bookList() { return Promise.resolve({ ok: true, books: [] }) }
}
const cache = {}
const origLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request.indexOf('/utils/') >= 0) {
    if (request.indexOf('api') >= 0) return stubApi
    return cache[request] || (cache[request] = {})
  }
  return origLoad.apply(this, arguments)
}

// ---------- 载入页面定义 ----------
let pageDef = null
global.Page = function (def) { pageDef = def }

function loadPage(rel) {
  pageDef = null
  const p = path.join(ROOT, rel)
  delete require.cache[p]
  require(p)
  if (!pageDef) throw new Error('没抓到 Page 定义: ' + rel)
  return pageDef
}

function makeInst(def, extra) {
  const inst = Object.create(def)
  inst.data = Object.assign({}, def.data || {}, extra || {})
  inst.__sets = []
  inst.__catRows = {}
  inst.__catsAll = {}
  inst.__catNames = {}
  inst.setData = function (obj, cb) {
    this.__sets.push(obj)
    Object.assign(this.data, obj)
    if (obj && obj.editCats) this.__lastEditCats = obj.editCats.map(x => x.name).join(',')
    if (cb) cb()
  }
  return inst
}

// 3 列 2 行，格子 105×38，gap 6
function buildRects(n) {
  const out = []
  const W = 105, H = 38, GAP = 6, LEFT = 16, TOP = 600
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / 3), c = i % 3
    const left = LEFT + c * (W + GAP)
    const top = TOP + r * (H + GAP)
    out.push({ left, right: left + W, top, bottom: top + H, width: W, height: H })
  }
  return out
}
function centerOf(rect) {
  return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 }
}
function touchAt(p) { return { touches: [{ clientX: p.x, clientY: p.y }] } }
function ev(i, p) { return { currentTarget: { dataset: { index: i } }, touches: [{ clientX: p.x, clientY: p.y }] } }

const CATS = [
  { id: 1, name: '餐饮' }, { id: 2, name: '买菜' }, { id: 3, name: '交通' },
  { id: 4, name: '购物' }, { id: 5, name: '居住' }, { id: 6, name: '其他' }
]

function resetCalls() { calls.toast = []; calls.vibrate = 0; calls.saved = [] }

async function testPage(label, rel) {
  const def = loadPage(rel)

  // 1) 按下即拖：同一次事件循环里移动 8px，不等 80ms 也要激活
  resetCalls()
  cellRects = buildRects(CATS.length)
  let inst = makeInst(def, { catEdit: true, editCats: CATS.map(x => ({ ...x })), editorType: 'expense' })
  const p0 = centerOf(cellRects[0])
  inst.onCatGripStart(ev(0, p0))
  ok(label + ' · 按下后进入按下态', inst.data.gripPress === 0, 'gripPress=' + inst.data.gripPress)
  const p3 = centerOf(cellRects[3])
  inst.onCatGripMove(touchAt({ x: p0.x + 4, y: p0.y + 8 }))
  ok(label + ' · 手指一动就激活（不等长按）', inst.__drag && inst.__drag.active === true, 'active=' + (inst.__drag && inst.__drag.active))
  ok(label + ' · 激活有震动反馈', calls.vibrate >= 1, 'vibrate=' + calls.vibrate)
  inst.onCatGripMove(touchAt(p3))
  ok(label + ' · 拖到第 4 格落位', inst.__drag && inst.__drag.to === 3, 'to=' + (inst.__drag && inst.__drag.to))
  inst.onCatGripEnd()
  await new Promise(r => setTimeout(r, 0))
  const order1 = inst.data.editCats.map(x => x.name).join(',')
  ok(label + ' · 松手后顺序正确', order1 === '买菜,交通,购物,餐饮,居住,其他', order1)
  ok(label + ' · 松手后清按下态', inst.data.gripPress === -1, 'gripPress=' + inst.data.gripPress)
  ok(label + ' · 顺序已提交后端', calls.saved.length === 1 && calls.saved[0].ids.join(',') === '2,3,4,1,5,6', JSON.stringify(calls.saved))
  ok(label + ' · 有保存成功提示', (calls.toast || []).indexOf('顺序已保存') >= 0, JSON.stringify(calls.toast))

  // 2) 移动不足 4px：不激活，不排序
  resetCalls()
  cellRects = buildRects(CATS.length)
  inst = makeInst(def, { catEdit: true, editCats: CATS.map(x => ({ ...x })), editorType: 'expense' })
  inst.onCatGripStart(ev(1, p0))
  inst.onCatGripMove(touchAt({ x: p0.x + 2, y: p0.y + 2 }))
  ok(label + ' · 抖动 2px 不误触发', !inst.__drag || inst.__drag.active === false, 'active=' + (inst.__drag && inst.__drag.active))
  inst.onCatGripEnd()
  ok(label + ' · 轻点手柄不改顺序', inst.data.editCats.map(x => x.id).join(',') === '1,2,3,4,5,6' && calls.saved.length === 0, JSON.stringify(calls.saved))

  // 3) 80ms 计时到点也激活（手指不动就直接拖）
  resetCalls()
  cellRects = buildRects(CATS.length)
  inst = makeInst(def, { catEdit: true, editCats: CATS.map(x => ({ ...x })), editorType: 'expense' })
  inst.onCatGripStart(ev(2, p0))
  await new Promise(r => setTimeout(r, 110))
  ok(label + ' · 按住 80ms 自动激活', inst.__drag && inst.__drag.active === true, 'active=' + (inst.__drag && inst.__drag.active))
  inst.onCatGripEnd()

  // 4) 还没量到格子时拖动：不能误判成第 1 格
  resetCalls()
  cellRects = []
  inst = makeInst(def, { catEdit: true, editCats: CATS.map(x => ({ ...x })), editorType: 'expense' })
  inst.onCatGripStart(ev(4, p0))
  inst.onCatGripMove(touchAt({ x: p0.x + 20, y: p0.y + 30 }))
  ok(label + ' · 未量到格子时保持原位', inst.__drag && inst.__drag.to === 4, 'to=' + (inst.__drag && inst.__drag.to))
  inst.onCatGripEnd()
  ok(label + ' · 未量到格子不会乱序', inst.data.editCats.map(x => x.id).join(',') === '1,2,3,4,5,6', inst.data.editCats.map(x => x.id).join(','))

  // 5) 从第 2 格往上拖到第 1 格
  resetCalls()
  cellRects = buildRects(CATS.length)
  inst = makeInst(def, { catEdit: true, editCats: CATS.map(x => ({ ...x })), editorType: 'expense' })
  const p1 = centerOf(cellRects[1])
  inst.onCatGripStart(ev(1, p1))
  inst.onCatGripMove(touchAt({ x: p1.x - 110, y: p1.y }))
  inst.onCatGripEnd()
  ok(label + ' · 往上拖一格顺序正确', inst.data.editCats.map(x => x.name).join(',') === '买菜,餐饮,交通,购物,居住,其他', inst.data.editCats.map(x => x.name).join(','))

  // 6) 拖到最后一格
  resetCalls()
  cellRects = buildRects(CATS.length)
  inst = makeInst(def, { catEdit: true, editCats: CATS.map(x => ({ ...x })), editorType: 'expense' })
  inst.onCatGripStart(ev(0, centerOf(cellRects[0])))
  inst.onCatGripMove(touchAt({ x: centerOf(cellRects[5]).x, y: centerOf(cellRects[5]).y }))
  inst.onCatGripEnd()
  ok(label + ' · 拖到末尾顺序正确', inst.data.editCats.map(x => x.name).join(',') === '买菜,交通,购物,居住,其他,餐饮', inst.data.editCats.map(x => x.name).join(','))
}

;(async () => {
  try {
    await testPage('账本页记一笔', 'pages/account/account.js')
    await testPage('主页当天弹层', 'pages/home/home.js')
  } catch (e) {
    results.push({ name: '运行异常', pass: false, extra: e && e.stack })
  }
  let bad = 0
  results.forEach(r => {
    if (!r.pass) bad++
    console.log((r.pass ? 'PASS  ' : 'FAIL  ') + r.name + (r.pass ? '' : '  → ' + r.extra))
  })
  console.log('\n合计 ' + results.length + ' 项，失败 ' + bad + ' 项')
  process.exit(bad ? 1 : 0)
})()
