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
const { MATCH_STORAGE_KEY, deleteMatch, emptyMatch, loadMatchCount, loadMatches, saveMatches, updateMatch } =
  await vite.ssrLoadModule('/src/adapters/storage.ts')

test('手动处罚与牌分和手调相加，改判重算后续累计，撤销不改原盘', async () => {
  const { cloneRecord, roundBreakdown } = await vite.ssrLoadModule('/src/core/matches.ts')
  const game = { ...newMatchRecord('penalty-1', 1), startTime: 2 }
  const penalty = { seat: 0, kind: 'underMin', changes: [-30, 10, 10, 10] }
  const round = { ...emptyRound(), winner: 1, discarder: 1, fan: 8, penalties: [penalty] }
  const first = recordRound(game, 0, round, 3)
  assert.equal(first.records.length, 1)
  assert.deepEqual(roundChanges(first.records[0]), [-46, 58, -6, -6])
  penalty.changes[0] = 123
  const edit = cloneRecord(first.records[0])
  edit.penalties[0].changes[1] = 0
  assert.deepEqual(first.records[0].penalties[0].changes, [-30, 10, 10, 10])
  const second = recordRound(first, 1, { ...emptyRound(), draw: true, adjustments: [3,0,0,0], penalties: [
    { seat: 0, kind: 'wrongTile', changes: [-25,5,5,15] },
    { seat: 2, kind: 'notReady', changes: [11,-5,-63,7] },
  ] }, 4)
  assert.deepEqual(roundBreakdown(second.records[1]), {
    base: [0,0,0,0], adjustments: [3,0,0,0], penalties: [-14,0,-58,22], net: [-11,0,-58,22],
  })
  const changed = recordRound(second, 0, { ...edit, penalties: [{seat:0,kind:'wrongTile',changes:[-40,0,0,0]}] }, 5)
  assert.deepEqual(scoreSummary(changed.records).cumulativeScores, [[-56,48,-16,-16],[-67,48,-74,6]])
  assert.deepEqual(scoreSummary(changed.records).rankings, ['三','一','四','二'])
  assert.deepEqual(roundChanges(recordRound(changed, 1, { ...changed.records[1], penalties: changed.records[1].penalties.slice(1) }, 6).records[1]), [14,-5,-63,7])
  assert.deepEqual(scoreSummary(second.records).totals, [-57,58,-64,16])
})

test('暂存处罚不会到下一盘，重进能继续，结算、重置和撤销草稿都清除暂存', async t => {
  const { stagePenaltyDraft, clearPenaltyDraft, readMatchRecord } = await vite.ssrLoadModule('/src/core/matches.ts')
  let saved = []
  globalThis.uni = { getStorageSync: () => structuredClone(saved), setStorageSync: (_, rows) => { saved = structuredClone(rows) } }
  t.after(() => { delete globalThis.uni })
  const base = { ...newMatchRecord('p-local', 1), startTime: 2 }
  const draft = { ...emptyRound(), fan: 8, penalties: [{ seat: 0, kind:'underMin', changes:[-40,0,0,0] }] }
  const staged = stagePenaltyDraft(base, 0, draft)
  updateMatch(staged)
  draft.penalties[0].changes[0] = -30
  const [restored] = loadMatches()
  assert.equal(restored.records.length, 0)
  assert.deepEqual(restored.penaltyDraft.round.penalties[0].changes, [-40,0,0,0])
  assert.equal(resetMatchScores(restored).penaltyDraft, undefined)
  assert.deepEqual(clearPenaltyDraft(restored), base)
  const final = recordRound(restored, 0, { ...restored.penaltyDraft.round, draw:true }, 3)
  assert.equal(final.penaltyDraft, undefined)
  updateMatch(final)
  assert.deepEqual(scoreSummary(loadMatches()[0].records).totals, [-40,0,0,0])
  const edited = readMatchRecord(final, 'unused')
  edited.records[0].penalties[0].changes[0] = -80
  assert.deepEqual(roundChanges(final.records[0]), [-40,0,0,0])
  assert.throws(() => stagePenaltyDraft(base, 1, draft))
})

test('首次跳转异常、失败或丢失回调后，首页仍可继续导航', async (t) => {
  const { openNewMatch, openSection } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  const requests = []
  const messages = []
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stack = [{ route: 'pages/index/index' }]
  let saved = []
  globalThis.getCurrentPages = () => stack
  globalThis.uni = {
    getStorageSync: () => saved,
    setStorageSync: (_key, value) => { saved = structuredClone(value) },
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
  assert.equal(saved.length, 0, '同步跳转失败不能留下空局')
  openSection('history')
  assert.equal(requests[1]?.url, '/pages/history/index')
  requests[1].fail()
  openNewMatch()
  assert.match(requests[2].url, /^\/pages\/scoreboard\/index\?id=/)
  openNewMatch()
  assert.equal(requests.length, 3)
  requests[2].complete()
  t.mock.timers.tick(2500)
  assert.equal(saved.length, 1, '超时只解锁，微信仍可能晚到')
  assert.match(messages.at(-1), /等待|仍在|未确认/)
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
  assert.equal(requests[5].url, requests[2].url, '超时重试应复用原局')
  stack.push({ route: 'pages/scoreboard/index', options: { id: saved[0].id } })
  requests[5].success()
  assert.equal(saved.length, 1)
})

test('新建迟到、同层替换、重试失败和旧回调均不能误删对局', async (t) => {
  const { openNewMatch, setPageTitle } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stack = [{ route: 'pages/index/index' }]
  const requests = []
  const notices = []
  let saved = []
  globalThis.getCurrentPages = () => stack
  globalThis.uni = {
    getStorageSync: () => saved,
    setStorageSync: (_key, value) => { saved = structuredClone(value) },
    navigateTo: (request) => requests.push(request),
    setNavigationBarTitle() {},
    showToast: ({ title }) => notices.push(title),
  }
  t.after(() => { delete globalThis.uni; delete globalThis.getCurrentPages })
  for (const delay of [1999, 2001, 2250, 7379]) {
    const count = saved.length
    openNewMatch()
    const launch = requests.at(-1)
    const id = saved[0].id
    t.mock.timers.tick(delay)
    assert.equal(saved.length, count + 1)
    if (delay > 2000) {
      stack.push({ route: 'pages/scoreboard/index', options: { id: 'other' } })
      openNewMatch()
      assert.equal(requests.at(-1).url, launch.url)
      launch.fail()
      requests.at(-1).fail()
      assert.equal(saved[0].id, id)
      stack.pop()
    }
    stack.push({ route: 'pages/scoreboard/index', options: { id } })
    setPageTitle('赛事计分')
    launch.success()
    stack.pop()
    assert.equal(saved.length, count + 1)
  }
  notices.length = 0
  openNewMatch()
  const arrived = saved[0]
  stack[0] = { route: 'pages/scoreboard/index', options: { id: arrived.id } }
  t.mock.timers.tick(2500)
  requests.at(-1).fail()
  assert.equal(saved[0].id, arrived.id)
  assert.deepEqual(notices, [])
})

test('迟到回滚与重试均按新建时的存储范围隔离', async (t) => {
  const { openNewMatch } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  const data = new Map()
  let version = 'trial'
  let request
  const stack = [{ route: 'pages/index/index' }]
  globalThis.getCurrentPages = () => stack
  globalThis.uni = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: version } }),
    getStorageSync: (key) => data.get(key),
    setStorageSync: (key, value) => data.set(key, structuredClone(value)),
    navigateTo: (value) => { request = value },
    showToast() {},
  }
  t.after(() => { delete globalThis.uni; delete globalThis.getCurrentPages })
  openNewMatch()
  const trial = data.get('mcr-scoreboard-matches-test')
  data.set('mcr-scoreboard-matches', structuredClone(trial))
  version = 'release'
  request.fail()
  assert.deepEqual(data.get('mcr-scoreboard-matches'), trial)
  openNewMatch()
  stack.push({ route: 'pages/scoreboard/index', options: { id: data.get('mcr-scoreboard-matches')[0].id } })
  request.success()
  assert.equal(data.get('mcr-scoreboard-matches').length, 2)
  assert.equal(data.get('mcr-scoreboard-matches-test').length, 1)
})

test('成功回调早于页面入栈时只有对应的计分页到达才解除新建锁', async (t) => {
  const { openNewMatch, openSection, setPageTitle } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stack = [{ route: 'pages/index/index' }]
  const requests = []
  let saved = []
  globalThis.getCurrentPages = () => stack
  globalThis.uni = {
    getStorageSync: () => saved,
    setStorageSync: (_key, value) => { saved = structuredClone(value) },
    setNavigationBarTitle() {},
    navigateTo: (request) => requests.push(request),
    navigateBack: (request) => requests.push(request),
    showToast: () => assert.fail('已到达目标，不应显示超时或错误'),
  }
  t.after(() => { delete globalThis.uni; delete globalThis.getCurrentPages })
  openNewMatch()
  requests[0].success()
  requests[0].complete({ errMsg: 'navigateTo:ok' })
  requests[0].fail()
  openNewMatch()
  assert.equal(saved.length, 1, '微信先回报成功但尚未入栈时，双点也只创建一份')
  stack.push({ route: 'pages/scoreboard/index', options: { id: 'other' } })
  setPageTitle('其他对局')
  openSection('home')
  assert.equal(requests.length, 1)
  stack[1].options.id = saved[0].id
  setPageTitle('当前对局')
  openSection('home')
  assert.equal(requests[1]?.delta, 1)
  requests[0].fail()
  requests[1].success()
  stack.pop()
  t.mock.timers.tick(2500)
  assert.equal(saved.length, 1)
})

test('微信已接受新建后，原页面可转去历史，迟到回调不影响下一次操作', async (t) => {
  const { openNewMatch, openSection } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stack = [{ route: 'pages/index/index' }]
  const requests = []
  let saved = []
  globalThis.getCurrentPages = () => stack
  globalThis.uni = {
    getStorageSync: () => saved,
    setStorageSync: (_key, value) => { saved = structuredClone(value) },
    navigateTo: (request) => requests.push(request),
  }
  t.after(() => { delete globalThis.uni; delete globalThis.getCurrentPages })
  openNewMatch()
  requests[0].complete({ errMsg: 'navigateTo:ok' })
  openNewMatch()
  assert.equal(requests.length, 1)
  openSection('history')
  assert.equal(requests[1]?.url, '/pages/history/index')
  requests[0].fail()
  openNewMatch()
  assert.equal(requests.length, 2)
  requests[1].success()
  openNewMatch()
  assert.equal(requests[2].url, requests[0].url)
  assert.equal(saved.length, 1)
  stack.push({ route: 'pages/scoreboard/index', options: { id: saved[0].id } })
  requests[2].success()
})

test('新建和空历史的计分入口仅回滚本次未打开的空局', async (t) => {
  const { openNewMatch, openSection } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  const stack = [{ route: 'pages/index/index' }]
  const requests = []
  const notices = []
  let saved = []
  globalThis.getCurrentPages = () => stack
  globalThis.uni = {
    getStorageSync: () => structuredClone(saved),
    setStorageSync: (_key, value) => { saved = structuredClone(value) },
    navigateTo: (request) => requests.push(request),
    showToast: ({ title }) => notices.push(title),
  }
  t.after(() => { delete globalThis.uni; delete globalThis.getCurrentPages })
  openSection('score')
  requests[0].fail()
  assert.equal(saved.length, 0)
  const original = newMatchRecord('original', 1000)
  saved.push(original)
  openNewMatch()
  requests[1].complete({ errMsg: 'navigateTo:fail limit exceed' })
  assert.deepEqual(saved, [original])
  assert.equal(notices.length, 2)
  openNewMatch()
  const created = saved[0]
  created.names[0] = '已输入'
  requests[2].fail()
  assert.deepEqual(saved, [created, original])
  openNewMatch()
  const next = saved[0]
  requests[2].fail()
  stack.push({ route: 'pages/scoreboard/index', options: { id: next.id } })
  requests[3].success()
  assert.deepEqual(saved, [next, created, original])
})

test('新建失败或找不到对局时有反馈，未确认写入不能直接跳转', async (t) => {
  const { openNewMatch, goHome } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  const notices = []
  let navigations = 0
  globalThis.getCurrentPages = () => [{ route: 'pages/index/index' }]
  globalThis.uni = {
    getStorageSync: () => '',
    setStorageSync() {},
    showToast: ({ title }) => notices.push(title),
    navigateTo(request) { navigations++; request.success() },
    reLaunch(request) { request.success?.() },
  }
  t.after(() => { delete globalThis.uni; delete globalThis.getCurrentPages })
  openNewMatch()
  assert.equal(navigations, 0)
  assert.match(notices[0], /新建对局失败/)
  goHome('user')
  assert.equal(notices.length, 1)
  goHome()
  assert.match(notices[1], /对局/)
})

test('读取瞬时错误可以恢复，未初始化记录和静默写入失败不能误报成功', (t) => {
  const match = newMatchRecord('one', 1000)
  let failRead = true
  let writes = 0
  globalThis.uni = {
    getStorageSync() {
      if (failRead) { failRead = false; throw new Error('busy') }
      return structuredClone([match])
    },
    setStorageSync() { writes++ },
  }
  t.after(() => { delete globalThis.uni })
  assert.deepEqual(loadMatches(), [match])
  assert.throws(() => updateMatch(newMatchRecord('', 0)))
  assert.equal(writes, 0)
  assert.throws(() => updateMatch({ ...match, names: ['甲', '乙', '丙', '丁'] }))
  assert.throws(() => deleteMatch(match.id))
  assert.equal(writes, 2)
})

test('空读后恢复历史，不因微信重排字段拒绝已写入的记录', (t) => {
  const old = newMatchRecord('old', 1000)
  const next = { ...newMatchRecord('next', 2000), records: [emptyRound()] }
  let saved = [old]
  let blank = true
  globalThis.uni = {
    getStorageSync() {
      if (!blank) return structuredClone(saved)
      blank = false
      return ''
    },
    setStorageSync(_key, items) {
      saved = items.map((item) => Object.fromEntries(Object.entries(item).reverse()))
      blank = true
    },
  }
  t.after(() => { delete globalThis.uni })
  assert.doesNotThrow(() => updateMatch(next))
  blank = true
  assert.deepEqual(loadMatches(), [next, old])
  globalThis.uni.getStorageSync = () => ''
  globalThis.uni.getStorageInfoSync = () => ({ keys: ['mcr-scoreboard-matches'] })
  assert.throws(() => updateMatch(newMatchRecord('third', 3000)))
  assert.deepEqual(saved, [next, old])
})

test('计分页持续读盘失败时走缺失对局的回退路径，恢复操作仍须可靠读取', (t) => {
  const screen = { route: 'pages/scoreboard/index' }
  const notices = []
  globalThis.getCurrentPages = () => [screen]
  globalThis.uni = {
    getStorageSync: () => { throw new Error('busy') },
    showToast: ({ title }) => notices.push(title),
  }
  t.after(() => { delete globalThis.uni; delete globalThis.getCurrentPages })
  assert.deepEqual(loadMatches(), [])
  screen.route = 'pages/history/index'
  assert.deepEqual(loadMatches(), [])
  assert.equal(notices.length, 1)
  screen.route = 'pages/room/cloud-history'
  assert.throws(() => loadMatches(), /busy/)
})

test('读取异常、存档格式异常或微信版本未确定时拒绝覆盖历史', (t) => {
  const record = newMatchRecord('one', 1000)
  let writes = 0
  const notices = []
  globalThis.uni = {
    getStorageSync: () => { throw new Error('busy') },
    setStorageSync() { writes++ },
    showToast: ({ title }) => notices.push(title),
  }
  t.after(() => { delete globalThis.uni })
  assert.doesNotThrow(() => loadMatchCount())
  assert.throws(() => updateMatch(record))
  globalThis.uni.getStorageSync = () => 'invalid'
  assert.throws(() => updateMatch(record))
  globalThis.uni.getStorageSync = () => ''
  globalThis.uni.getAccountInfoSync = () => ({ miniProgram: {} })
  assert.throws(() => updateMatch(record))
  assert.equal(writes, 0)
  assert.ok(notices.length)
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

test('旧数组在首次写入时迁移为索引和独立对局键，保留原顺序', (t) => {
  const oldA = newMatchRecord('old-a', 1000)
  const oldB = newMatchRecord('old-b', 2000)
  const cache = new Map([[MATCH_STORAGE_KEY, [oldA, oldB]]])
  const writes = []
  globalThis.uni = {
    getStorageSync: (key) => cache.get(key),
    setStorageSync: (key, value) => { writes.push(key); cache.set(key, structuredClone(value)) },
    removeStorageSync: (key) => cache.delete(key),
    getStorageInfoSync: () => ({ keys: [...cache.keys()] }),
  }
  t.after(() => { delete globalThis.uni })

  assert.deepEqual(loadMatches().map((match) => match.id), ['old-a', 'old-b'])
  assert.ok(cache.has(MATCH_STORAGE_KEY), '只读旧存档不应提前删除原数组')

  const next = newMatchRecord('new', 3000)
  updateMatch(next)
  const indexKey = `${MATCH_STORAGE_KEY}-index-v2`
  assert.deepEqual(cache.get(indexKey).ids, ['new', 'old-a', 'old-b'])
  assert.equal(cache.has(MATCH_STORAGE_KEY), false)
  assert.deepEqual(loadMatches().map((match) => match.id), ['new', 'old-a', 'old-b'])
  assert.ok(cache.has(`${MATCH_STORAGE_KEY}-record-v2:new`))
  assert.ok(cache.has(`${MATCH_STORAGE_KEY}-record-v2:old-a`))
  assert.ok(cache.has(`${MATCH_STORAGE_KEY}-record-v2:old-b`))
  assert.ok(writes.includes(indexKey))
})

test('独立存储改单局只写目标键，删除只更新索引并移除目标键', (t) => {
  const first = newMatchRecord('first', 1000)
  const second = newMatchRecord('second', 2000)
  const indexKey = `${MATCH_STORAGE_KEY}-index-v2`
  const firstKey = `${MATCH_STORAGE_KEY}-record-v2:first`
  const secondKey = `${MATCH_STORAGE_KEY}-record-v2:second`
  const cache = new Map([
    [indexKey, ['first', 'second']], [firstKey, first], [secondKey, second],
  ])
  const writes = []
  globalThis.uni = {
    getStorageSync: (key) => cache.get(key),
    setStorageSync: (key, value) => { writes.push(key); cache.set(key, structuredClone(value)) },
    removeStorageSync: (key) => { writes.push(`remove:${key}`); cache.delete(key) },
    getStorageInfoSync: () => ({ keys: [...cache.keys()] }),
  }
  t.after(() => { delete globalThis.uni })

  updateMatch({ ...first, name: '改名' })
  assert.deepEqual(writes, [firstKey])
  writes.length = 0
  deleteMatch('second')
  assert.deepEqual(writes, [indexKey, `remove:${secondKey}`])
  assert.deepEqual(loadMatches().map((match) => match.id), ['first'])
})

function storageFixture(t) {
  const cache = new Map()
  const reads = []
  const writes = []
  const messages = []
  const index = MATCH_STORAGE_KEY + '-index-v2'
  const key = id => MATCH_STORAGE_KEY + '-record-v2:' + encodeURIComponent(id)
  globalThis.uni = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
    getDeviceInfo: () => ({ platform: 'android' }),
    getStorageInfoSync: () => ({ keys: [...cache.keys()] }),
    getStorageSync(k) {
      reads.push(k)
      return structuredClone(cache.get(k))
    },
    setStorageSync(k, value) {
      writes.push(k)
      cache.set(k, structuredClone(value))
    },
    removeStorageSync(k) { cache.delete(k) },
    showToast({ title }) { messages.push(title) },
  }
  t.after(() => { delete globalThis.uni })
  return { cache, index, key, reads, writes, messages }
}

test('500 局时修改一盘只读写目标对局，不依赖第二次索引写入', t => {
  const { cache, index, key, reads, writes } = storageFixture(t)
  const matches = Array.from({ length: 500 }, (_, i) => newMatchRecord('local-' + i, i + 1))
  saveMatches(matches)
  const before = structuredClone(cache.get(index))
  const write = uni.setStorageSync
  uni.setStorageSync = (k, value) => {
    if (k === index) throw new Error('index write refused')
    write(k, value)
  }
  reads.length = writes.length = 0
  const edit = { ...matches[249], records: [emptyRound()] }
  updateMatch(edit)
  assert.deepEqual(writes, [key(edit.id)])
  assert.ok(reads.length <= 4, '更新不能遍历历史')
  assert.ok(reads.every(k => k === index || k === key(edit.id)))
  assert.deepEqual(cache.get(index), before)
  assert.deepEqual(cache.get(key(edit.id)), edit)
})

test('按编号打开只读取指定对局，保留旧番数和处罚草稿，不误读其他环境', async t => {
  const { loadMatchById } = await vite.ssrLoadModule('/src/adapters/storage.ts')
  const { reads, cache, index, key } = storageFixture(t)
  const record = { ...emptyRound(), fan: 25, fanIds: [22, 76], winner: 0, discarder: 1 }
  const active = { ...newMatchRecord('a/b:甲', 1), startTime: 2, records: [record],
    penaltyDraft: { index: 1, round: { ...emptyRound(), penalties: [
      { seat: 2, kind: 'notReady', changes: [10, 10, -30, 10] },
    ] } } }
  saveMatches([newMatchRecord('other', 1), active])
  reads.length = 0
  assert.deepEqual(loadMatchById(active.id), active)
  assert.ok(reads.every(k => k === key(active.id) || k === index))
  assert.ok(reads.length <= 3)
  assert.equal(loadMatchById('unknown'), undefined)
  cache.set(key('orphan'), newMatchRecord('orphan', 1))
  assert.equal(loadMatchById('orphan'), undefined)
  uni.getAccountInfoSync = () => ({ miniProgram: { envVersion: 'trial' } })
  assert.equal(loadMatchById(active.id), undefined)
  cache.set(MATCH_STORAGE_KEY + '-test', [null, { name: '旧局' }])
  assert.equal(loadMatchById('legacy-1').name, '旧局')
})

test('索引消失、结构损坏或重复时按当前环境重建，新建和重开均不遮住旧局', async t => {
  const { createMatch, loadMatchById } = await vite.ssrLoadModule('/src/adapters/storage.ts')
  const { cache, index, key } = storageFixture(t)
  const first = newMatchRecord('old/甲', 1)
  const second = newMatchRecord('old%乙', 2)
  cache.set(key(first.id), first)
  cache.set(key(second.id), second)
  cache.set(MATCH_STORAGE_KEY + '-test-record-v2:trial', newMatchRecord('trial', 3))
  cache.set(MATCH_STORAGE_KEY + '-record-v2:%zz', { unrecognized: true })
  for (const broken of [undefined, 'broken', ['bad', 'bad'], { version: 2, ids: null }]) {
    if (broken === undefined) cache.delete(index)
    else cache.set(index, broken)
    assert.equal(loadMatchCount(), 2)
    assert.deepEqual(loadMatches({ strict: true }), [second, first])
    assert.deepEqual(cache.get(index).ids, [second.id, first.id])
  }
  cache.delete(index)
  const created = createMatch()
  assert.deepEqual(loadMatches().map(row => row.id), [created.id, second.id, first.id])
  assert.deepEqual(loadMatchById(first.id), first)
  assert.deepEqual(cache.get(MATCH_STORAGE_KEY + '-record-v2:%zz'), { unrecognized: true })
})

test('单局缺失、损坏或读盘异常都不会挡住好局，不清除异常原件或其他索引项', async t => {
  const { loadMatchById, createMatch } = await vite.ssrLoadModule('/src/adapters/storage.ts')
  const { cache, index, key, messages } = storageFixture(t)
  const rows = ['missing', 'corrupt', 'mismatch', 'busy', 'good', 'last'].map((id, i) => newMatchRecord(id, i + 1))
  saveMatches(rows)
  const broken = { ...rows[1], records: [{ ...emptyRound(), penalties: [{ kind: 'bad' }] }] }
  cache.delete(key('missing'))
  cache.set(key('corrupt'), broken)
  cache.set(key('mismatch'), rows[3])
  const read = uni.getStorageSync
  uni.getStorageSync = k => {
    if (k === key('busy')) throw new Error('IO')
    return read(k)
  }
  assert.deepEqual(loadMatches(), rows.slice(4))
  assert.match(messages[0], /部分/)
  assert.throws(() => loadMatches({ strict: true }))
  assert.equal(loadMatchById('missing'), undefined)
  assert.equal(loadMatchById('mismatch'), undefined)
  assert.equal(loadMatchById('corrupt'), undefined)
  assert.deepEqual(loadMatchById('good'), rows[4])
  assert.throws(() => updateMatch(rows[1]))
  const edit = { ...rows[4], name: '已更新' }
  updateMatch(edit)
  const created = createMatch()
  deleteMatch('last')
  assert.deepEqual(loadMatches(), [created, edit])
  assert.deepEqual(cache.get(index).ids, [created.id, ...rows.slice(0, 5).map(row => row.id)])
  assert.deepEqual(cache.get(key('corrupt')), broken)
  assert.deepEqual(cache.get(key('mismatch')), rows[3])
  uni.getStorageSync = read
  assert.deepEqual(loadMatchById('busy'), rows[3])
})

test('底部计分跳过打不开的单局，命中进行中的对局后不再查后续记录', async t => {
  const { openSection } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  const { reads, cache, key, writes } = storageFixture(t)
  let destination = ''
  globalThis.getCurrentPages = () => [{ route: 'pages/index/index' }]
  t.after(() => { delete globalThis.getCurrentPages })
  uni.navigateTo = opts => { destination = opts.url; opts.success() }
  saveMatches([
    newMatchRecord('unavailable', 10), newMatchRecord('not-started', 9),
    { ...newMatchRecord('started', 8), startTime: 11 }, newMatchRecord('old', 7),
  ])
  cache.delete(key('unavailable'))
  reads.length = writes.length = 0
  openSection('score')
  assert.equal(destination, '/pages/scoreboard/index?id=started')
  assert.ok(!reads.includes(key('old')))
  assert.deepEqual(writes, [])
  assert.equal(loadMatchCount(), 3)
  destination = ''
  for (const id of ['not-started', 'started', 'old']) cache.delete(key(id))
  openSection('score')
  assert.equal(destination, '')
  assert.deepEqual(writes, [], '历史异常不能自动新建空局')
})

test('本机删除须确认且只弹一次，取消、离开、存档变更和弹窗失败均不删除', async t => {
  const { confirmHistoryDeletion } = await vite.ssrLoadModule('/src/pages/history/delete-match.ts')
  const { cache, key } = storageFixture(t)
  const other = newMatchRecord('other', 123)
  const original = { ...newMatchRecord('target', 200), name: '本地测试', names: ['甲', '乙', '丙', '丁'] }
  saveMatches([original, other])
  const calls = []
  uni.showModal = options => { calls.push(options) }
  const request = (current = true) => confirmHistoryDeletion(original, () => current)
  const canceled = request()
  assert.equal(await request(), false)
  assert.equal(calls.length, 1)
  assert.match(calls[0].title, /本机/)
  assert.match(calls[0].content, /本地测试/)
  assert.match(calls[0].content, /云端/)
  calls[0].success({ confirm: false })
  assert.equal(await canceled, false)
  const fail = request()
  calls.at(-1).fail()
  assert.equal(await fail, false)
  const left = request(false)
  calls.at(-1).success({ confirm: true })
  assert.equal(await left, false)
  assert.deepEqual(loadMatches(), [original, other])
  const changed = request()
  const edited = { ...original, name: '刚刚修改' }
  updateMatch(edited)
  calls.at(-1).success({ confirm: true })
  assert.equal(await changed, false)
  assert.deepEqual(loadMatches(), [edited, other])
  const accepted = confirmHistoryDeletion(edited, () => true)
  calls.at(-1).success({ confirm: true })
  assert.equal(await accepted, true)
  assert.equal(cache.has(key('target')), false)
  assert.deepEqual(loadMatches(), [other])
})

test('存储接近容量上限时仅提醒一次，不删除或改写存档，空间恢复后可再次提醒', t => {
  const { messages, cache, writes } = storageFixture(t)
  saveMatches([newMatchRecord('safe', 1)])
  writes.length = 0
  let used = 89
  uni.getStorageInfoSync = () => ({ keys: [...cache.keys()], currentSize: used, limitSize: 100 })
  assert.equal(loadMatchCount(), 1)
  assert.equal(messages.length, 0)
  used = 90
  assert.equal(loadMatchCount(), 1)
  assert.equal(loadMatchCount(), 1)
  assert.equal(messages.length, 1)
  assert.match(messages[0], /备份/)
  used = 50
  loadMatchCount()
  used = 98
  assert.equal(loadMatchCount(), 1)
  assert.equal(messages.length, 2)
  assert.deepEqual(writes, [])
})

test('旧数组中的重复编号和自动编号碰撞，迁移前后均能逐局找回原内容', async t => {
  const { loadMatchById } = await vite.ssrLoadModule('/src/adapters/storage.ts')
  const { cache, index } = storageFixture(t)
  const legacy = [
    { name: '无编号' }, null, { name: '原有自动编号', id: 'legacy-0' },
    { name: '第一局', id: 'same' }, { name: '第二局', id: 'same' },
  ]
  cache.set(MATCH_STORAGE_KEY, structuredClone(legacy))
  const original = loadMatches()
  assert.equal(new Set(original.map(row => row.id)).size, 4)
  assert.equal(original[1].id, 'legacy-0')
  assert.equal(original[2].id, 'same')
  original.forEach(row => assert.deepEqual(loadMatchById(row.id), row))
  assert.deepEqual(cache.get(MATCH_STORAGE_KEY), legacy)
  updateMatch(newMatchRecord('next', 99))
  assert.equal(cache.get(index).ids.length, 5)
  assert.deepEqual(loadMatches().slice(1), original)
  original.forEach(row => assert.deepEqual(loadMatchById(row.id), row))
})

test('新建提交索引失败只回滚新增键，重建索引不复活失败记录，再试可成功', t => {
  const { cache, index, key } = storageFixture(t)
  const first = newMatchRecord('first', 1000)
  const next = newMatchRecord('second', 2000)
  saveMatches([first])
  const before = structuredClone(cache)
  const set = uni.setStorageSync
  uni.setStorageSync = (k, value) => {
    if (k === index) throw new Error('index full')
    set(k, value)
  }
  assert.throws(() => updateMatch(next), /index full/)
  assert.deepEqual(cache, before)
  cache.delete(index)
  assert.deepEqual(loadMatches({ strict: true }), [first])
  assert.equal(cache.has(key(next.id)), false)
  uni.setStorageSync = set
  updateMatch(next)
  assert.deepEqual(loadMatches({ strict: true }), [next, first])
})

test('微信静默拒绝移除时恢复原索引，确认删除不会误报成功', t => {
  const { cache, key } = storageFixture(t)
  const rows = [newMatchRecord('kept', 1), newMatchRecord('target', 2)]
  saveMatches(rows)
  const remove = uni.removeStorageSync
  uni.removeStorageSync = () => {}
  assert.throws(() => deleteMatch('target', rows[1]))
  assert.deepEqual(loadMatches(), rows)
  assert.deepEqual(cache.get(key('target')), rows[1])
  uni.removeStorageSync = remove
  assert.equal(deleteMatch('target', rows[1]), true)
  assert.deepEqual(loadMatches(), [rows[0]])
})

test('迁移中断且新旧存档共存时，同编号不同内容均保留，相同内容不复制', async t => {
  const { loadMatchById } = await vite.ssrLoadModule('/src/adapters/storage.ts')
  const { cache, index, key } = storageFixture(t)
  const old = newMatchRecord('old', 1)
  const another = newMatchRecord('another', 2)
  const independent = { ...old, name: '已录分', startTime: 3, records: [{ ...emptyRound(), draw: true }] }
  const unchanged = newMatchRecord('same', 4)
  cache.set(MATCH_STORAGE_KEY, [old, unchanged])
  cache.set(key('old'), independent)
  cache.set(key('another'), another)
  cache.set(key('same'), unchanged)
  const initial = loadMatches()
  assert.equal(loadMatchCount(), 4)
  assert.deepEqual(loadMatchById('old'), independent)
  const copy = initial.find(row => row.createdAt === 1 && !row.startTime)
  assert.ok(copy && copy.id !== old.id)
  assert.deepEqual(loadMatchById(copy.id), { ...old, id: copy.id })
  const set = uni.setStorageSync
  uni.setStorageSync = (k, value) => {
    if (k === index) throw new Error('index full')
    set(k, value)
  }
  const added = newMatchRecord('added', 5)
  assert.throws(() => updateMatch(added), /index full/)
  assert.deepEqual(loadMatches(), initial)
  assert.deepEqual(cache.get(MATCH_STORAGE_KEY), [old, unchanged])
  uni.setStorageSync = set
  updateMatch(added)
  assert.deepEqual(loadMatches(), [added, ...initial])
  assert.deepEqual(cache.get(key('old')), independent)
  assert.equal(cache.get(index).ids.length, 5)
})

test('批量保存只写变动的单局和一次索引，重复保存不写入', t => {
  const { writes, index, key, cache } = storageFixture(t)
  const rows = ['a', 'b', 'c', 'd'].map((id, i) => newMatchRecord(id, 100 + i))
  saveMatches(rows)
  assert.equal(writes.filter(k => k === index).length, 1)
  writes.length = 0
  const kept = [rows[0], { ...rows[3], name: '已修改' }]
  saveMatches(kept)
  assert.deepEqual(writes, [key('d'), index])
  assert.deepEqual(loadMatches(), kept)
  assert.equal(cache.has(key('b')), false)
  assert.equal(cache.has(key('c')), false)
  writes.length = 0
  saveMatches(kept)
  assert.deepEqual(writes, [])
})

test('独立存储迁移失败保留旧数组，修复后可以安全重试', (t) => {
  const legacy = newMatchRecord('legacy-safe', 1000)
  const cache = new Map([[MATCH_STORAGE_KEY, [legacy]]])
  let failIndex = true
  globalThis.uni = {
    getStorageSync: (key) => cache.get(key),
    setStorageSync: (key, value) => {
      if (failIndex && key === `${MATCH_STORAGE_KEY}-index-v2`) throw new Error('storage full')
      cache.set(key, structuredClone(value))
    },
    removeStorageSync: (key) => cache.delete(key),
    getStorageInfoSync: () => ({ keys: [...cache.keys()] }),
  }
  t.after(() => { delete globalThis.uni })

  assert.throws(() => updateMatch(newMatchRecord('new-safe', 2000)), /storage full/)
  assert.ok(cache.has(MATCH_STORAGE_KEY))
  assert.deepEqual(loadMatches().map((match) => match.id), ['legacy-safe'])
  failIndex = false
  updateMatch(newMatchRecord('new-safe', 2000))
  assert.equal(cache.has(MATCH_STORAGE_KEY), false)
  assert.deepEqual(loadMatches().map((match) => match.id), ['new-safe', 'legacy-safe'])
})

test('索引校验失败时可以从独立对局键重建顺序', (t) => {
  const first = newMatchRecord('first', 1000)
  const second = newMatchRecord('second', 2000)
  const indexKey = `${MATCH_STORAGE_KEY}-index-v2`
  const cache = new Map([
    [indexKey, { version: 2, ids: ['first', 'second'], checksum: 'broken' }],
    [`${MATCH_STORAGE_KEY}-record-v2:first`, first],
    [`${MATCH_STORAGE_KEY}-record-v2:second`, second],
  ])
  globalThis.uni = {
    getStorageSync: (key) => cache.get(key),
    setStorageSync: (key, value) => cache.set(key, structuredClone(value)),
    getStorageInfoSync: () => ({ keys: [...cache.keys()] }),
  }
  t.after(() => { delete globalThis.uni })
  assert.deepEqual(loadMatches().map((match) => match.id), ['second', 'first'])
  assert.deepEqual(cache.get(indexKey).ids, ['second', 'first'])
  assert.notEqual(cache.get(indexKey).checksum, 'broken')
})

test('首页计数与历史页兼容相同的旧存档，无需解析盘分', (t) => {
  let saved = [null, {}, [], false, '旧版', { id: 1 }, newMatchRecord('test', 10)]
  const notices = []
  globalThis.uni = { getStorageSync: () => saved, showToast: ({ title }) => notices.push(title) }
  t.after(() => { delete globalThis.uni })

  assert.equal(loadMatchCount(), loadMatches().length)
  saved = [{ get records() { assert.fail('计数不应读取盘分') } }]
  assert.equal(loadMatchCount(), 1)
  saved = 'invalid'
  assert.equal(loadMatchCount(), 0)
  assert.equal(notices.length, 1)
})

test('改单局和删除只遍历其他对局的标识，不重建或深拷贝其盘分', (t) => {
  const other = { id: 'other', get records() { assert.fail('不应读取无关盘分') } }
  const match = newMatchRecord('editable', 1000)
  let saved = [other, match]
  globalThis.uni = {
    getStorageSync: () => saved,
    setStorageSync: (_key, value) => { saved = value },
  }
  t.after(() => { delete globalThis.uni })

  updateMatch({ ...match, name: '已修改' })
  assert.equal(saved[1].name, '已修改')
  deleteMatch(match.id)
  assert.deepEqual(saved.map((item) => item.id), ['other'])
})

test('按原下标固定旧局 ID，单键写入失败后可以按原顺序重试', (t) => {
  const key = 'mcr-scoreboard-matches'
  const original = [null, { name: '旧局甲' }, [], { id: '', name: '旧局乙' }, { id: 7, name: '旧局丙' }]
  let saved = structuredClone(original)
  let fail = true
  let writes = 0
  globalThis.uni = {
    getStorageSync: () => saved,
    setStorageSync(storageKey, value) {
      assert.equal(storageKey, key)
      writes++
      if (fail) throw new Error('storage full')
      saved = value
    },
  }
  t.after(() => { delete globalThis.uni })
  const match = newMatchRecord('new', 1000)
  assert.throws(() => updateMatch(match), /storage full/)
  assert.throws(() => deleteMatch('legacy-1'), /storage full/)
  assert.equal(writes, 2)
  assert.deepEqual(saved, original)
  fail = false
  updateMatch(match)
  assert.deepEqual(saved.map((item) => item.id), ['new', 'legacy-1', 'legacy-3', 'legacy-4'])
  deleteMatch('legacy-1')
  const edited = { ...loadMatches()[1], name: '改名' }
  updateMatch(edited)
  assert.equal(writes, 5)
  assert.deepEqual(loadMatches().map((item) => [item.id, item.name]),
    [['new', match.name], ['legacy-3', '改名'], ['legacy-4', '旧局丙']])
})

test('批量保存和改单局均与后续编辑隔离', (t) => {
  let saved
  globalThis.uni = {
    getStorageSync: () => saved,
    setStorageSync: (_key, value) => { saved = value },
  }
  t.after(() => { delete globalThis.uni })
  const match = { ...newMatchRecord('editable', 1000), records: [emptyRound()] }
  saveMatches([match])
  match.records[0].fanIds.push(43)
  assert.deepEqual(loadMatches()[0].records[0].fanIds, [])
  updateMatch(match)
  match.records[0].fanIds.push(44)
  assert.deepEqual(loadMatches()[0].records[0].fanIds, [43])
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
  assert.equal(loadMatchCount(), 0)
  updateMatch(trialRecord)
  assert.deepEqual(loadMatches(), [trialRecord])

  envVersion = 'release'
  assert.equal(loadMatchCount(), 2)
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
  assert.equal(loadMatchCount(), 1)
  deleteMatch(scratch.id)
  assert.deepEqual(loadMatches(), [])
  assert.equal(loadMatchCount(), 0)
})
