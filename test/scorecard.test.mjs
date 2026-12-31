import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false, appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => vite.close())
const { emptyRound, newMatchRecord } = await vite.ssrLoadModule('/src/core/matches.ts')
const { createScorecard } = await vite.ssrLoadModule('/src/scorecard/report.ts')

const startTime = Date.UTC(2026, 11, 28, 15, 55)
function completed() {
  return {
    ...newMatchRecord('private-id', startTime - 100), startTime, endTime: startTime + 750000,
    names: ['甲', '乙', '丙', '丁'],
    records: [
      { ...emptyRound(), fan: 24, fanIds: [25, 36], winner: 1, discarder: 1 },
      { ...emptyRound(), fan: 12, fanIds: [35], winner: 0, discarder: 2, adjustments: [1, 0, 0, -1] },
      { ...emptyRound(), draw: true, adjustments: [0, -2, 2, 0],
        penalties: [{ seat: 3, kind: 'wrongTile', changes: [10, 10, 10, -30] }] },
    ],
    penaltyDraft: { index: 3, round: { ...emptyRound(), fan: 88, winner: 2, discarder: 3 } },
    roomId: 'private-room', viewerKey: 'private-viewer',
  }
}

test('成绩单只用已确认盘分，沿用累计、并列名次、手调和处罚，不携带标识或草稿', () => {
  const match = completed()
  const copy = structuredClone(match)
  const report = createScorecard(match)
  assert.deepEqual(report.players.map(p => [p.name, p.seat, p.rank, p.score, p.wins, p.selfDraws, p.discards, p.penalties]), [
    ['乙', 1, 1, 96, 1, 1, 0, 0], ['甲', 0, 2, 15, 1, 0, 0, 0],
    ['丙', 2, 3, -40, 0, 0, 1, 0], ['丁', 3, 4, -71, 0, 0, 0, 1],
  ])
  assert.deepEqual(report.trend, [[-32, 96, -32, -32], [5, 88, -52, -41], [15, 96, -40, -71]])
  assert.equal(report.draws, 1)
  assert.equal(report.peak.fan, 24)
  assert.equal(report.peak.seat, 1)
  assert.equal(report.peak.index, 0)
  assert.equal(report.peak.patterns, '全大/大于五')
  assert.equal(report.start, '2026-12-28 23:55:00')
  assert.equal(report.end, '2026-12-29 00:07:30')
  assert.equal(report.duration, '00:12:30')
  assert.doesNotMatch(JSON.stringify(report), /private-|penaltyDraft|roomId|viewerKey|operationId/)
  assert.deepEqual(match, copy)
})

test('进行中或空房间不出图，提前完局只画实际盘数，16 盘荒庄没有虚构最高番', () => {
  assert.equal(createScorecard({ ...completed(), endTime: 0 }), null)
  assert.equal(createScorecard({ ...completed(), records: [] }), null)
  const draws = Array.from({ length: 16 }, () => ({ ...emptyRound(), draw: true }))
  const all = createScorecard({ ...completed(), records: draws })
  assert.equal(all.draws, 16)
  assert.equal(all.peak, null)
  assert.deepEqual(all.players.map(p => p.rank), [1, 1, 1, 1])
  const early = createScorecard({ ...completed(), startTime: 0, records: [
    { ...emptyRound(), winner: 2, discarder: 0, fan: 32 },
  ] })
  assert.equal(early.duration, '')
  assert.equal(early.trend.length, 1)
  assert.deepEqual(early.players.map(p => p.rank), [1, 2, 2, 4])
  assert.equal(early.peak.patterns, '未标记番种')
})

function canvasText() {
  const texts = []
  const context = new Proxy({
    measureText: text => ({ width: Array.from(text).reduce((n, ch) => n + (ch.codePointAt(0) > 127 ? 20 : 10), 0) }),
    fillText(text, x, y) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y))
      texts.push(String(text))
    },
  }, {
    get: (obj, key) => obj[key] ?? ((...args) => {
      for (const n of args) if (typeof n === 'number') assert.ok(Number.isFinite(n), key)
    }),
  })
  return { texts, context }
}

test('图片能画出比分、实际盘次、最高番和跨日时间，长昵称收缩，英文与全荒庄可用', async () => {
  const { drawScorecard } = await vite.ssrLoadModule('/src/scorecard/poster.ts')
  const { texts, context } = canvasText()
  const match = completed()
  match.names[0] = '长昵称甲'.repeat(20)
  drawScorecard(context, createScorecard(match), 'zh')
  const result = texts.join(' ')
  assert.match(result, /对局成绩单/)
  assert.match(result, /00:12:30/)
  assert.match(result, /3 盘/)
  assert.match(result, /全大.*大于五/)
  assert.ok(texts.includes('+96'))
  assert.ok(texts.includes('-71'))
  assert.ok(texts.some(s => s.includes('长昵称') && s.endsWith('…')))
  assert.doesNotMatch(result, /private-|undefined|NaN/)
  const en = canvasText()
  drawScorecard(en.context, createScorecard({ ...match, records: [{ ...emptyRound(), draw: true }] }), 'en')
  assert.match(en.texts.join(' '), /No winning hand/i)
  assert.doesNotMatch(en.texts.join(' '), /NaN|Infinity/)
})

function wechat(t) {
  const events = { exports: [], menus: [], previews: [], messages: [] }
  let page = {}
  globalThis.getCurrentPages = () => [page]
  globalThis.uni = {
    showToast({ title }) { events.messages.push(title) },
    showActionSheet(opts) { opts.success({ tapIndex: 0 }) },
  }
  globalThis.wx = {
    createOffscreenCanvas: opts => ({ ...opts, getContext: () => canvasText().context }),
    canvasToTempFilePath: opts => { events.exports.push(opts) },
    showShareImageMenu: opts => { events.menus.push(opts) },
    previewImage: opts => { events.previews.push(opts) },
  }
  t.after(() => {
    delete globalThis.getCurrentPages
    delete globalThis.wx
    delete globalThis.uni
  })
  return { ...events, leave() { page = {} } }
}

test('只导出一张本地 PNG，连点不重复生成，取消不再弹窗或暗带房间入口', async t => {
  const { shareScorecard } = await vite.ssrLoadModule('/src/scorecard/share.ts')
  const wxEvents = wechat(t)
  await shareScorecard({ ...completed(), endTime: 0 })
  assert.equal(wxEvents.exports.length, 0)
  const first = shareScorecard(completed())
  await shareScorecard(completed())
  assert.equal(wxEvents.exports.length, 1)
  const opts = wxEvents.exports[0]
  assert.deepEqual([opts.canvas.type, opts.destWidth, opts.destHeight, opts.fileType], ['2d', 1080, 1440, 'png'])
  opts.success({ tempFilePath: 'wxfile://tmp/report.png' })
  await first
  assert.equal(wxEvents.menus.length, 1)
  assert.equal(wxEvents.menus[0].path, 'wxfile://tmp/report.png')
  assert.equal(wxEvents.menus[0].needShowEntrance, false)
  assert.doesNotMatch(JSON.stringify(wxEvents.menus), /private-|roomId|viewerKey/)
  wxEvents.menus[0].fail({ errMsg: 'showShareImageMenu:fail cancel' })
  assert.equal(wxEvents.previews.length, 0)
})

test('离开页面不弹分享，导出失败能重试，原生分享不可用时回退图片预览', async t => {
  const { shareScorecard } = await vite.ssrLoadModule('/src/scorecard/share.ts')
  const e = wechat(t)
  const stale = shareScorecard(completed())
  e.leave()
  e.exports[0].success({ tempFilePath: 'wxfile://stale.png' })
  await stale
  assert.equal(e.menus.length, 0)
  const failed = shareScorecard(completed())
  e.exports[1].fail({ errMsg: 'export failure' })
  await failed
  assert.equal(e.messages.length, 1)
  delete wx.showShareImageMenu
  const retry = shareScorecard(completed())
  e.exports[2].success({ tempFilePath: 'wxfile://retry.png' })
  await retry
  assert.deepEqual(e.previews[0].urls, ['wxfile://retry.png'])
  assert.equal(e.previews[0].showmenu, true)
})

test('微信拒绝打开图片菜单时仍可预览，过期的归档请求不得唤起预览', async t => {
  const { shareScorecard } = await vite.ssrLoadModule('/src/scorecard/share.ts')
  const e = wechat(t)
  let current = true
  const expired = shareScorecard(completed(), () => current)
  current = false
  e.exports[0].success({ tempFilePath: 'wxfile://old.png' })
  await expired
  assert.equal(e.menus.length, 0)
  wx.showShareImageMenu = () => { throw new Error('unavailable') }
  const ready = shareScorecard(completed())
  e.exports[1].success({ tempFilePath: 'wxfile://ok.png' })
  await ready
  assert.deepEqual(e.previews[0]?.urls, ['wxfile://ok.png'])
  assert.deepEqual(e.messages, [])
})
