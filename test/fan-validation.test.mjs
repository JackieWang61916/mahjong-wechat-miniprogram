import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
after(() => vite.close())
const { FAN_NOT_COUNTED_BY, FAN_SHORTCUTS, fanSelectionConflict, validateFanSelection } = await vite.ssrLoadModule('/src/core/fan-validation.ts')
const { FAN_OPTIONS } = await vite.ssrLoadModule('/src/core/fans.ts')

test('番种组合自动去重并计算最低建议番数', () => {
  const result = validateFanSelection([59, 59, 60], 8)
  assert.deepEqual(result.normalizedIds, [59, 60])
  assert.equal(result.total, 4)
  assert.equal(result.suggestedFan, 8)
  assert.equal(result.ok, true)
  assert.ok(result.warnings.some(({ code }) => code === 'duplicate-id'))
})

test('主体番种覆盖的低级番只提示不重复计分，无番和会排除其他标签', () => {
  const covered = validateFanSelection([1, 38, 48], 88)
  assert.equal(covered.ok, true)
  assert.deepEqual(covered.effectiveIds, [1])
  assert.equal(covered.total, 88)
  assert.ok(covered.warnings.some(({ code }) => code === 'not-counted'))
  const noFan = validateFanSelection([43, 59], 8)
  assert.equal(noFan.ok, true)
  assert.deepEqual(noFan.effectiveIds, [43])
  assert.ok(noFan.warnings.some(({ code }) => code === 'no-fan-exclusive'))
})

test('非法编号和番数不足会提示修正，手填更高番数会提示复核', () => {
  const invalid = validateFanSelection([999], 8)
  assert.equal(invalid.ok, false)
  assert.ok(invalid.errors.some(({ code }) => code === 'invalid-id'))
  const tooLow = validateFanSelection([1], 8)
  assert.ok(tooLow.errors.some(({ code }) => code === 'fan-too-low'))
  const mayMiss = validateFanSelection([59], 12)
  assert.equal(mayMiss.ok, true)
  assert.ok(mayMiss.warnings.some(({ code }) => code === 'fan-may-miss'))
})

test('常用快捷组合使用同一套番种 ID', () => {
  assert.deepEqual(FAN_SHORTCUTS.map(({ id }) => id), ['men-qing-ping-he', 'men-qing-duan-yao', 'no-fan'])
  assert.equal(validateFanSelection(FAN_SHORTCUTS[0].fanIds, 8).ok, true)
})

test('补充细则新增14个番种和杠类、暗刻类计数上限', () => {
  assert.deepEqual(FAN_OPTIONS.filter(({ id }) => id >= 69).map(({ id }) => id).sort((a, b) => a - b),
    Array.from({ length: 14 }, (_, index) => index + 69))
  assert.equal(FAN_OPTIONS.find(({ id }) => id === 82).name, '明暗杠')
  const kongs = validateFanSelection([5, 17, 53, 57, 62, 74, 82], 88)
  assert.equal(kongs.effectiveIds.length, 1)
  assert.ok(kongs.warnings.some(({ code }) => code === 'group-cap'))
  const waits = validateFanSelection([77, 78, 79], 8)
  assert.equal(waits.effectiveIds.length, 1)
  const sequence = validateFanSelection([14, 69, 70, 71, 72], 48)
  assert.deepEqual(sequence.effectiveIds, [14])
  const green = validateFanSelection([3, 49], 88)
  assert.deepEqual(green.effectiveIds, [3])
})

test('所有不计番和计数上限关系共用一个互斥提示判定', () => {
  assert.equal(fanSelectionConflict([1], 38), true)
  assert.equal(fanSelectionConflict([5], 17), true)
  assert.equal(fanSelectionConflict([14], 69), true)
  assert.equal(fanSelectionConflict([59], 69), false)
  assert.equal(fanSelectionConflict([1, 38], 38), false)
})

test('互斥提示只使用一个通用确认框并防止并发弹窗', async (t) => {
  const { confirmFanSelection } = await vite.ssrLoadModule('/src/adapters/feedback.ts')
  const calls = []
  globalThis.uni = {
    showModal(options) {
      calls.push(options)
      options.success({ confirm: false })
      options.complete()
    },
  }
  t.after(() => { delete globalThis.uni })
  assert.equal(await confirmFanSelection(), false)
  assert.equal(await confirmFanSelection(), false)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].title, '番种提示')
  assert.match(calls[0].content, /重复计分关系/)
})

test('68 个应用番种与官方不计番映射逐项覆盖', () => {
  assert.equal(FAN_OPTIONS.length, 82)
  assert.deepEqual(FAN_OPTIONS.map(({ id }) => id).sort((a, b) => a - b), Array.from({ length: 82 }, (_, index) => index + 1))
  const expected = {
    1: [38, 48, 65, 66, 73], 2: [54, 67, 73, 75], 3: [49], 4: [22, 56, 59], 6: [22, 56, 59, 79], 7: [51, 56, 59, 79],
    8: [48, 55, 63, 73, 76], 9: [38, 73], 10: [54, 67, 73, 75], 11: [48, 55, 73], 12: [56],
    13: [19, 22, 60, 69, 70, 71, 72, 76], 14: [24, 68, 69, 70, 71, 72, 75], 15: [23, 48, 75], 16: [69, 70, 71, 72, 75],
    18: [48, 55, 73], 19: [56, 59, 79], 20: [51, 56, 59], 21: [48, 61], 22: [76], 23: [24, 69], 25: [76],
    26: [61], 27: [76], 29: [60, 69, 70, 71, 72, 76], 31: [61], 34: [51, 56, 59], 36: [76], 37: [76],
    38: [73, 75], 40: [75], 44: [80], 46: [80], 47: [58], 52: [79], 53: [64], 54: [67],
  }
  assert.deepEqual(FAN_NOT_COUNTED_BY, expected)
  for (const [parentText, children] of Object.entries(expected)) {
    const parent = Number(parentText)
    const parentFan = Math.max(8, FAN_OPTIONS.find(({ id }) => id === parent).fan)
    for (const child of children) {
      const result = validateFanSelection([parent, child], parentFan)
      assert.equal(result.ok, true, `${parent}/${child}`)
      assert.deepEqual(result.effectiveIds, [parent], `${parent}/${child}`)
      assert.ok(result.warnings.some(({ code, fanIds }) => code === 'not-counted'
        && fanIds[0] === parent && fanIds[1] === child), `${parent}/${child}`)
    }
  }
})
