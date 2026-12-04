import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import { createRoomService } from '../cloudfunctions/mahjongRoom/service.cjs'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
after(() => vite.close())
const rules = await vite.ssrLoadModule('/src/core/matches.ts')
const day = 24 * 60 * 60 * 1000

function fixture() {
  let now = Date.UTC(2026, 11, 4)
  let invitations = 0
  let rooms = new Map()
  let operations = new Map()
  let tail = Promise.resolve()
  const repository = {
    read: async (roomId) => structuredClone(rooms.get(roomId)),
    list: async (appId, openId, time) => structuredClone([...rooms.values()]
      .filter((room) => room.appId === appId && room.memberIds.includes(openId) && room.expiresAt > time)),
    transaction(callback) {
      const promise = tail.then(async () => {
        const stagedRooms = structuredClone(rooms)
        const stagedOperations = structuredClone(operations)
        const result = await callback({
          getRoom: async (id) => stagedRooms.get(id),
          setRoom: async (id, room) => stagedRooms.set(id, room),
          getOperation: async (id) => stagedOperations.get(id),
          setOperation: async (id, operation) => stagedOperations.set(id, operation),
        })
        rooms = stagedRooms
        operations = stagedOperations
        return result
      })
      tail = promise.catch(() => {})
      return promise
    },
  }
  const service = createRoomService(repository, rules, {
    now: () => now,
    makeToken: () => createHash('sha256').update(String(++invitations)).digest('hex').slice(0, 48),
  })
  function raw(openId, action, data = {}, appId = 'miniprogram-a') {
    return service({ action, ...data }, { appId, openId })
  }
  async function call(openId, action, data) {
    const result = await raw(openId, action, data)
    assert.equal(result.ok, true, JSON.stringify(result))
    return result.data
  }
  async function reject(openId, action, data, code) {
    const result = await raw(openId, action, data)
    assert.equal(result.ok, false)
    assert.equal(result.code, code, JSON.stringify(result))
    return result
  }
  async function waiting() {
    const room = await call('host-secret', 'create', { name: '东家', operationId: 'create-1' })
    const invite = await call('host-secret', 'invite', { roomId: room.roomId })
    return { room: invite.snapshot, token: invite.token }
  }
  async function playing() {
    const { room, token } = await waiting()
    let state = room
    for (const [id, name] of [['south-secret', '南家'], ['west-secret', '西家'], ['north-secret', '北家']]) {
      state = await call(id, 'join', { roomId: room.roomId, token, name })
    }
    return call('host-secret', 'start', {
      roomId: room.roomId, expectedVersion: state.version, operationId: 'start-1',
    })
  }
  return { call, raw, reject, waiting, playing, advance: (ms) => { now += ms } }
}

test('创建幂等并按发起人的微信身份查询房间', async () => {
  const { call, reject, raw } = fixture()
  const request = { name: '东家', operationId: 'create-1', openId: 'another' }
  const [first, second] = await Promise.all([
    call('host-secret', 'create', request),
    call('host-secret', 'create', request),
  ])
  assert.equal(first.roomId, second.roomId)
  assert.equal((await call('host-secret', 'list')).length, 1)
  assert.deepEqual(await call('stranger', 'list'), [])
  assert.equal((await raw('host-secret', 'get', { roomId: first.roomId }, 'other-app')).ok, false)
  await reject('host-secret', 'create', { ...request, name: '其他称呼' }, 'INVALID')
})

test('邀请、满员、原席恢复与快照隐私', async () => {
  const { call, reject, waiting } = fixture()
  const { room, token } = await waiting()
  const join = (openId, name) => call(openId, 'join', { roomId: room.roomId, token, name })
  await reject('outsider', 'get', { roomId: room.roomId }, 'FORBIDDEN')
  const south = await join('south-secret', '南家')
  const west = await join('west-secret', '西家')
  assert.equal(south.viewerSeat, 1)
  assert.notEqual(south.viewerKey, west.viewerKey)
  await join('north-secret', '北家')
  await reject('outsider', 'join', { roomId: room.roomId, token, name: '第五人' }, 'ROOM_FULL')
  const resumed = await call('south-secret', 'join', { roomId: room.roomId })
  assert.deepEqual(resumed.members.map(({ seat }) => seat), [0, 1, 2, 3])
  assert.equal(resumed.viewerSeat, south.viewerSeat)
  assert.equal(resumed.viewerKey, south.viewerKey)
  for (const privateValue of ['host-secret', 'south-secret', 'west-secret', 'north-secret', token]) {
    assert.ok(!JSON.stringify(resumed).includes(privateValue))
  }
  assert.deepEqual(await call('south-secret', 'get', { roomId: room.roomId, knownVersion: resumed.version }), { snapshot: null })
})

test('房主开局锁定席位并使用现有规则录分及修正', async () => {
  const { call, reject, playing } = fixture()
  const initial = await playing()
  const { roomId } = initial
  const draft = { ...rules.emptyRound(), fan: 12, winner: 1, discarder: 3 }
  const record = { roomId, index: 0, draft, expectedVersion: initial.version, operationId: 'round-1' }
  await reject('south-secret', 'record', record, 'FORBIDDEN')
  const first = await call('host-secret', 'record', record)
  assert.deepEqual(rules.scoreSummary(first.match.records).totals, [-8, 36, -8, -20])
  await reject('host-secret', 'seat', { roomId, from: 0, to: 1, expectedVersion: first.version }, 'INVALID')
  const corrected = await call('host-secret', 'record', {
    ...record, draft: { ...draft, fan: 13 }, expectedVersion: first.version, operationId: 'correction-1',
  })
  const guest = (await call('south-secret', 'get', { roomId })).snapshot
  assert.equal(guest.owner, false)
  assert.deepEqual(guest.match, corrected.match)
  assert.deepEqual(rules.scoreSummary(guest.match.records).totals, [-8, 37, -8, -21])
  const started = await call('host-secret', 'start', { roomId, expectedVersion: initial.version - 1, operationId: 'start-1' })
  assert.equal(started.match.startTime, initial.match.startTime)
  assert.equal(started.match.id, initial.match.id)
})

test('两个房主端争改同版本时仅一项写入成功', async () => {
  const { raw, playing } = fixture()
  const room = await playing()
  const draft = { ...rules.emptyRound(), draw: true }
  const record = { roomId: room.roomId, index: 0, draft, expectedVersion: room.version }
  const responses = await Promise.all([
    raw('host-secret', 'record', { ...record, operationId: 'racing-1' }),
    raw('host-secret', 'record', { ...record, operationId: 'racing-2' }),
  ])
  assert.equal(responses.filter(({ ok }) => ok).length, 1)
  const conflict = responses.find(({ ok }) => !ok)
  assert.equal(conflict.code, 'CONFLICT')
  assert.equal(conflict.snapshot.match.records.length, 1)
})

test('末盘响应丢失后原操作可以重试，终局拒绝新写入', async () => {
  const { call, reject, playing } = fixture()
  let room = await playing()
  const draft = { ...rules.emptyRound(), draw: true }
  for (let index = 0; index < 15; ++index) {
    room = await call('host-secret', 'record', {
      roomId: room.roomId, index, draft, expectedVersion: room.version, operationId: 'round-' + index,
    })
  }
  const last = { roomId: room.roomId, index: 15, draft, expectedVersion: room.version, operationId: 'last' }
  const finished = await call('host-secret', 'record', last)
  assert.equal(finished.status, 'finished')
  assert.equal(finished.match.records.length, 16)
  assert.deepEqual(await call('host-secret', 'record', last), finished)
  await reject('host-secret', 'record', { ...last, draft: { ...draft, adjustments: [1, 0, 0, 0] } }, 'INVALID')
  await reject('host-secret', 'record', { ...last, expectedVersion: finished.version, operationId: 'other' }, 'INVALID')
})

test('重发邀请令旧凭证失效，已入座者依然可返回', async () => {
  const { call, reject, waiting, advance } = fixture()
  const { room, token } = await waiting()
  const { roomId } = room
  await call('south-secret', 'join', { roomId, token, name: '南家' })
  const next = await call('host-secret', 'invite', { roomId })
  assert.notEqual(next.token, token)
  await reject('outsider', 'join', { roomId, token, name: '临时选手' }, 'INVITE_EXPIRED')
  assert.equal((await call('south-secret', 'join', { roomId, token })).viewerSeat, 1)
  advance(7 * day + 1)
  await reject('host-secret', 'get', { roomId }, 'EXPIRED')
})
