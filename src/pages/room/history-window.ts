export interface HistoryWindowRow<T> {
  row: T
  index: number
  slot: number
}

export interface HistoryWindowProjection<T> {
  start: number
  end: number
  topHeight: number
  bottomHeight: number
  rows: HistoryWindowRow<T>[]
}

export function adjustHistoryScrollAfterRemoval(
  scrollTop: number,
  anchorStart: number,
  removedIndices: number[],
  measuredHeights: Map<number, number>,
  estimate: number,
) {
  const fallback = Math.max(1, estimate)
  const removedHeight = removedIndices
    .filter((index) => index < anchorStart)
    .reduce((sum, index) => sum + (measuredHeights.get(index) ?? fallback), 0)
  return Math.max(0, (Number(scrollTop) || 0) - removedHeight)
}

export function projectHistoryWindow<T>(
  items: T[],
  scrollTop: number,
  measuredHeights: Map<number, number>,
  options: { estimate: number; slotCount: number; overscan: number } = { estimate: 150, slotCount: 8, overscan: 2 },
): HistoryWindowProjection<T> {
  if (!items.length) return { start: 0, end: 0, topHeight: 0, bottomHeight: 0, rows: [] }
  const estimate = Math.max(1, options.estimate)
  const slotCount = Math.max(1, options.slotCount)
  const overscan = Math.max(0, options.overscan)
  const clamped = Math.max(0, Number(scrollTop) || 0)
  const heightAt = (index: number) => measuredHeights.get(index) ?? estimate
  const prefixHeight = (limit: number) => {
    let total = 0
    for (let index = 0; index < limit; index++) total += heightAt(index)
    return total
  }
  // 由真实测量高度定位锚点，避免长标题或展开详情后滚动位置漂移。
  let anchor = items.length - 1
  let offset = 0
  for (let index = 0; index < items.length; index++) {
    const next = offset + heightAt(index)
    if (clamped < next) {
      anchor = index
      break
    }
    offset = next
  }
  const start = Math.min(items.length - 1, Math.max(0, anchor - overscan))
  const end = Math.min(items.length, start + slotCount)
  const totalHeight = prefixHeight(items.length)
  const topHeight = prefixHeight(start)
  const bottomHeight = Math.max(0, totalHeight - prefixHeight(end))
  return {
    start, end, topHeight, bottomHeight,
    rows: items.slice(start, end).map((row, offset) => ({ row, index: start + offset, slot: offset })),
  }
}
