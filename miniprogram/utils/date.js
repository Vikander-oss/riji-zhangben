// 日期工具。iOS 上 new Date('2026-12-01') 会得到 Invalid Date，
// 所以统一用 parseDate() 把「-」换成「/」再解析。
function pad(n) {
  return n < 10 ? '0' + n : '' + n
}

function toStr(y, m, d) {
  return y + '-' + pad(m) + '-' + pad(d)
}

function parseDate(s) {
  if (!s) {
    return new Date()
  }
  if (s instanceof Date) {
    return s
  }
  return new Date(String(s).replace(/-/g, '/'))
}

function todayStr() {
  const t = new Date()
  return toStr(t.getFullYear(), t.getMonth() + 1, t.getDate())
}

function daysInMonth(y, m) {
  return new Date(y, m, 0).getDate()
}

// 周一记 0，周日记 6，用来和「一二三四五六日」表头对齐
function weekdayIndexMon(y, m, d) {
  const w = new Date(y, m - 1, d).getDay()
  return (w + 6) % 7
}

const WEEK_CN = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

function weekdayCN(s) {
  return WEEK_CN[parseDate(s).getDay()]
}

function monthLabel(y, m) {
  return y + ' 年 ' + m + ' 月'
}

function shiftMonth(y, m, delta) {
  let ny = y
  let nm = m + delta
  while (nm < 1) {
    nm += 12
    ny -= 1
  }
  while (nm > 12) {
    nm -= 12
    ny += 1
  }
  return { year: ny, month: nm }
}

module.exports = {
  pad: pad,
  toStr: toStr,
  parseDate: parseDate,
  todayStr: todayStr,
  daysInMonth: daysInMonth,
  weekdayIndexMon: weekdayIndexMon,
  weekdayCN: weekdayCN,
  monthLabel: monthLabel,
  shiftMonth: shiftMonth
}
