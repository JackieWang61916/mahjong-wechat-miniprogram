import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  define: {
    'import.meta.env.VITE_ROOM_CLOUD_TEST': JSON.stringify(' shared-rooms '),
    'import.meta.env.VITE_ROOM_CLOUD_RELEASE': JSON.stringify(' shared-rooms '),
  },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
after(() => vite.close())

test('按小程序版本选择云环境和云函数，不回退到另一版本的配置', async () => {
  const { selectRoomTarget } = await vite.ssrLoadModule('/src/room/client.ts')
  const testTarget = { env: 'test-rooms', functionName: 'mahjongRoom' }
  const releaseTarget = { env: 'production-rooms', functionName: 'mahjongRoomProd' }
  assert.deepEqual(selectRoomTarget('trial', 'test-rooms', 'production-rooms'), testTarget)
  assert.deepEqual(selectRoomTarget('develop', 'test-rooms', 'production-rooms'), testTarget)
  assert.deepEqual(selectRoomTarget('release', 'test-rooms', 'production-rooms'), releaseTarget)
  assert.throws(() => selectRoomTarget('trial', '', 'production-rooms'), { code: 'CONFIG' })
  assert.throws(() => selectRoomTarget('release', 'test-rooms', ''), { code: 'CONFIG' })
  assert.throws(() => selectRoomTarget('unknown', 'test-rooms', 'production-rooms'), { code: 'CONFIG' })
})

test('同一个云环境中，微信云调用仍按版本调用独立的房间函数', async (t) => {
  const { callRoom } = await vite.ssrLoadModule('/src/room/client.ts')
  const calls = []
  const initializations = []
  let version = 'trial'
  const globals = {
    uni: { getAccountInfoSync: () => ({ miniProgram: { envVersion: version } }) },
    wx: { cloud: {
      init: (options) => initializations.push(options),
      callFunction: async (options) => {
        calls.push(options)
        return { result: { ok: true, data: [] } }
      },
    } },
  }
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else delete globalThis[key]
    })
  }

  for (version of ['trial', 'develop', 'release']) {
    assert.deepEqual(await callRoom('list', {}), [])
  }
  assert.deepEqual(initializations, [{ env: 'shared-rooms', traceUser: false }])
  assert.deepEqual(calls, ['mahjongRoom', 'mahjongRoom', 'mahjongRoomProd'].map((name) => ({
    name, data: { action: 'list', penaltyVersion: 1 }, config: { env: 'shared-rooms' },
  })))
  version = 'trial'
  const draft = { winner: -1, discarder: -1, fan: 0, fanIds: [], draw: true, adjustments: [0,0,0,0],
    penalties: [{ seat: 0, kind: 'underMin', changes: [-30,10,10,10] }] }
  await callRoom('record', { roomId:'r',expectedVersion:1,operationId:'penalty',index:0,draft })
  await callRoom('backupPersonal', { match: { records: [draft] } })
  assert.deepEqual(calls.slice(-2).map(x => x.data.action), ['recordWithPenalties','backupWithPenalties'])
  assert.deepEqual(calls.at(-2).data.draft,draft)
})

test('迟到的旧版本及其他房间的响应无法回写当前比分', async () => {
  const { acceptRoomSnapshot } = await vite.ssrLoadModule('/src/room/useRoom.ts')
  const base = {
    roomId: 'a', owner: false, viewerSeat: 1, viewerKey: 'viewer',
    members: [{ seat: 0, name: '东' }, { seat: 1, name: '南' }],
    status: 'waiting', version: 5, match: null, expiresAt: 1000, updatedAt: 100,
  }
  assert.equal(acceptRoomSnapshot('a', base, { ...base, version: 4 }), base)
  assert.equal(acceptRoomSnapshot('a', base, { ...base, roomId: 'b', version: 6 }), base)
  assert.equal(acceptRoomSnapshot('a', base, { ...base, version: 6 }).version, 6)
})

test('连续录分增量可以合并，版本缺口会交给完整快照回退', async () => {
  const { applyRoomScoreDelta } = await vite.ssrLoadModule('/src/room/useRoom.ts')
  const current = {
    roomId: 'room', owner: false, viewerSeat: 1, viewerKey: 'viewer',
    members: [{ seat: 0, name: '东' }, { seat: 1, name: '南' }], status: 'playing', version: 4,
    match: { id: 'match', name: 'demo', createdAt: 1, startTime: 2, endTime: 0, names: ['东', '南', '西', '北'], records: [] },
    expiresAt: 1000, updatedAt: 100,
  }
  const record = { adjustments: [0, 0, 0, 0], fan: 8, winner: 1, discarder: 3, draw: false, fanIds: [],
    penalties: [{seat:3,kind:'wrongTile',changes:[10,10,10,-30]}] }
  const delta = { roomId: 'room', version: 5, updatedAt: 110, expiresAt: 2000, status: 'playing', matchId: 'match', index: 0, record }
  assert.deepEqual(applyRoomScoreDelta(current, delta).match.records, [record])
  const {scoreSummary}=await vite.ssrLoadModule('/src/core/matches.ts')
  assert.deepEqual(scoreSummary(applyRoomScoreDelta(current, delta).match.records).totals,[2,42,2,-46])
  assert.equal(applyRoomScoreDelta(current, { ...delta, version: 6 }), null)
})

test('等待房间的无变化轮询逐步退避，录分中的房间保持三秒同步', async () => {
  const { roomPollDelay } = await vite.ssrLoadModule('/src/room/useRoom.ts')
  assert.equal(roomPollDelay('waiting', 0, 0), 3000)
  assert.equal(roomPollDelay('waiting', 1, 0), 6000)
  assert.equal(roomPollDelay('waiting', 2, 0), 6000)
  assert.equal(roomPollDelay('waiting', 99, 0), 6000)
  assert.equal(roomPollDelay('playing', 99, 0), 3000)
  assert.equal(roomPollDelay('waiting', 0, 1), 6000)
  assert.equal(roomPollDelay('waiting', 0, 5), 30000)
})

test('扫码只接受当前小程序加入页携带的房间码', async () => {
  const { roomCodeFromScanPath, roomCodeScene } = await vite.ssrLoadModule('/src/pages/room/page-path.ts')
  const scene = 'aBCdeFGhijklMNOP_0123456789uvw-x'
  assert.equal(scene.length, 32)
  assert.equal(roomCodeScene(scene), scene)
  assert.equal(roomCodeScene('%61' + scene.slice(1)), scene)
  assert.equal(roomCodeScene(scene + '%0A'), undefined)
  assert.equal(roomCodeScene('%'), undefined)
  assert.equal(roomCodeFromScanPath(`pages/room/join?scene=${scene}`), scene)
  assert.equal(roomCodeFromScanPath(`/pages/room/join?from=scan&scene=${scene}`), scene)
  assert.equal(roomCodeFromScanPath(`https://site.invalid/pages/room/join?scene=${scene}`), undefined)
  assert.equal(roomCodeFromScanPath(`pages/room/index?scene=${scene}`), undefined)
  assert.equal(roomCodeFromScanPath(`pages/room/join?scene=${scene}&scene=${scene}`), undefined)
  assert.equal(roomCodeFromScanPath('pages/room/join?scene=invalid'), undefined)
})

test('邀请卡只在房间版本、有效期和连接状态均可信时可分享', async () => {
  const { canShareRoomInvitation } = await vite.ssrLoadModule('/src/room/invitation.ts')
  const ticket = { token: 'token', expiresAt: 2000, version: 7 }
  assert.equal(canShareRoomInvitation(ticket, 7, 1000, true, 'current'), true)
  assert.equal(canShareRoomInvitation(ticket, 8, 1000, true, 'current'), false)
  assert.equal(canShareRoomInvitation(ticket, 7, 2000, true, 'current'), false)
  assert.equal(canShareRoomInvitation(ticket, 7, 1000, true, 'offline'), false)
  assert.equal(canShareRoomInvitation(ticket, undefined, 1000, true, 'current'), false)
})
