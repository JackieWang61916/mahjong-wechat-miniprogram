import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import { expectedPair, extraExclusions, referencePairs } from './mcr-reference.mjs'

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

test('只提示本次新增的冲突，已确认的冲突不干扰后续无关选择', () => {
  assert.equal(fanSelectionConflict([22, 76], 61), false)
  assert.equal(fanSelectionConflict([1, 38], 48), true)
  assert.equal(fanSelectionConflict([1, 38], 61), false)
  assert.equal(fanSelectionConflict([43, 59], 60), true)
  assert.equal(fanSelectionConflict([59, 60], 43), true)
  assert.equal(fanSelectionConflict([69, 70], 28), true)
  assert.equal(fanSelectionConflict([28, 69, 70], 61), false)
  assert.equal(fanSelectionConflict([77, 78], 79), true)
  assert.equal(fanSelectionConflict([77, 78], 78), false)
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

test('82 个番种的全部两两组合均按有效番数自动填写，选择顺序不影响结果', async () => {
  const { emptyRound, toggleRoundFan } = await vite.ssrLoadModule('/src/core/matches.ts')
  let pairs = 0
  for (const [i, left] of FAN_OPTIONS.entries()) {
    for (const right of FAN_OPTIONS.slice(i + 1)) {
      const ids = [left.id, right.id]
      const expected = expectedPair(left, right)
      const label = left.name + '/' + right.name
      for (const order of [ids, [right.id, left.id]]) {
        assert.equal(validateFanSelection(order).total, expected.total, label)
        assert.equal(order.reduce(toggleRoundFan, emptyRound()).fan, expected.suggested, label)
        assert.equal(fanSelectionConflict([order[0]], order[1]), expected.conflict, label)
      }
      pairs++
    }
  }
  assert.equal(pairs, 3321)
})

test('直接不计的项目不占同组名额，三项组合的 6 种顺序结果一致', () => {
  const cases = []
  for (const parent of [6, 7, 19]) {
    for (const wait of [77, 78]) cases.push([parent, 79, wait, parent === 19 ? 25 : 89])
  }
  for (const sequence of [70, 71, 72]) cases.push([23, 69, sequence, 25])
  for (const [a, b, c, fan] of cases) {
    for (const ids of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) {
      const result = validateFanSelection(ids)
      assert.equal(result.suggestedFan, fan, ids.join('/'))
      assert.deepEqual(result.effectiveIds, ids.filter(id => id !== b))
    }
  }
  assert.equal(fanSelectionConflict([23, 69], 70), false)
  assert.equal(fanSelectionConflict([23, 69, 70], 71), true)
})

test('平和不计无字不会被 8 番下限掩盖，单钓将继续沿用编号 79', async () => {
  const { prepareRoomRound } = await vite.ssrLoadModule('/src/room/scoring.ts')
  const { fanLabel } = await vite.ssrLoadModule('/src/core/fan-labels.ts')
  assert.equal(validateFanSelection([60, 76, 28], 18).total, 18)
  const fields = { fanIds: [60, 76, 28], fan: 18, winner: 0, discarder: 1, adjustments: [0, 0, 0, 0] }
  assert.equal(prepareRoomRound('discard', fields).fan, 18)
  assert.throws(() => prepareRoomRound('discard', { ...fields, fan: 17 }), /18/)
  assert.equal(FAN_OPTIONS.find(o => o.id === 79).name, '单钓将')
  assert.equal(fanLabel('单钓将', 'en'), 'Single Wait')
})

test('2025 附件一（七）允许六类牌型加计缺一门，推不倒仍排除', () => {
  for (const [id, total] of [[2, 89], [10, 65], [38, 13], [14, 49], [15, 49], [16, 33]]) {
    assert.equal(validateFanSelection([id, 75]).total, total)
    assert.equal(validateFanSelection([75, id]).total, total)
    assert.equal(fanSelectionConflict([id], 75), false)
  }
  assert.equal(validateFanSelection([10, 55, 75]).total, 69)
  assert.equal(validateFanSelection([40, 75]).total, 8)
  assert.equal(fanSelectionConflict([40], 75), true)
})

test('三色三步高限制附加顺子番，三色三节高不是三顺子番种', () => {
  assert.equal(validateFanSelection([50, 69, 70]).total, 7)
  assert.equal(validateFanSelection([42, 69, 70]).total, 10)
  assert.equal(validateFanSelection([41, 70, 71, 72]).total, 9)
  assert.equal(validateFanSelection([69, 70, 71, 72]).total, 3)
  assert.equal(fanSelectionConflict([69, 70, 71], 72), true)
})

test('被排除的番不再排除第三项，普通覆盖、杠类上限和顺子限制都只看生效主番', () => {
  for (const [parent, excluded, extra, points] of [
    [1, 38, 75, 89], [4, 22, 76, 89], [5, 53, 64, 90], [6, 22, 76, 89],
    [9, 38, 75, 65], [13, 19, 56, 68], [13, 19, 59, 66], [13, 19, 79, 65],
    [15, 23, 24, 72], [15, 23, 69, 49], [17, 53, 64, 34],
  ]) {
    const a = parent, b = excluded, c = extra
    for (const ids of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) {
      const result = validateFanSelection(ids)
      assert.deepEqual(result.effectiveIds, ids.filter(id => id !== excluded), ids.join('/'))
      assert.equal(result.total, points)
    }
    assert.equal(fanSelectionConflict([parent, excluded], extra), false)
  }
  assert.equal(validateFanSelection([15, 23, 69, 70, 71]).total, 51)
  assert.equal(validateFanSelection([5, 53, 64, 33]).total, 104)
  assert.equal(validateFanSelection([53, 64]).total, 6)
  assert.equal(validateFanSelection([5, 12]).total, 152)
})

test('一色三同顺与一色三节高只能计其一，等分保留先选项，有附加番时总分不受顺序影响', () => {
  for (const pair of [[23, 24], [24, 23]]) {
    const result = validateFanSelection(pair)
    assert.deepEqual(result.effectiveIds, [pair[0]])
    assert.equal(result.total, 24)
    assert.equal(fanSelectionConflict([pair[0]], pair[1]), true)
    assert.equal(fanSelectionConflict(pair, 69), false)
    assert.equal(validateFanSelection([...pair, 69]).total, 25)
    assert.equal(validateFanSelection([...pair, 14]).total, 72)
    assert.equal(validateFanSelection([...pair, 15]).total, 72)
  }
})

test('不猜测补花或和牌张，按所选标签加花，花牌不凑起和分', () => {
  assert.deepEqual(validateFanSelection([43, 81, 59]).effectiveIds, [43, 81])
  assert.equal(fanSelectionConflict([43], 81), false)
  assert.equal(validateFanSelection([43, 81]).total, 9)
  assert.equal(validateFanSelection([81]).suggestedFan, 9)
  assert.equal(validateFanSelection([81, 46, 80]).total, 9)
  assert.equal(fanSelectionConflict([81], 46), false)
  assert.equal(validateFanSelection([4, 73]).total, 89)
  assert.equal(fanSelectionConflict([4], 73), false)
  assert.equal(validateFanSelection([69, 70, 71]).total, 3)
})

test('单独选择幺九刻可表示主番之外的另一副刻子，整手必然覆盖的仍不重复加计', () => {
  for (const [primary, expected] of [[2, 89], [9, 65], [10, 65], [38, 13]]) {
    assert.equal(validateFanSelection([primary, 73]).total, expected)
    assert.equal(fanSelectionConflict([primary], 73), false)
    assert.equal(fanSelectionConflict([73], primary), false)
  }
  assert.equal(validateFanSelection([2, 73, 75]).total, 90)
  for (const [primary, expected] of [[1, 88], [8, 64], [11, 64], [18, 32]]) {
    assert.equal(validateFanSelection([primary, 73]).total, expected)
  }
})

test('核对表 73 项分别正反选取，核对小计、有效标签、互斥提示及房间最低提交值', async () => {
  const { prepareRoomRound } = await vite.ssrLoadModule('/src/room/scoring.ts')
  const { emptyRound, toggleRoundFan } = await vite.ssrLoadModule('/src/core/matches.ts')
  assert.equal(referencePairs.length, 73)
  for (const { parent, child, total } of referencePairs) {
    assert.ok(FAN_NOT_COUNTED_BY[parent]?.includes(child), `${parent} 不计 ${child}`)
    for (const [a, b] of [[parent, child], [child, parent]]) {
      const selected = [a, b]
      const result = validateFanSelection(selected)
      const keep = parent === 24 || (parent === 23 && child === 24) ? a : parent
      assert.deepEqual(result.effectiveIds, [keep], selected.join('/'))
      assert.equal(result.total, total)
      assert.equal(fanSelectionConflict([a], b), true)
      const draft = selected.reduce(toggleRoundFan, { ...emptyRound(), winner: 0, discarder: 1 })
      assert.equal(draft.fan, Math.max(8, total))
      assert.deepEqual(prepareRoomRound('discard', draft), draft)
    }
  }
})

test('保留 82 个原编号与核对表外的适用排除关系', () => {
  assert.deepEqual(FAN_OPTIONS.map(o => o.id).sort((a, b) => a - b), Array.from({ length: 82 }, (_, i) => i + 1))
  for (const [primary, children] of Object.entries(extraExclusions)) {
    const parent = Number(primary)
    for (const child of children) {
      assert.deepEqual(validateFanSelection([parent, child]).effectiveIds, [parent])
      assert.deepEqual(validateFanSelection([child, parent]).effectiveIds, [parent])
    }
  }
})
