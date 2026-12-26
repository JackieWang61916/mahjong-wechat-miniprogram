const { penaltyTotals } = require('./scoring/penalties.js')

// 旧版只读取 adjustments。只在返回旧客户端的副本中合并，数据库仍保留原始明细。
function legacyRound(round) {
  if (!round?.penalties?.length) return round
  const { penalties, ...copy } = round
  copy.adjustments = penaltyTotals(penalties).map((value, seat) => round.adjustments[seat] + value)
  return copy
}

function legacyView(view) {
  if (!view) return view
  if (Array.isArray(view)) return view.map(legacyView)
  if (view.match?.records?.some(row => row.penalties?.length)) {
    return { ...view, match: { ...view.match, records: view.match.records.map(legacyRound) } }
  }
  if (view.delta) return { ...view, delta: { ...view.delta, record: legacyRound(view.delta.record) } }
  if (view.snapshot) return { ...view, snapshot: legacyView(view.snapshot) }
  if (view.items) return { ...view, items: view.items.map(legacyView) }
  return view
}

function legacyResult(result) {
  return result.ok ? { ...result, data: legacyView(result.data) } : legacyView(result)
}

module.exports = { legacyResult }
