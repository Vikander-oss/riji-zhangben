// 金额与文本格式化
function money(v) {
  const n = Number(v || 0)
  const neg = n < 0
  const abs = Math.abs(n)
  const fixed = abs.toFixed(2)
  const parts = fixed.split('.')
  const intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return (neg ? '-' : '') + intPart + '.' + parts[1]
}

// 格子里的金额要短：整数就不带小数，有零头保留两位
function moneyShort(v) {
  const n = Number(v || 0)
  if (!n) {
    return ''
  }
  if (Math.abs(n - Math.round(n)) < 0.005) {
    return String(Math.round(n))
  }
  return n.toFixed(2)
}

function signedMoney(type, amount) {
  return (type === 'income' ? '+' : '−') + money(amount)
}

function clampText(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) : t
}

module.exports = {
  money: money,
  moneyShort: moneyShort,
  signedMoney: signedMoney,
  clampText: clampText
}
