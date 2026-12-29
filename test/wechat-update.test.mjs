import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  define: { 'import.meta.env.VITE_ROOM_CLOUD_TEST': JSON.stringify('local-mock') },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
after(() => vite.close())

async function setup(t) {
  const { createWechatUpdates } = await vite.ssrLoadModule('/src/adapters/wechat-update.ts')
  const { canRestartFromHome } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const hooks = {}
  const manager = {
    onCheckForUpdate: t.mock.fn(fn => { hooks.check = fn }),
    onUpdateReady: t.mock.fn(fn => { hooks.ready = fn }),
    onUpdateFailed: t.mock.fn(fn => { hooks.failed = fn }),
    applyUpdate: t.mock.fn(),
  }
  const home = { route: 'pages/index/index' }
  const pages = [home]
  globalThis.getCurrentPages = () => pages
  globalThis.uni = { getUpdateManager: t.mock.fn(() => manager) }
  t.after(() => {
    delete globalThis.uni
    delete globalThis.getCurrentPages
  })
  const updates = createWechatUpdates()
  return { updates, hooks, manager, pages, home, canRestartFromHome, settle: () => t.mock.timers.tick(1000) }
}

test('首页可交互且微信已下载才提示，用户确认后只重启一次', async t => {
  const { updates, hooks, manager, canRestartFromHome, settle } = await setup(t)
  updates.install()
  updates.install()
  assert.equal(uni.getUpdateManager.mock.callCount(), 1)
  assert.equal(manager.onUpdateReady.mock.callCount(), 1)
  updates.foreground(true)
  updates.enterHome(canRestartFromHome)
  hooks.check({ hasUpdate: true })
  settle()
  assert.equal(updates.prompt.value, false)
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 0)
  hooks.ready()
  hooks.ready()
  assert.equal(updates.available.value, false, '自动提示前不闪现手动更新按钮')
  settle()
  assert.equal(updates.prompt.value, true)
  assert.equal(updates.available.value, false)
  assert.equal(manager.applyUpdate.mock.callCount(), 0)
  updates.confirm()
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 1)
})

test('冷启动就绪、后台恢复、计分页和房间页面都等安全返回首页才提示', async t => {
  const { updates, hooks, manager, pages, home, canRestartFromHome, settle } = await setup(t)
  updates.install()
  hooks.ready()
  updates.foreground(true)
  settle()
  assert.equal(updates.prompt.value, false)
  for (const route of ['pages/scoreboard/index', 'pages/room/scoreboard', 'pages/room/waiting',
    'pages/room/index', 'pages/room/join', 'pages/room/profile', 'pages/room/cloud-history', 'pages/history/index']) {
    updates.enterHome(canRestartFromHome)
    pages.push({ route })
    settle()
    assert.equal(updates.prompt.value, false, route)
    updates.leaveHome(canRestartFromHome)
    updates.foreground(false)
    hooks.ready()
    updates.foreground(true)
    settle()
    assert.equal(updates.prompt.value, false, route)
    pages.pop()
  }
  pages.unshift({ route: 'pages/room/scoreboard' })
  updates.enterHome(canRestartFromHome)
  settle()
  assert.equal(updates.prompt.value, false)
  pages.splice(0, pages.length, home)
  updates.enterHome(canRestartFromHome)
  settle()
  assert.equal(updates.prompt.value, true)
  pages.push({ route: 'pages/scoreboard/index' })
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 0)
  assert.equal(updates.prompt.value, false)
})

test('点击稍后更新只保留入口，重复回调和切换前后台不打扰，手动确认再次检查安全状态', async t => {
  const { updates, hooks, manager, canRestartFromHome, settle } = await setup(t)
  updates.install()
  updates.foreground(true)
  updates.enterHome(canRestartFromHome)
  hooks.ready()
  settle()
  updates.later()
  assert.equal(updates.available.value, true)
  updates.foreground(false)
  updates.foreground(true)
  updates.leaveHome(canRestartFromHome)
  updates.enterHome(canRestartFromHome)
  hooks.check({ hasUpdate: true })
  hooks.ready()
  settle()
  assert.equal(updates.ready.value, true)
  assert.equal(updates.prompt.value, false)
  updates.open()
  assert.equal(updates.available.value, false)
  assert.equal(updates.prompt.value, true)
  updates.foreground(false)
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 0)
  updates.foreground(true)
  updates.open()
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 1)
})

test('页面跳转期间不弹窗，确认前再检查是否已开始导航', async t => {
  const { updates, hooks, manager, canRestartFromHome, settle } = await setup(t)
  const { openSection } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  let next
  uni.navigateTo = options => { next = options }
  updates.install()
  updates.foreground(true)
  updates.enterHome(canRestartFromHome)
  hooks.ready()
  openSection('history')
  settle()
  assert.equal(updates.prompt.value, false)
  next.success()
  updates.enterHome(canRestartFromHome)
  settle()
  assert.equal(updates.prompt.value, true)
  openSection('history')
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 0)
  next.success()
})

test('微信已接受新建但计分页还没入栈时，不能在首页更新', async t => {
  const { updates, hooks, manager, pages, canRestartFromHome, settle } = await setup(t)
  const { openNewMatch, setPageTitle } = await vite.ssrLoadModule('/src/adapters/navigation.ts')
  let id
  uni.getDeviceInfo = () => ({ platform: 'devtools' })
  uni.setNavigationBarTitle = () => {}
  uni.navigateTo = ({ url, success }) => {
    id = decodeURIComponent(url.split('?id=')[1])
    success()
  }
  updates.install()
  updates.foreground(true)
  updates.enterHome(canRestartFromHome)
  hooks.ready()
  openNewMatch()
  assert.ok(id)
  settle()
  assert.equal(updates.prompt.value, false)
  assert.equal(canRestartFromHome(), false)
  pages.push({ route: 'pages/scoreboard/index', options: { id } })
  setPageTitle('计分')
  updates.leaveHome(canRestartFromHome)
  assert.equal(manager.applyUpdate.mock.callCount(), 0)
  pages.pop()
  updates.enterHome(canRestartFromHome)
  settle()
  assert.equal(updates.prompt.value, true)
})

test('房间提交和备份同时未返回，回到首页后等最后一个请求结束才能更新', async t => {
  const { updates, hooks, manager, canRestartFromHome, settle } = await setup(t)
  updates.install()
  updates.foreground(true)
  const recordDone = updates.hold()
  const backupDone = updates.hold()
  hooks.ready()
  updates.enterHome(canRestartFromHome)
  settle()
  updates.open()
  assert.equal(updates.prompt.value, false)
  recordDone()
  recordDone()
  settle()
  assert.equal(updates.prompt.value, false)
  backupDone()
  settle()
  assert.equal(updates.prompt.value, true)
  const busyAgain = updates.hold()
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 0)
  busyAgain()
  settle()
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 1)
})

test('下载失败、用户离开和重启异常均不中断使用，重启异常后可手动重试', async t => {
  const { updates, hooks, manager, canRestartFromHome, settle } = await setup(t)
  updates.install()
  updates.foreground(true)
  updates.enterHome(canRestartFromHome)
  hooks.check({ hasUpdate: false })
  settle()
  assert.equal(updates.prompt.value, false)
  hooks.ready()
  hooks.failed()
  settle()
  assert.equal(updates.available.value, false)
  updates.open()
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 0)
  hooks.ready()
  updates.leaveHome(canRestartFromHome)
  settle()
  assert.equal(updates.prompt.value, false)
  updates.enterHome(canRestartFromHome)
  settle()
  manager.applyUpdate.mock.mockImplementationOnce(() => { throw new Error('restart refused') })
  assert.equal(updates.confirm(), false)
  assert.equal(updates.prompt.value, false)
  assert.equal(updates.available.value, true)
  updates.open()
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 2)
  assert.equal(updates.available.value, false)
})

test('微信低版本没有更新接口或初始化抛错时，仍可安全进入首页', async t => {
  const { updates, canRestartFromHome, settle } = await setup(t)
  delete uni.getUpdateManager
  updates.install()
  uni.getUpdateManager = () => { throw new Error('not supported') }
  updates.install()
  updates.foreground(true)
  updates.enterHome(canRestartFromHome)
  settle()
  assert.equal(updates.available.value, false)
  assert.equal(updates.prompt.value, false)
})

test('当前版本以微信正式包为准，体验版、开发版、空值和异常都用构建版本', async t => {
  const { miniProgramVersion } = await vite.ssrLoadModule('/src/adapters/wechat-update.ts')
  t.after(() => { delete globalThis.uni })
  globalThis.uni = {}
  const fallback = '1.2.7'
  assert.equal(miniProgramVersion(fallback), fallback)
  for (const envVersion of ['develop', 'trial', 'release']) {
    uni.getAccountInfoSync = () => ({ miniProgram: { envVersion, version: ' 2.3.0 ' } })
    assert.equal(miniProgramVersion(fallback), envVersion === 'release' ? '2.3.0' : fallback)
  }
  uni.getAccountInfoSync = () => ({ miniProgram: { envVersion: 'release', version: ' ' } })
  assert.equal(miniProgramVersion(fallback), fallback)
  uni.getAccountInfoSync = () => { throw new Error('not available') }
  assert.equal(miniProgramVersion(fallback), fallback)
})

test('房间客户端发出录分、备份请求后，成功和断网都能释放更新等待', async t => {
  const { hooks, manager, canRestartFromHome, settle } = await setup(t)
  const { wechatUpdates } = await vite.ssrLoadModule('/src/adapters/wechat-update.ts')
  const { callRoom } = await vite.ssrLoadModule('/src/room/client.ts')
  const pending = []
  uni.getAccountInfoSync = () => ({ miniProgram: { envVersion: 'trial' } })
  globalThis.wx = { cloud: {
    init() {},
    callFunction: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  } }
  t.after(() => { delete globalThis.wx })
  wechatUpdates.install()
  wechatUpdates.foreground(true)
  const score = callRoom('record', { draft: {} })
  const backup = callRoom('backupPersonal', { match: { records: [] } })
  hooks.ready()
  wechatUpdates.enterHome(canRestartFromHome)
  settle()
  assert.equal(wechatUpdates.prompt.value, false)
  pending[0].resolve({ result: { ok: true, data: { version: 2 } } })
  assert.equal((await score).version, 2)
  settle()
  assert.equal(wechatUpdates.prompt.value, false)
  pending[1].reject(new Error('offline'))
  await assert.rejects(backup, { code: 'OFFLINE' })
  settle()
  assert.equal(wechatUpdates.prompt.value, true)
  assert.equal(manager.applyUpdate.mock.callCount(), 0)
  wechatUpdates.leaveHome(canRestartFromHome)
})

test('模拟更新前后旧数组、独立存档、处罚暂存、房间待提交草稿和偏好均保持原值', async t => {
  const { updates, hooks, manager, canRestartFromHome, settle } = await setup(t)
  const storage = await vite.ssrLoadModule('/src/adapters/storage.ts')
  const { newMatchRecord, stagePenaltyDraft } = await vite.ssrLoadModule('/src/core/matches.ts')
  const { loadRoomDraft, saveRoomDraft } = await vite.ssrLoadModule('/src/room/scoring-drafts.ts')
  const { roomRoundDraftKey } = await vite.ssrLoadModule('/src/room/scoring.ts')
  const data = new Map()
  let envVersion = 'release'
  Object.assign(uni, {
    getDeviceInfo: () => ({ platform: 'android' }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
    getStorageInfoSync: () => ({ keys: [...data.keys()] }),
    getStorageSync: key => structuredClone(data.get(key)),
    setStorageSync: (key, value) => data.set(key, structuredClone(value)),
    removeStorageSync: key => data.delete(key),
  })
  const round = {
    adjustments: [0, 0, 0, 0], fan: 8, fanIds: [43], winner: 0, discarder: 1, draw: false,
    penalties: [{ seat: 3, kind: 'wrongTile', changes: [10, 10, 10, -30] }],
  }
  const match = stagePenaltyDraft({
    ...newMatchRecord('active', 1), names: ['甲', '乙', '丙', '丁'], startTime: 2, records: [round],
  }, 1, round)
  const old = { ...newMatchRecord('legacy', 1), startTime: 2, endTime: 3 }
  storage.updateMatch(match)
  assert.ok(data.has(storage.MATCH_STORAGE_KEY + '-index-v2'))
  data.set(storage.MATCH_STORAGE_KEY + '-test', [old])
  const key = roomRoundDraftKey('release', 'user', 'room')
  const draft = {
    index: 1, version: 4, outcome: 'discard', fields: round,
    pending: { operationId: 'pending', expectedVersion: 4, draft: round },
  }
  saveRoomDraft(key, draft)
  storage.saveNavCollapsed(true)
  data.set('mcr-language', 'en')
  const before = structuredClone(data)
  const mutate = t.mock.fn()
  uni.clearStorageSync = uni.removeStorageSync = uni.setStorageSync = mutate
  updates.install()
  updates.foreground(true)
  updates.enterHome(canRestartFromHome)
  hooks.ready()
  settle()
  updates.later()
  updates.open()
  updates.confirm()
  assert.equal(manager.applyUpdate.mock.callCount(), 1)
  assert.deepEqual(storage.loadMatches({ strict: true }), [match])
  assert.deepEqual(loadRoomDraft(key), draft)
  assert.equal(storage.loadNavCollapsed(), true)
  envVersion = 'trial'
  assert.deepEqual(storage.loadMatches({ strict: true }), [old])
  assert.equal(mutate.mock.callCount(), 0)
  assert.deepEqual(data, before)
})
