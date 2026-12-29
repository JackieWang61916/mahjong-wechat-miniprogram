import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import { createCloudRepository } from '../cloudfunctions/mahjongRoom/repository.cjs'
import { createRoomService } from '../cloudfunctions/mahjongRoom/service.cjs'
import { referencePairs } from './mcr-reference.mjs'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
after(() => vite.close())
const rules = await vite.ssrLoadModule('/src/core/matches.ts')
const day = 24 * 60 * 60 * 1000

function fixture({ generateRoomCode } = {}) {
  let now = Date.UTC(2026, 11, 4)
  let invitations = 0
  let rooms = new Map()
  let operations = new Map()
  let archives = new Map()
  let profiles = new Map()
  let failArchive = false
  let tail = Promise.resolve()
  const repository = {
    read: async (roomId) => structuredClone(rooms.get(roomId)),
    findRoomsByCode: async (appId, digest) => structuredClone([...rooms.values()]
      .filter((room) => room.appId === appId && room.qrInvite?.digest === digest)),
    list: async (appId, openId, time) => structuredClone([...rooms.values()]
      .filter((room) => room.appId === appId && room.memberIds.includes(openId) && room.expiresAt > time)),
    readArchive: async (roomId) => structuredClone(archives.get(roomId)),
    readProfile: async (id) => structuredClone(profiles.get(id)),
    listArchives: async (appId, openId, offset) => structuredClone([...archives.values()]
      .filter((room) => room.appId === appId && room.memberIds.includes(openId) && !room.hiddenFor?.includes(openId))
      .sort((left, right) => right.sortKey.localeCompare(left.sortKey))
      .slice(offset, offset + 20)),
    transaction(callback) {
      const promise = tail.then(async () => {
        const stagedRooms = structuredClone(rooms)
        const stagedOperations = structuredClone(operations)
        const stagedArchives = structuredClone(archives)
        const stagedProfiles = structuredClone(profiles)
        const result = await callback({
          getRoom: async (id) => stagedRooms.get(id),
          setRoom: async (id, room) => stagedRooms.set(id, room),
          getOperation: async (id) => stagedOperations.get(id),
          setOperation: async (id, operation) => stagedOperations.set(id, operation),
          getArchive: async (id) => stagedArchives.get(id),
          setArchive: async (id, archive) => {
            if (failArchive) throw new Error('测试归档写入失败')
            stagedArchives.set(id, archive)
          },
          setArchiveHiddenFor: async (id, hiddenFor) => {
            stagedArchives.get(id).hiddenFor = hiddenFor
          },
          getProfile: async (id) => stagedProfiles.get(id),
          setProfile: async (id, profile) => stagedProfiles.set(id, profile),
        })
        rooms = stagedRooms
        operations = stagedOperations
        archives = stagedArchives
        profiles = stagedProfiles
        return result
      })
      tail = promise.catch(() => {})
      return promise
    },
  }
  const service = createRoomService(repository, rules, {
    now: () => now,
    makeToken: () => createHash('sha256').update(String(++invitations)).digest('hex').slice(0, 48),
    generateRoomCode,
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
  return {
    call, raw, reject, waiting, playing, repository,
    readRoom: repository.read,
    readArchive: repository.readArchive,
    advance: (ms) => { now += ms },
    setArchiveFailure: (value) => { failArchive = value },
    purgeRooms() {
      for (const [id, room] of rooms) {
        if (room.expiresAt <= now) rooms.delete(id)
      }
    },
  }
}

const testRoomCode = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSJkAAAAASUVORK5CYII=', 'base64')

test('扫码和聊天预检各只查一次房间，只向新选手预填本人资料，已有座位直接恢复', async (t) => {
  let scene
  const { call, raw, reject, waiting, repository } = fixture({
    generateRoomCode: async (request) => { scene = request.scene; return testRoomCode },
  })
  const { room: { roomId }, token } = await waiting()
  const code = await call('host-secret', 'getRoomCode', { roomId, envVersion: 'trial' })
  const profile = await call('guest', 'saveProfile', { nickname: '小南', avatar: pngAvatar })
  const find = t.mock.method(repository, 'findRoomsByCode')
  const read = t.mock.method(repository, 'read')
  const lookup = t.mock.method(repository, 'readProfile')
  const scan = { scene, preflight: true, openId: 'host-secret' }
  const card = { roomId, inviteToken: token, openId: 'host-secret' }
  assert.deepEqual(await call('guest', 'resolveRoomCode', scan), { roomId, snapshot: null, profile })
  assert.equal(find.mock.callCount(), 1)
  assert.equal(read.mock.callCount(), 0)
  assert.deepEqual(await call('guest', 'get', card), { snapshot: null, profile })
  assert.equal(read.mock.callCount(), 1)
  assert.equal(lookup.mock.callCount(), 2)

  await reject('guest', 'get', { ...card, inviteToken: '0'.repeat(48) }, 'INVITE_EXPIRED')
  await reject('guest', 'get', { roomId }, 'FORBIDDEN')
  assert.equal((await raw('guest', 'resolveRoomCode', scan, 'other-app')).ok, false)
  assert.equal((await raw('guest', 'get', card, 'other-app')).ok, false)
  const seated = await call('guest', 'join', { roomId, scene, name: '南家' })
  assert.deepEqual(await call('guest', 'resolveRoomCode', scan), { roomId, snapshot: seated })
  assert.deepEqual(await call('guest', 'get', { ...card, inviteToken: 'expired' }), { snapshot: seated })
  assert.equal(lookup.mock.callCount(), 2)
  assert.ok(!JSON.stringify(seated).includes(code.imageUrl))
  assert.equal(seated.qrExpiresAt, undefined)
})

test('预检时资料读取失败仍可手动加入，满员和到期均由入座事务重新检查', async (t) => {
  let scene
  const { call, raw, reject, waiting, advance, repository } = fixture({
    generateRoomCode: async (request) => { scene = request.scene; return testRoomCode },
  })
  const { room: { roomId }, token } = await waiting()
  await call('host-secret', 'getRoomCode', { roomId, envVersion: 'trial' })
  const lookup = t.mock.method(repository, 'readProfile', async () => { throw new Error('资料读取失败') })
  const scan = { scene, preflight: true }
  const card = { roomId, inviteToken: token }
  assert.deepEqual(await call('guest', 'resolveRoomCode', scan), { roomId, snapshot: null, profile: null })
  assert.deepEqual(await call('fifth', 'get', card), { snapshot: null, profile: null })
  const joined = await call('guest', 'join', { roomId, scene, name: '南家', saveProfile: true })
  assert.equal(joined.viewerSeat, 1)
  await call('west', 'join', { roomId, token, name: '西家' })
  await call('north', 'join', { roomId, token, name: '北家' })
  await reject('fifth', 'join', { roomId, token, name: '第五人' }, 'ROOM_FULL')
  await reject('fifth', 'get', card, 'ROOM_FULL')
  await reject('fifth', 'resolveRoomCode', scan, 'ROOM_FULL')
  assert.equal(lookup.mock.callCount(), 2)

  const delayed = raw('fifth', 'join', { roomId, token, name: '第五人' })
  advance(30 * 60 * 1000)
  assert.equal((await delayed).code, 'INVITE_EXPIRED')
  await reject('fifth', 'get', card, 'INVITE_EXPIRED')
  await reject('fifth', 'resolveRoomCode', scan, 'INVITE_EXPIRED')
  assert.equal((await call('guest', 'get', card)).snapshot.viewerSeat, 1)
})

test('房间摘要保留卡片、管理和换座字段，旧版列表与详情继续提供盘分', async () => {
  const { call, waiting } = fixture()
  const { room: { roomId }, token } = await waiting()
  const checkCard = async (status) => {
    const [legacy] = await call('south', 'list')
    const [card] = await call('south', 'list', { summary: true })
    const { viewerKey, match, ...rest } = legacy
    assert.deepEqual(card, { ...rest, match: match && { name: match.name } })
    assert.equal(card.status, status)
    assert.equal(card.viewerSeat, 3)
    assert.deepEqual((await call('south', 'get', { roomId })).snapshot.match, match)
    return card.version
  }
  const guest = await call('south', 'join', { roomId, token, name: '南家' })
  await call('host-secret', 'seat', { roomId, expectedVersion: guest.version, from: 1, to: 3 })
  await checkCard('waiting')
  await call('west', 'join', { roomId, token, name: '西家' })
  const full = await call('north', 'join', { roomId, token, name: '北家' })
  const playing = await call('host-secret', 'start', { roomId, operationId: 'start', expectedVersion: full.version })
  await call('host-secret', 'record', {
    roomId, index: 0, draft: { ...rules.emptyRound(), draw: true }, operationId: 'record', expectedVersion: playing.version,
  })
  const expectedVersion = await checkCard('playing')
  await call('host-secret', 'finish', { roomId, expectedVersion, operationId: 'finish' })
  await checkCard('finished')
})

test('房间查询投影保留扫码鉴权、头像和到期信号，只有出码读取完整图片', async () => {
  const fields = []
  const query = {
    doc() { return this }, where() { return this }, orderBy() { return this }, limit() { return this },
    field(value) { fields.push(value); return this },
    async get() { return { data: [] } },
  }
  const rooms = createCloudRepository({ collection: () => query, command: { in: () => {}, gt: () => {} } })
  await rooms.read('room')
  assert.equal(fields.length, 0)
  await rooms.read('room', { view: true })
  await rooms.read('room', { view: true, withInvite: true })
  await rooms.findRoomsByCode('app', 'digest')
  await rooms.list('app', 'owner', 0, true)
  await rooms.list('app', 'owner', 0)
  const [poll, chat, scan, summary, legacy] = fields
  for (const field of [poll, chat, scan]) {
    assert.ok(field.appId && field.seats && field.match && field.dissolvedAt && field.expiresAt)
    assert.ok(field['qrInvite.expiresAt'] && !field.qrInvite && !field['qrInvite.imageUrl'])
  }
  assert.ok(chat.invite && !poll.invite && scan['qrInvite.digest'])
  assert.equal(summary['match.records'], false)
  assert.equal(legacy['match.records'], undefined)
  for (const field of [summary, legacy]) {
    assert.equal(field.qrInvite, false)
    assert.equal(field['seats.avatarUrl'], false)
  }
})

test('微信认证未完成时提示原因，原邀请卡仍可用', async () => {
  const { call, reject, waiting, readRoom } = fixture({
    generateRoomCode: async () => { throw Object.assign(new Error('personal entity not verified'), { errCode: 85412 }) },
  })
  const { room, token } = await waiting()
  const rejected = await reject('host-secret', 'getRoomCode', { roomId: room.roomId, envVersion: 'trial' }, 'CONFIG')
  assert.match(rejected.message, /微信认证/)
  assert.equal((await readRoom(room.roomId)).qrInvite, undefined)
  assert.equal((await call('guest', 'join', { roomId: room.roomId, token, name: '南家' })).roomId, room.roomId)
})

test('房主复用等待中的小程序码，扫码进入同一个房间，聊天邀请仍可使用', async () => {
  const issued = []
  const { call, raw, reject, waiting, readRoom } = fixture({
    generateRoomCode: async (request) => {
      issued.push(request)
      return new Uint8Array(testRoomCode)
    },
  })
  const { room, token } = await waiting()
  const { roomId } = room
  await reject('guest', 'getRoomCode', { roomId, envVersion: 'trial' }, 'FORBIDDEN')
  await reject('host-secret', 'getRoomCode', { roomId, envVersion: 'unknown' }, 'INVALID')
  const code = await call('host-secret', 'getRoomCode', { roomId, envVersion: 'trial' })
  assert.match(code.imageUrl, /^data:image\/png;base64,/)
  assert.deepEqual(await call('host-secret', 'getRoomCode', { roomId, envVersion: 'trial' }), code)
  assert.equal(issued.length, 1)
  assert.equal(issued[0].envVersion, 'trial')
  const { scene } = issued[0]
  assert.match(scene, /^[A-Za-z0-9_-]{32}$/)
  assert.ok(!JSON.stringify(await readRoom(roomId)).includes(scene))
  assert.deepEqual(await call('guest', 'resolveRoomCode', { scene }), { roomId })
  await reject('guest', 'resolveRoomCode', { scene: 'https://example.com/' }, 'INVALID')
  await reject('guest', 'resolveRoomCode', { scene: `${scene}\n` }, 'INVALID')
  assert.equal((await raw('guest', 'resolveRoomCode', { scene }, 'miniprogram-b')).ok, false)
  await reject('guest', 'join', { roomId, token, scene, name: '南家' }, 'INVALID')
  const joined = await call('guest', 'join', { roomId, scene, name: '南家' })
  assert.equal(joined.viewerSeat, 1)
  assert.equal(joined.qrExpiresAt, undefined)
  assert.ok(!JSON.stringify(joined).includes(code.imageUrl))
  assert.equal((await call('host-secret', 'get', { roomId })).snapshot.qrExpiresAt, code.expiresAt)
  assert.equal((await call('host-secret', 'list'))[0].qrExpiresAt, undefined)
  assert.equal((await call('west', 'join', { roomId, token, name: '西家' })).viewerSeat, 2)
})

test('撤销或过期的房间码不能入座，重新生成后可继续扫码', async () => {
  const issued = []
  const { call, reject, waiting, advance } = fixture({
    generateRoomCode: async ({ scene }) => { issued.push(scene); return testRoomCode },
  })
  const { room: { roomId } } = await waiting()
  await call('host-secret', 'getRoomCode', { roomId, envVersion: 'trial' })
  const joined = await call('guest', 'join', { roomId, scene: issued[0], name: '南家' })
  await call('guest', 'leave', { roomId, expectedVersion: joined.version, operationId: 'qr-leave' })
  await reject('guest', 'resolveRoomCode', { scene: issued[0] }, 'INVITE_EXPIRED')
  await reject('guest', 'join', { roomId, scene: issued[0], name: '南家' }, 'INVITE_EXPIRED')
  await call('host-secret', 'getRoomCode', { roomId, envVersion: 'trial' })
  advance(30 * 60 * 1000)
  await reject('guest', 'resolveRoomCode', { scene: issued[1] }, 'INVITE_EXPIRED')
  await call('host-secret', 'getRoomCode', { roomId, envVersion: 'trial' })
  const next = await call('guest', 'join', { roomId, scene: issued[2], name: '南家' })
  assert.equal(next.viewerSeat, 1)
})

test('正在生成的房间码不会恢复已撤销的邀请', async () => {
  let started
  let complete
  const startedGenerating = new Promise((resolve) => { started = resolve })
  const generating = new Promise((resolve) => { complete = resolve })
  const { call, raw, reject, waiting, readRoom } = fixture({
    generateRoomCode: async ({ scene }) => { started(scene); return generating },
  })
  const { room: { roomId }, token } = await waiting()
  const joined = await call('guest', 'join', { roomId, token, name: '南家' })
  const pending = raw('host-secret', 'getRoomCode', { roomId, envVersion: 'trial' })
  const scene = await startedGenerating
  await call('guest', 'leave', { roomId, expectedVersion: joined.version, operationId: 'qr-pending-leave' })
  complete(testRoomCode)
  assert.equal((await pending).code, 'CONFLICT')
  assert.ok(!(await readRoom(roomId)).qrInvite)
  await reject('guest', 'resolveRoomCode', { scene }, 'INVITE_EXPIRED')
})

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

test('云函数拒绝低于已选主体番种的番数，避免客户端校验被绕过', async () => {
  const { reject, playing } = fixture()
  const initial = await playing()
  await reject('host-secret', 'record', {
    roomId: initial.roomId,
    index: 0,
    draft: { ...rules.emptyRound(), fan: 64, winner: 1, discarder: 3, fanIds: [1] },
    expectedVersion: initial.version,
    operationId: 'invalid-fans',
  }, 'INVALID')
})

test('旧客户端收到可直接累加的兼容分数，不能覆盖已含处罚的盘分', async () => {
  const { legacyResult } = await import('../cloudfunctions/mahjongRoom/compat.cjs')
  const {call,reject,playing} = fixture()
  const {roomId,version} = await playing()
  const draft = { ...rules.emptyRound(),winner:1,discarder:0,fan:8,adjustments:[0,2,0,0],
    penalties:[{seat:0,kind:'wrongTile',changes:[-40,0,0,0]}] }
  const saved = await call('host-secret','record',{roomId,expectedVersion:version,index:0,operationId:'current-save',draft})
  const view = await call('south-secret','get',{roomId})
  const legacy = legacyResult({ok:true,data:view}).data.snapshot.match.records[0]
  assert.deepEqual(legacy.adjustments,[-40,2,0,0])
  assert.equal(legacy.penalties,undefined)
  assert.deepEqual(view.snapshot.match.records[0].adjustments,[0,2,0,0])
  // 早期客户端会携带 knownVersion，但只消费 snapshot。
  const oldPoll = await call('south-secret', 'get', { roomId, knownVersion:version, legacyClient:true })
  assert.equal(oldPoll.snapshot?.version, saved.version)
  assert.deepEqual(legacyResult({ ok:true, data:oldPoll }).data.snapshot.match.records[0], legacy)
  assert.deepEqual(await call('south-secret', 'get', {
    roomId, knownVersion:saved.version, legacyClient:true,
  }), { snapshot:null })
  const delta = await call('north-secret','get',{roomId,knownVersion:version})
  assert.deepEqual(legacyResult({ok:true,data:delta}).data.delta.record,legacy)
  assert.deepEqual(legacyResult({ok:true,data:{items:[saved]}}).data.items[0].match.records[0],legacy)
  await reject('host-secret','record',{roomId,expectedVersion:saved.version,index:0,operationId:'old-save',draft:legacy,legacyClient:true},'INVALID')
})

test('四人同步手填处罚，重试不重复扣分，校验越权、停和、改判和荒庄归档', async () => {
  const { call, reject, playing } = fixture()
  const { roomId, version } = await playing()
  const penalty = { seat:0, kind:'underMin', changes:[-30,10,10,10] }
  const draft = { ...rules.emptyRound(), winner:1, discarder:1, fan:8, penalties:[penalty] }
  const request = { roomId,index:0,expectedVersion:version,operationId:'penalty-record-1',draft }
  await reject('south-secret','record',request,'FORBIDDEN')
  for (const penalties of [[{...penalty,seat:1}],[{...penalty,seat:4}],[penalty,penalty],[{...penalty,kind:'other'}],
    [{...penalty,changes:[-30,10,10]}],[{...penalty,changes:[0.5,0,0,0]}],[{...penalty,changes:[0,0,0,1000001]}],
    [{...penalty,changes:['-30',10,10,10]}],null,{}]) {
    await reject('host-secret','record',{...request,draft:{...draft,penalties}},'INVALID')
  }
  const saved = await call('host-secret','record',request)
  assert.equal(saved.version,version+1)
  assert.deepEqual(await call('host-secret','record',request),saved)
  await reject('host-secret','record',{...request,draft:{...draft,penalties:[]}},'INVALID')
  for (const user of ['host-secret','south-secret','west-secret','north-secret']) {
    const {delta} = await call(user,'get',{roomId,knownVersion:version})
    assert.deepEqual(delta.record.penalties,[penalty])
    assert.deepEqual(rules.roundChanges(delta.record),[-46,58,-6,-6])
    assert.deepEqual((await call(user,'get',{roomId})).snapshot.match.records,[delta.record])
  }
  const edited = await call('host-secret','record',{...request,expectedVersion:saved.version,operationId:'penalty-edit',
    draft:{...draft,discarder:0,penalties:[{...penalty,changes:[-40,0,0,0]}]}})
  assert.deepEqual(rules.roundChanges(edited.match.records[0]),[-56,32,-8,-8])
  const drawn = await call('host-secret','record',{...request,expectedVersion:edited.version,index:1,operationId:'penalty-draw',
    draft:{...rules.emptyRound(), draw:true,adjustments:[3,0,0,0],penalties:[penalty,{seat:2,kind:'notReady',changes:[0,0,-80,0]}]}})
  await call('host-secret','finish',{roomId,expectedVersion:drawn.version,operationId:'penalty-end'})
  const [archive] = await call('north-secret','archiveList',{})
  assert.equal(archive.match.records.length,2)
  assert.deepEqual(rules.scoreSummary(archive.match.records).totals,[-83,42,-78,2])
})

test('核对表 73 项以两种顺序按基准番数录分，房间服务不拒绝，四人回读一致', async () => {
  const { prepareRoomRound } = await vite.ssrLoadModule('/src/room/scoring.ts')
  let submissions = 0
  for (const { parent, child, total } of referencePairs) {
    const { call, playing } = fixture()
    let state = await playing()
    for (const ids of [[parent, child], [child, parent]]) {
      const fan = Math.max(8, total)
      const draft = prepareRoomRound('discard', {
        winner: 0, discarder: 1, fanIds: ids, fan, adjustments: [0, 0, 0, 0],
      })
      const { roomId, version } = state
      state = await call('host-secret', 'record', {
        roomId, index: 0, draft, expectedVersion: version, operationId: 'ref-' + (++submissions),
      })
      assert.deepEqual(state.match.records, [draft])
      for (const account of ['host-secret', 'south-secret', 'west-secret', 'north-secret']) {
        const { snapshot } = await call(account, 'get', { roomId })
        assert.equal(snapshot.version, state.version)
        assert.deepEqual(rules.scoreSummary(snapshot.match.records).totals, [24 + fan, -8 - fan, -8, -8])
      }
    }
  }
  assert.equal(submissions, 146)
})

test('房主录分后四个成员同步看到同一不计番合计和版本', async () => {
  const { call, playing } = fixture()
  const initial = await playing()
  const draft = [1, 38, 48].reduce(rules.toggleRoundFan, { ...rules.emptyRound(), winner: 1, discarder: 3 })
  assert.equal(draft.fan, 88)
  const recorded = await call('host-secret', 'record', {
    roomId: initial.roomId,
    index: 0,
    draft,
    expectedVersion: initial.version,
    operationId: 'official-not-counted-sync',
  })
  assert.deepEqual(recorded.match.records[0].fanIds, [1, 38, 48])
  assert.deepEqual(rules.scoreSummary(recorded.match.records).totals, [-8, 112, -8, -96])
  const delta = await call('south-secret', 'get', { roomId: initial.roomId, knownVersion: initial.version })
  assert.equal(delta.snapshot, null)
  assert.deepEqual(delta.delta.record, recorded.match.records[0])
  assert.equal(delta.delta.version, recorded.version)

  const views = await Promise.all(['host-secret', 'south-secret', 'west-secret', 'north-secret']
    .map((openId) => call(openId, 'get', { roomId: initial.roomId })))
  for (const { snapshot } of views) {
    assert.equal(snapshot.version, recorded.version)
    assert.deepEqual(snapshot.match, recorded.match)
    assert.deepEqual(rules.scoreSummary(snapshot.match.records).totals, [-8, 112, -8, -96])
  }
  for (const openId of ['host-secret', 'south-secret', 'west-secret', 'north-secret']) {
    assert.deepEqual(await call(openId, 'get', { roomId: initial.roomId, knownVersion: recorded.version }), { snapshot: null })
  }
  const manual = await call('host-secret', 'record', {
    roomId: initial.roomId, index: 0, draft: { ...draft, fan: 90 },
    expectedVersion: recorded.version, operationId: 'manual-override',
  })
  for (const openId of ['host-secret', 'south-secret', 'west-secret', 'north-secret']) {
    const { snapshot } = await call(openId, 'get', { roomId: initial.roomId })
    assert.equal(snapshot.version, manual.version)
    assert.deepEqual(snapshot.match.records, [{ ...draft, fan: 90 }])
    assert.deepEqual(rules.scoreSummary(snapshot.match.records).totals, [-8, 114, -8, -98])
  }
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
  const { call, reject, playing, advance, purgeRooms } = fixture()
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
  const [archive] = await call('west-secret', 'archiveList')
  assert.equal(archive.archived, true)
  assert.deepEqual(archive.match, finished.match)
  await reject('host-secret', 'record', { ...last, draft: { ...draft, adjustments: [1, 0, 0, 0] } }, 'INVALID')
  await reject('host-secret', 'record', { ...last, expectedVersion: finished.version, operationId: 'other' }, 'INVALID')
  advance(7 * day + 1)
  purgeRooms()
  assert.deepEqual((await call('west-secret', 'get', { roomId: room.roomId })).snapshot.match, finished.match)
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

test('未开局成员退出只释放自己的席位，并让原邀请失效', async () => {
  const { call, reject, waiting } = fixture()
  const { room, token } = await waiting()
  const { roomId } = room
  const joined = await call('south-secret', 'join', { roomId, token, name: '南家' })
  const leave = { roomId, expectedVersion: joined.version, operationId: 'leave-1' }
  await reject('outsider', 'leave', leave, 'FORBIDDEN')
  await reject('host-secret', 'leave', leave, 'FORBIDDEN')
  await reject('south-secret', 'dissolve', leave, 'FORBIDDEN')
  await reject('south-secret', 'leave', { ...leave, expectedVersion: room.version }, 'CONFLICT')
  assert.deepEqual(await call('south-secret', 'leave', leave), { roomId })
  assert.deepEqual(await call('south-secret', 'list'), [])
  await reject('south-secret', 'get', { roomId, knownVersion: leave.expectedVersion + 1 }, 'FORBIDDEN')
  await reject('south-secret', 'get', { roomId, inviteToken: token }, 'INVITE_EXPIRED')
  await reject('south-secret', 'join', { roomId, token, name: '南家' }, 'INVITE_EXPIRED')
  const again = await call('host-secret', 'invite', { roomId })
  const rejoined = await call('south-secret', 'join', { roomId, token: again.token, name: '南家' })
  assert.deepEqual(await call('south-secret', 'leave', leave), { roomId })
  assert.equal((await call('south-secret', 'get', { roomId })).snapshot.viewerSeat, rejoined.viewerSeat)
})

test('房主解散未开局房间立即生效，重复请求不会恢复或重复处理', async () => {
  const { call, reject, waiting, purgeRooms } = fixture()
  const { room, token } = await waiting()
  const { roomId } = room
  const joined = await call('south-secret', 'join', { roomId, token, name: '南家' })
  const dissolve = { roomId, expectedVersion: joined.version, operationId: 'dissolve-1' }
  assert.deepEqual(await call('host-secret', 'dissolve', dissolve), { roomId })
  assert.deepEqual(await call('host-secret', 'list'), [])
  assert.deepEqual(await call('south-secret', 'list'), [])
  await reject('south-secret', 'get', { roomId }, 'NOT_FOUND')
  await reject('south-secret', 'join', { roomId, token, name: '南家' }, 'NOT_FOUND')
  purgeRooms()
  assert.deepEqual(await call('host-secret', 'dissolve', dissolve), { roomId })
  assert.deepEqual(await call('host-secret', 'archiveList'), [])
})

test('提前结束时原子归档已确认比分，过期后只有原成员可以回看', async () => {
  const { call, raw, reject, playing, advance, purgeRooms } = fixture()
  const room = await playing()
  const { roomId } = room
  const initialFinish = { roomId, expectedVersion: room.version, operationId: 'finish-1' }
  await reject('south-secret', 'finish', initialFinish, 'FORBIDDEN')
  await reject('south-secret', 'leave', initialFinish, 'INVALID')
  await reject('host-secret', 'dissolve', initialFinish, 'INVALID')
  const draft = { ...rules.emptyRound(), draw: true, adjustments: [1, 2, 3, 4] }
  const first = await call('host-secret', 'record', {
    roomId, index: 0, draft, expectedVersion: room.version, operationId: 'record-1',
  })
  await reject('host-secret', 'finish', initialFinish, 'CONFLICT')
  advance(10)
  const finish = { ...initialFinish, expectedVersion: first.version }
  const finished = await call('host-secret', 'finish', finish)
  assert.equal(finished.status, 'finished')
  assert.equal(finished.match.endTime, first.updatedAt + 10)
  assert.deepEqual(finished.match.records, [draft])
  assert.deepEqual(await call('host-secret', 'finish', finish), finished)
  await reject('host-secret', 'record', {
    roomId, index: 1, draft, expectedVersion: finished.version, operationId: 'record-2',
  }, 'INVALID')
  assert.deepEqual(await call('outsider', 'archiveList'), [])
  assert.deepEqual(await call('south-secret', 'archiveList', { offset: 1 }), [])
  await reject('south-secret', 'archiveList', { offset: -1 }, 'INVALID')
  advance(7 * day + 1)
  const oldCard = { roomId, inviteToken: '0'.repeat(48) }
  const archivedView = await call('south-secret', 'get', oldCard)
  await reject('outsider', 'get', oldCard, 'FORBIDDEN')
  purgeRooms()
  const [archive] = await call('south-secret', 'archiveList')
  assert.equal(archive.archived, true)
  assert.equal(archive.owner, false)
  assert.equal(archive.viewerSeat, 1)
  assert.equal(archive.expiresAt, 0)
  assert.deepEqual(archive.match, finished.match)
  assert.deepEqual(archivedView, { snapshot: archive })
  assert.deepEqual(await call('south-secret', 'get', { roomId }), { snapshot: archive })
  assert.deepEqual(await call('south-secret', 'get', { roomId, knownVersion: archive.version }), { snapshot: null })
  await reject('outsider', 'get', { roomId }, 'FORBIDDEN')
  assert.equal((await raw('south-secret', 'get', { roomId }, 'other-app')).ok, false)
})

test('归档仅从操作者的列表移除，参赛成员、比分及原链接保留', async () => {
  const { call, raw, reject, playing, readRoom, readArchive, advance, purgeRooms } = fixture()
  const { roomId, version } = await playing()
  await reject('host-secret', 'hideArchive', { roomId: 'bad-id' }, 'INVALID')
  await reject('host-secret', 'hideArchive', { roomId }, 'NOT_FOUND')
  const finished = await call('host-secret', 'finish', { roomId, expectedVersion: version, operationId: 'finish-hidden' })
  const originalRoom = await readRoom(roomId)
  const originalArchive = await readArchive(roomId)
  const originalSouthList = await call('south-secret', 'list')

  await reject('outsider', 'hideArchive', { roomId, openId: 'south-secret' }, 'FORBIDDEN')
  assert.equal((await raw('south-secret', 'hideArchive', { roomId }, 'other-app')).code, 'NOT_FOUND')
  assert.deepEqual(await readArchive(roomId), originalArchive)

  assert.deepEqual(await call('south-secret', 'hideArchive', { roomId, openId: 'host-secret' }), { hidden: true })
  assert.deepEqual(await call('south-secret', 'hideArchive', { roomId }), { hidden: true })
  assert.deepEqual(await call('south-secret', 'archiveList'), [])
  assert.deepEqual(await call('south-secret', 'list'), originalSouthList)
  for (const other of ['host-secret', 'west-secret', 'north-secret']) {
    const [archive] = await call(other, 'archiveList')
    assert.equal(archive.roomId, roomId)
    assert.deepEqual(archive.match, finished.match)
    assert.equal(archive.hiddenFor, undefined)
  }
  assert.deepEqual(await readRoom(roomId), originalRoom)
  assert.deepEqual(await readArchive(roomId), { ...originalArchive, hiddenFor: ['south-secret'] })

  await Promise.all([
    call('host-secret', 'hideArchive', { roomId }),
    call('west-secret', 'hideArchive', { roomId }),
  ])
  for (const openId of ['south-secret', 'host-secret', 'west-secret']) {
    assert.deepEqual(await call(openId, 'archiveList'), [])
  }
  assert.equal((await call('north-secret', 'archiveList')).length, 1)
  advance(7 * day + 1)
  purgeRooms()
  const { snapshot } = await call('south-secret', 'get', { roomId })
  assert.equal(snapshot.archived, true)
  assert.equal(snapshot.viewerSeat, 1)
  assert.deepEqual(snapshot.match, finished.match)
})

test('归档写入失败时比分和结束状态一起回滚，原请求可以重试', async () => {
  const { call, raw, playing, setArchiveFailure } = fixture()
  const room = await playing()
  const input = { roomId: room.roomId, expectedVersion: room.version, operationId: 'finish-retry' }
  setArchiveFailure(true)
  await assert.rejects(raw('host-secret', 'finish', input), /测试归档写入失败/)
  const { snapshot: stillPlaying } = await call('host-secret', 'get', { roomId: room.roomId })
  assert.deepEqual(stillPlaying, room)
  assert.deepEqual(await call('host-secret', 'archiveList'), [])

  setArchiveFailure(false)
  const finished = await call('host-secret', 'finish', input)
  assert.equal(finished.status, 'finished')
  assert.equal((await call('host-secret', 'archiveList')).length, 1)
})

const pngAvatar = {
  mime: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8ioAAAAASUVORK5CYII=',
}

const jpegAvatar = {
  mime: 'image/jpeg',
  data: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAACAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8APf/Z',
}

test('房间成员只能设置自己的头像，其他成员可见，头像随成员换座', async () => {
  const { call, raw, reject, waiting } = fixture()
  const { room, token } = await waiting()
  const { roomId } = room
  const south = await call('south-secret', 'join', { roomId, token, name: '南家' })
  await reject('outsider', 'setAvatar', { roomId, avatar: pngAvatar }, 'FORBIDDEN')
  assert.equal((await raw('south-secret', 'setAvatar', { roomId, avatar: pngAvatar }, 'other-app')).ok, false)
  const changed = await call('south-secret', 'setAvatar', { roomId, seat: 0, avatar: pngAvatar })
  const avatarUrl = `data:${pngAvatar.mime};base64,${pngAvatar.data}`
  assert.equal(changed.version, south.version + 1)
  assert.equal(changed.members[0].avatarUrl, undefined)
  assert.equal(changed.members[1].avatarUrl, avatarUrl)
  assert.deepEqual(await call('south-secret', 'setAvatar', { roomId, avatar: pngAvatar }), changed)
  const poll = await call('host-secret', 'get', { roomId, knownVersion: south.version })
  assert.equal(poll.snapshot.members[1].avatarUrl, avatarUrl)
  assert.ok(!JSON.stringify(poll).includes('south-secret'))
  const rooms = await call('host-secret', 'list')
  assert.equal(rooms[0].members[1].avatarUrl, undefined)
  await reject('outsider', 'get', { roomId }, 'FORBIDDEN')

  const moved = await call('host-secret', 'seat', { roomId, from: 1, to: 2, expectedVersion: changed.version })
  assert.equal(moved.members[1].seat, 2)
  assert.equal(moved.members[1].avatarUrl, avatarUrl)
})

test('头像拒绝伪造 MIME、非规范编码、越界尺寸和损坏的图片结构', async () => {
  const { call, reject, waiting } = fixture()
  const { room: { roomId } } = await waiting()
  const oversizedPng = Buffer.from(pngAvatar.data, 'base64')
  oversizedPng.writeUInt32BE(129, 16)
  const oversizedJpeg = Buffer.from(jpegAvatar.data, 'base64')
  const boundsMarker = oversizedJpeg.indexOf(Buffer.from([0xff, 0xc0]))
  oversizedJpeg.writeUInt16BE(129, boundsMarker + 5)
  const invalid = [
    { ...pngAvatar, mime: 'image/svg+xml' },
    { ...pngAvatar, mime: 'image/jpeg' },
    { ...pngAvatar, data: pngAvatar.data.slice(0, -1) },
    { ...pngAvatar, data: Buffer.alloc(40 * 1024 + 1).toString('base64') },
    { ...pngAvatar, data: oversizedPng.toString('base64') },
    { ...pngAvatar, data: Buffer.from(pngAvatar.data, 'base64').subarray(0, -12).toString('base64') },
    { ...jpegAvatar, data: oversizedJpeg.toString('base64') },
  ]
  for (const avatar of invalid) await reject('host-secret', 'setAvatar', { roomId, avatar }, 'INVALID')
  const changed = await call('host-secret', 'setAvatar', { roomId, avatar: jpegAvatar })
  assert.equal(changed.members[0].avatarUrl, `data:${jpegAvatar.mime};base64,${jpegAvatar.data}`)
  const jpeg = Buffer.from(jpegAvatar.data, 'base64')
  const exif = Buffer.from([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00])
  const withExif = Buffer.concat([jpeg.subarray(0, 20), exif, jpeg.subarray(20)]).toString('base64')
  assert.deepEqual(await call('host-secret', 'setAvatar', { roomId, avatar: { ...jpegAvatar, data: withExif } }), changed)
})

test('开局后清除等候头像，不再接受修改，也不写入归档', async () => {
  const { call, reject, waiting, readRoom, readArchive } = fixture()
  const { room: { roomId }, token } = await waiting()
  await call('host-secret', 'setAvatar', { roomId, avatar: jpegAvatar })
  await call('south-secret', 'join', { roomId, token, name: '南家' })
  await call('west-secret', 'join', { roomId, token, name: '西家' })
  const ready = await call('north-secret', 'join', { roomId, token, name: '北家' })
  assert.match(ready.members[0].avatarUrl, /^data:image\/jpeg;base64,/)
  const playing = await call('host-secret', 'start', { roomId, expectedVersion: ready.version, operationId: 'avatar-start' })
  assert.equal(playing.members[0].avatarUrl, undefined)
  assert.ok(!JSON.stringify(await readRoom(roomId)).includes(jpegAvatar.data))
  await reject('host-secret', 'setAvatar', { roomId, avatar: jpegAvatar }, 'INVALID')
  await call('host-secret', 'finish', { roomId, expectedVersion: playing.version, operationId: 'avatar-finish' })
  assert.ok(!JSON.stringify(await readArchive(roomId)).includes(jpegAvatar.data))
  assert.equal((await call('south-secret', 'archiveList'))[0].members[0].avatarUrl, undefined)
})

test('账号资料限本人和当前小程序，读取空资料不会创建记录', async () => {
  const { call, raw, reject } = fixture()
  assert.equal(await call('host-secret', 'getProfile'), null)
  assert.equal((await raw('', 'getProfile')).code, 'FORBIDDEN')
  const profile = await call('host-secret', 'saveProfile', {
    nickname: ' 小东 ', avatar: pngAvatar, openId: 'south-secret',
  })
  const avatarUrl = `data:${pngAvatar.mime};base64,${pngAvatar.data}`
  assert.deepEqual(profile, { nickname: '小东', avatarUrl })
  assert.deepEqual(await call('host-secret', 'getProfile'), profile)
  assert.equal(await call('south-secret', 'getProfile', { openId: 'host-secret' }), null)
  assert.equal((await raw('host-secret', 'getProfile', {}, 'other-app')).data, null)
  await reject('host-secret', 'saveProfile', { nickname: '新的昵称', avatar: { mime: 'image/png', data: '无效' } }, 'INVALID')
  assert.deepEqual(await call('host-secret', 'getProfile'), profile)
  assert.deepEqual(await call('host-secret', 'saveProfile', { nickname: '东家' }), { nickname: '东家', avatarUrl })
})

test('资料随成功入座保存，旧邀请和重复入座不会覆盖资料', async () => {
  const { call, reject, waiting } = fixture()
  const { room, token } = await waiting()
  const { roomId } = room
  const selection = { roomId, token, name: '小南', avatar: jpegAvatar, saveProfile: true }
  await reject('south-secret', 'join', { ...selection, token: ''.padStart(48, '0') }, 'INVITE_EXPIRED')
  assert.equal(await call('south-secret', 'getProfile'), null)
  const joined = await call('south-secret', 'join', selection)
  const avatarUrl = `data:${jpegAvatar.mime};base64,${jpegAvatar.data}`
  assert.deepEqual(joined.members[1], { seat: 1, name: '小南', avatarUrl })
  assert.deepEqual(await call('south-secret', 'getProfile'), { nickname: '小南', avatarUrl })
  assert.equal((await call('host-secret', 'list'))[0].roomId, (await call('south-secret', 'list'))[0].roomId)
  assert.deepEqual((await call('host-secret', 'get', { roomId })).snapshot.members, joined.members)

  await call('south-secret', 'saveProfile', { nickname: '南家新称呼' })
  assert.deepEqual(await call('south-secret', 'join', { ...selection, name: '旧请求', avatar: pngAvatar }), joined)
  assert.deepEqual(await call('south-secret', 'getProfile'), { nickname: '南家新称呼', avatarUrl })
  const nextRoom = await call('west-secret', 'create', { name: '小西', operationId: 'another-room' })
  const nextInvite = await call('west-secret', 'invite', { roomId: nextRoom.roomId })
  const next = await call('south-secret', 'join', { roomId: nextRoom.roomId, token: nextInvite.token, name: '南家新称呼' })
  assert.deepEqual(next.members[1], { seat: 1, name: '南家新称呼', avatarUrl })
  assert.equal((await call('host-secret', 'get', { roomId })).snapshot.members[1].name, '小南')
})

test('建房只保存主动确认的资料，重试建房和改昵称不会更改原局及归档', async () => {
  const { call } = fixture()
  const room = await call('host-secret', 'create', {
    name: '东家', operationId: 'profile-room', avatar: pngAvatar, saveProfile: true,
  })
  const avatarUrl = `data:${pngAvatar.mime};base64,${pngAvatar.data}`
  assert.deepEqual(room.members[0], { seat: 0, name: '东家', avatarUrl })
  await call('host-secret', 'saveProfile', { nickname: '东家新称呼' })
  assert.deepEqual(await call('host-secret', 'create', { name: '东家', operationId: 'profile-room', avatar: jpegAvatar, saveProfile: true }), room)
  assert.deepEqual(await call('host-secret', 'getProfile'), { nickname: '东家新称呼', avatarUrl })

  const invite = await call('host-secret', 'invite', { roomId: room.roomId })
  let ready
  for (const [openId, name] of [['south-secret', '南家'], ['west-secret', '西家'], ['north-secret', '北家']]) {
    ready = await call(openId, 'join', { roomId: room.roomId, token: invite.token, name })
  }
  assert.equal(await call('south-secret', 'getProfile'), null)
  const playing = await call('host-secret', 'start', { roomId: room.roomId, expectedVersion: ready.version, operationId: 'profile-start' })
  await call('host-secret', 'finish', { roomId: room.roomId, expectedVersion: playing.version, operationId: 'profile-finish' })
  const [archive] = await call('south-secret', 'archiveList')
  assert.equal(archive.match.names[0], '东家')
  assert.equal(archive.members[0].avatarUrl, undefined)
  assert.deepEqual(await call('host-secret', 'getProfile'), { nickname: '东家新称呼', avatarUrl })
})
