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
const { FAN_SHORTCUTS, validateFanSelection } = await vite.ssrLoadModule('/src/core/fan-validation.ts')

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
