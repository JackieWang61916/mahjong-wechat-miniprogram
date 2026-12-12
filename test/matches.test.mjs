import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

// Load the same TypeScript modules that the uni-app build consumes.
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
after(() => vite.close())
const {
  emptyRound, fanName, formatTimestamp, newMatchRecord, rankedPlayers, recordRound, resetMatchScores,
  roundChanges, scoreSummary, startMatchRecord, undoLastRound,
} = await vite.ssrLoadModule('/src/core/matches.ts')
const { deleteMatch, emptyMatch, loadMatches, updateMatch } = await vite.ssrLoadModule('/src/adapters/storage.ts')

test('首次跳转异常、失败或丢失回调后，首页仍可继续导航', async (t) => {
  const { openNewMatch, openSection } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  const requests = []
  const messages = []
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stack = [{ route: 'pages/index/index' }]
  globalThis.getCurrentPages = () => stack
  globalThis.uni = {
    getStorageSync: () => [],
    setStorageSync() {},
    showToast: ({ title }) => messages.push(title),
    navigateTo(options) {
      requests.push(options)
      if (requests.length === 1) throw new Error('navigation failed synchronously')
    },
  }
  t.after(() => {
    delete globalThis.uni
    delete globalThis.getCurrentPages
  })
  openNewMatch()
  openSection('history')
  assert.equal(requests[1]?.url, '/pages/history/index')
  requests[1].fail()
  openNewMatch()
  assert.match(requests[2].url, /^\/pages\/scoreboard\/index\?id=/)
  openNewMatch()
  assert.equal(requests.length, 3)
  t.mock.timers.tick(2500)
  assert.equal(messages.length, 3)
  openSection('history')
  assert.equal(requests[3]?.url, '/pages/history/index')
  requests[2].complete()
  openNewMatch()
  assert.equal(requests.length, 4)
  requests[3].complete()
  stack.push({ route: 'pages/history/index' })
  globalThis.uni.navigateBack = (options) => requests.push(options)
  openSection('home')
  assert.equal(requests[4].delta, 1)
  requests[4].fail()
  openNewMatch()
  assert.equal(requests.length, 6)
  requests[5].success()
})

test('设备信息接口不可用时仍能读取旧版存档', () => {
  const saved = [null, newMatchRecord('legacy', 1000)]
  saved.flatMap = undefined
  globalThis.uni = {
    getDeviceInfo: () => { throw new Error('unsupported') },
    getSystemInfoSync: () => ({ platform: 'ios' }),
    getStorageSync: () => saved,
  }
  try {
    assert.deepEqual(loadMatches().map((match) => match.id), ['legacy'])
  } finally {
    delete globalThis.uni
  }
})

test('新对局按北京时间的年月日和时分命名，同分钟对局各有自己的 ID', () => {
  const now = Date.UTC(2026, 11, 31, 16, 4, 20)
  const first = emptyMatch(now)
  const second = emptyMatch(now + 15000)
  assert.equal(first.name, '20270101-0004')
  assert.equal(second.name, first.name)
  assert.notEqual(first.id, second.id)
  assert.equal(formatTimestamp(now), '2027-01-01 00:04:20')
})

test('番种备注按选择顺序用斜杠连接，保留荒庄与未标记的显示', () => {
  const round = { ...emptyRound(), fan: 88, fanIds: [59, 999, 1, 61] }
  assert.equal(fanName(round), '门清/大四喜/断幺')
  assert.equal(fanName({ ...round, fanIds: [999] }), '未标记番种')
  assert.equal(fanName({ ...round, draw: true }), '荒庄')
})

test('历史对局按总分降序排列，同分并列且保留座次顺序', () => {
  const match = newMatchRecord('ranked', 1000)
  match.names = ['甲', '乙', '', '丁']
  match.records = [{ ...emptyRound(), fan: 8, winner: 1, discarder: 3 }]
  assert.deepEqual(rankedPlayers(match), [
    { seat: 1, name: '乙', score: 32, rank: '一' },
    { seat: 0, name: '甲', score: -8, rank: '二' },
    { seat: 2, name: '西', score: -8, rank: '二' },
    { seat: 3, name: '丁', score: -16, rank: '四' },
  ])
})

test('点和只向点炮者加收番分，自摸向三家收取，调整分计入累计', () => {
  const discard = { ...emptyRound(), fan: 12, winner: 1, discarder: 3 }
  const selfDraw = { ...emptyRound(), fan: 8, winner: 0, discarder: 0 }
  const draw = { ...emptyRound(), draw: true, adjustments: [-3, 0, 0, 3] }

  assert.deepEqual(roundChanges(discard), [-8, 36, -8, -20])
  assert.deepEqual(roundChanges(selfDraw), [48, -16, -16, -16])
  assert.deepEqual(roundChanges({ ...discard, adjustments: [2, -2, 0, 0] }), [-6, 34, -8, -20])
  assert.deepEqual(roundChanges(draw), [-3, 0, 0, 3])

  const summary = scoreSummary([discard, selfDraw, draw])
  assert.deepEqual(summary.cumulativeScores, [[-8, 36, -8, -20], [40, 20, -24, -36], [37, 20, -24, -33]])
  assert.deepEqual(summary.totals, [37, 20, -24, -33])
  assert.deepEqual(summary.rankings, ['一', '二', '三', '四'])
})

test('第十六盘记结束时间，撤销后可以继续，前一版对局保留原状', () => {
  const match = newMatchRecord('table-a', 1000)
  const started = startMatchRecord({ ...match, names: ['甲', '乙', '丙', '丁'] }, 1100)
  const draw = { ...emptyRound(), draw: true }
  let inProgress = started
  for (let index = 0; index < 15; index++) {
    inProgress = recordRound(inProgress, index, draw, 1200 + index)
  }
  assert.equal(started.records.length, 0)
  assert.equal(inProgress.endTime, 0)
  const edited = recordRound(inProgress, 0, { ...draw, adjustments: [1, -1, 0, 0] }, 1500)
  assert.equal(edited.records.length, 15)
  assert.deepEqual(inProgress.records[0].adjustments, [0, 0, 0, 0])

  const finished = recordRound(edited, 15, draw, 1600)
  assert.equal(finished.endTime, 1600)
  assert.equal(finished.records.length, 16)
  assert.equal(edited.endTime, 0)
  assert.throws(() => recordRound(finished, 16, draw, 1700))

  const reopened = undoLastRound(finished)
  assert.equal(reopened.endTime, 0)
  assert.equal(reopened.records.length, 15)
  assert.equal(recordRound(reopened, 15, draw, 1800).endTime, 1800)
  assert.equal(finished.endTime, 1600)

  for (const previous of [inProgress, finished]) {
    const cleared = resetMatchScores(previous)
    assert.deepEqual(cleared, { ...previous, records: [], endTime: 0 })
    assert.deepEqual(scoreSummary(cleared.records).totals, [0, 0, 0, 0])
    assert.equal(recordRound(cleared, 0, draw, 1900).records.length, 1)
    assert.ok(previous.records.length > 0)
  }
})

test('旧存档可继续计分，重复保存更新原对局，保留其他对局', (t) => {
  const key = 'mcr-scoreboard-matches'
  const legacy = {
    id: 'legacy-a', name: '旧对局', createdAt: 1000, startTime: 1100,
    names: ['甲', '乙', '丙', '丁'], records: [{ fan: 8, winner: 1, discarder: 3, draw: false }],
  }
  const cache = { [key]: [legacy] }
  globalThis.uni = {
    getStorageSync: (storageKey) => cache[storageKey],
    setStorageSync: (storageKey, value) => { cache[storageKey] = value },
  }
  t.after(() => { delete globalThis.uni })

  const [loaded] = loadMatches()
  assert.equal(loaded.name, legacy.name)
  assert.deepEqual(loaded.records[0].fanIds, [])
  assert.deepEqual(loaded.records[0].adjustments, [0, 0, 0, 0])
  assert.deepEqual(roundChanges(loaded.records[0]), [-8, 32, -8, -16])

  const other = newMatchRecord('table-b', 1300)
  updateMatch(other)
  const next = recordRound(loaded, 1, { ...emptyRound(), draw: true }, 1400)
  updateMatch(next)
  updateMatch(next)
  const restored = loadMatches()
  assert.deepEqual(restored.map((item) => item.id), [other.id, legacy.id])
  assert.deepEqual(restored[0], other)
  assert.deepEqual(restored[1], next)
  assert.deepEqual(restored, JSON.parse(JSON.stringify(restored)))
})

test('微信正式版保留原有历史，体验版独立保存对局', (t) => {
  const legacyKey = 'mcr-scoreboard-matches'
  const legacy = newMatchRecord('legacy-match', 1000)
  const trialRecord = newMatchRecord('trial-match', 1000)
  const releaseRecord = newMatchRecord('release-match', 2000)
  const cache = { [legacyKey]: [legacy] }
  let envVersion = 'release'
  globalThis.uni = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
    getStorageSync: (key) => cache[key],
    setStorageSync: (key, value) => { cache[key] = value },
  }
  t.after(() => { delete globalThis.uni })

  assert.deepEqual(loadMatches(), [legacy])
  updateMatch(releaseRecord)
  assert.deepEqual(loadMatches(), [releaseRecord, legacy])

  envVersion = 'trial'
  assert.deepEqual(loadMatches(), [])
  updateMatch(trialRecord)
  assert.deepEqual(loadMatches(), [trialRecord])

  envVersion = 'release'
  assert.deepEqual(loadMatches(), [releaseRecord, legacy])
  assert.deepEqual(cache[legacyKey], [releaseRecord, legacy])
})

test('微信开发者工具模拟器只在当前运行会话保留对局', (t) => {
  const scratch = newMatchRecord('simulator-match', 1000)
  globalThis.uni = {
    getDeviceInfo: () => ({ platform: 'devtools' }),
    getStorageSync: () => { assert.fail('Simulator must not read persistent match data') },
    setStorageSync: () => { assert.fail('Simulator must not write persistent match data') },
  }
  t.after(() => {
    deleteMatch(scratch.id)
    delete globalThis.uni
  })

  assert.deepEqual(loadMatches(), [])
  updateMatch(scratch)
  assert.deepEqual(loadMatches(), [scratch])
  deleteMatch(scratch.id)
  assert.deepEqual(loadMatches(), [])
})
