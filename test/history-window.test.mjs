import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: 'custom' })
after(() => vite.close())
const { adjustHistoryScrollAfterRemoval, projectHistoryWindow } = await vite.ssrLoadModule('/src/pages/room/history-window.ts')

test('历史窗口只保留固定槽位并保持上下占位高度', () => {
  const items = Array.from({ length: 500 }, (_, index) => index)
  const measured = new Map([[10, 220], [11, 180]])
  const result = projectHistoryWindow(items, 1500, measured, { estimate: 150, slotCount: 8, overscan: 2 })
  assert.ok(result.rows.length <= 8)
  assert.ok(result.start > 0)
  assert.equal(result.rows[0].index, result.start)
  // 已测量行在可视窗口内部，槽位本身承担真实高度，首尾占位仍与总高度守恒。
  assert.equal(result.topHeight + result.bottomHeight + result.rows.length * 150, 500 * 150)
})

test('动态高度会改变锚点和首尾占位，不复制整份列表', () => {
  const items = Array.from({ length: 120 }, (_, index) => ({ id: `m-${index}` }))
  const estimate = 100
  const normal = projectHistoryWindow(items, 5000, new Map(), { estimate, slotCount: 8, overscan: 1 })
  const measured = new Map([[30, 260], [31, 220], [32, 180]])
  const expanded = projectHistoryWindow(items, 5000, measured, { estimate, slotCount: 8, overscan: 1 })
  assert.notEqual(expanded.start, normal.start)
  assert.ok(expanded.start < normal.start)
  assert.equal(expanded.topHeight + expanded.bottomHeight
    + expanded.rows.reduce((sum, row) => sum + (measured.get(row.index) ?? estimate), 0),
  120 * estimate + 260 - estimate + 220 - estimate + 180 - estimate)
  assert.ok(expanded.rows.length <= 8)
})

test('展开和删除后按真实 ID 恢复焦点与滚动锚点', () => {
  const initial = Array.from({ length: 60 }, (_, index) => ({ id: `m-${index}` }))
  const measured = new Map([[20, 260]])
  const before = projectHistoryWindow(initial, 20 * 120, measured, { estimate: 120, slotCount: 8, overscan: 1 })
  const focusedId = initial[before.start + 2].id
  const expanded = initial.map((item) => item.id === focusedId ? { ...item, expanded: true } : item)
  const afterExpand = projectHistoryWindow(expanded, 20 * 120, measured, { estimate: 120, slotCount: 8, overscan: 1 })
  assert.ok(afterExpand.rows.some(({ row }) => row.id === focusedId))
  const deleted = expanded.filter((item) => item.id !== 'm-5')
  const afterDelete = projectHistoryWindow(deleted, 20 * 120, measured, { estimate: 120, slotCount: 8, overscan: 1 })
  assert.ok(!afterDelete.rows.some(({ row }) => row.id === 'm-5'))
  assert.ok(afterDelete.rows.some(({ row }) => row.id === focusedId))
  assert.equal(adjustHistoryScrollAfterRemoval(4200, 30, [2, 10, 35], new Map([[2, 180], [10, 220]]), 120), 3800)
  assert.equal(adjustHistoryScrollAfterRemoval(4200, 30, [35], new Map(), 120), 4200)
})

test('窗口滚动回退时保留真实索引和槽位顺序', () => {
  const items = Array.from({ length: 80 }, (_, index) => ({ id: `m-${index}` }))
  const down = projectHistoryWindow(items, 3000, new Map(), { estimate: 150, slotCount: 8, overscan: 2 })
  const up = projectHistoryWindow(items, 300, new Map(), { estimate: 150, slotCount: 8, overscan: 2 })
  assert.ok(down.start > up.start)
  assert.deepEqual(up.rows.map(({ row }) => row.id), items.slice(up.start, up.end).map(({ id }) => id))
  assert.deepEqual(down.rows.map(({ slot }) => slot), Array.from({ length: down.rows.length }, (_, index) => index))
})
