// 2026-12-29 核对表第 7 节。按原表独立记录主番编号、标签小计和不计项编号。
// 门前清 = 59，单钓 = 79，同刻 = 63。固定来源见 README。
const reference = [
  [1, 88, [38, 65, 66, 48]], [2, 88, [54, 67]], [3, 88, [49]], [4, 88, [22, 59, 56]],
  [5, 88, [48, 79]], [6, 88, [22, 19, 60]], [7, 88, [51, 59, 56, 79]],
  [8, 64, [48, 18, 63, 76]], [9, 64, [38]], [10, 64, [67]], [11, 64, [48]],
  [12, 64, [59, 48, 56]], [13, 64, [72, 69, 22, 60, 75]],
  [14, 48, [24, 69, 68]], [15, 48, [23, 48]], [18, 32, [48, 73]],
  [19, 24, [59, 56, 79]], [20, 24, [51, 56, 79]], [21, 24, [48, 61]], [22, 24, [76]],
  [23, 24, [24, 69]], [24, 24, [23]], [25, 24, [36]], [26, 24, [61]], [27, 24, [37]],
  [29, 16, [70, 72, 60, 76]], [31, 16, [61]], [34, 12, [51, 56, 79]],
  [36, 12, [76]], [37, 12, [76]], [40, 8, [75]], [41, 8, [70]], [44, 8, [80]],
  [46, 8, [80]], [47, 8, [58]], [52, 6, [79]], [60, 2, [76]],
]
export const referencePairs = reference.flatMap(([parent, total, children]) =>
  children.map(child => ({ parent, child, total })))

// 核对表第 4 节额外 39 项中，去掉 6 项允许缺一门的关系，以及 4 项无法凭标签决定的幺九刻。
export const extraExclusions = {
  1: [73], 6: [56, 59, 79], 8: [55, 73], 10: [54], 11: [55, 73],
  13: [19, 70, 71, 76], 14: [70, 71, 72], 16: [69, 70, 71, 72], 18: [55], 20: [59],
  25: [76], 27: [76], 29: [69, 71], 34: [59], 53: [64], 54: [67],
}

const excluded = new Set(referencePairs.map(row => row.parent + '/' + row.child))
for (const [parent, children] of Object.entries(extraExclusions)) {
  for (const child of children) excluded.add(parent + '/' + child)
}

// 双标签的预期独立于项目的规则表和校验函数。
export function expectedPair(a, b) {
  const flower = Number(a.id === 81 || b.id === 81)
  const sameGroup = [[5, 17, 53, 57, 62, 74, 82], [12, 33, 64], [77, 78, 79]]
    .some(ids => ids.includes(a.id) && ids.includes(b.id))
  const exclusive = sameGroup || excluded.has(a.id + '/' + b.id) || excluded.has(b.id + '/' + a.id)
  const noFan = a.id === 43 || b.id === 43
  const total = noFan ? 8 + flower : exclusive ? Math.max(a.fan, b.fan) : a.fan + b.fan
  return { total, suggested: Math.max(8 + flower, total), conflict: exclusive || (noFan && !flower) }
}
