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
const { FAN_NOT_COUNTED_BY, FAN_SHORTCUTS, validateFanSelection } = await vite.ssrLoadModule('/src/core/fan-validation.ts')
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

test('68 个应用番种与官方不计番映射逐项覆盖', () => {
  assert.equal(FAN_OPTIONS.length, 68)
  assert.deepEqual(FAN_OPTIONS.map(({ id }) => id), Array.from({ length: 68 }, (_, index) => index + 1))
  const expected = {
    1: [38, 48, 65, 66], 2: [54, 67], 4: [22, 59], 6: [22, 59], 7: [51, 59],
    8: [48, 55], 9: [38], 10: [54, 67], 11: [48, 55], 13: [19, 22, 60],
    14: [24, 68], 15: [23, 48], 18: [48, 55], 19: [59], 20: [51, 59],
    21: [48, 61], 23: [24], 26: [61], 29: [60], 31: [61],
    34: [51, 59], 47: [58], 54: [67],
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
