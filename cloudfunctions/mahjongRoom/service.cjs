const { createHash, randomBytes } = require('node:crypto')

const ROOM_LIFETIME = 7 * 24 * 60 * 60 * 1000
const INVITE_LIFETIME = 30 * 60 * 1000
const SCORE_LIMIT = 1_000_000
const seatCount = 4

class RoomError extends Error {
  constructor(code, message, snapshot) {
    super(message)
    this.code = code
    this.snapshot = snapshot
  }
}

function requireRoomCondition(condition, code, message, snapshot) {
  if (!condition) throw new RoomError(code, message, snapshot)
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function inputName(value) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : ''
  requireRoomCondition(
    name.length > 0 && name.length <= 12 && !/[\p{Cc}\p{Cf}]/u.test(name),
    'INVALID',
    '请输入 1 到 12 个字符的称呼',
  )
  return name
}

function inputOperationId(value) {
  requireRoomCondition(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value), 'INVALID', '操作标识无效')
  return value
}

function validSeat(seat) {
  return Number.isInteger(seat) && seat >= 0 && seat < seatCount
}

function validScore(score) {
  return Number.isSafeInteger(score) && Math.abs(score) <= SCORE_LIMIT
}

function checkedDraft(value, rules, validFanIds) {
  requireRoomCondition(value && typeof value === 'object' && typeof value.draw === 'boolean', 'INVALID', '盘分格式无效')
  const { fan, winner, discarder, draw, fanIds, adjustments } = value
  requireRoomCondition(
    Array.isArray(adjustments) && adjustments.length === seatCount && adjustments.every(validScore),
    'INVALID', '请填写四家的整数调整分',
  )
  requireRoomCondition(
    Array.isArray(fanIds) && fanIds.length <= validFanIds.size &&
      fanIds.every((id) => validFanIds.has(id)) && new Set(fanIds).size === fanIds.length,
    'INVALID', '番种无法识别或重复',
  )
  if (draw) {
    requireRoomCondition(fan === 0 && winner === -1 && discarder === -1 && fanIds.length === 0,
      'INVALID', '荒庄仅记录调整分')
  } else {
    requireRoomCondition(validSeat(winner) && validSeat(discarder), 'INVALID', '请选择和牌者和点炮者')
    requireRoomCondition(validScore(fan) && fan >= rules.MIN_FAN, 'INVALID', '请输入有效番数')
  }
  return { adjustments: [...adjustments], fan, winner, discarder, draw, fanIds: [...fanIds] }
}

function getMemberSeat(room, openId) {
  return room.seats.findIndex((member) => member?.openId === openId)
}

function snapshot(room, actor) {
  return {
    roomId: room.roomId,
    owner: room.ownerOpenId === actor.openId,
    viewerSeat: getMemberSeat(room, actor.openId),
    viewerKey: digest([actor.appId, actor.openId]).slice(0, 32),
    members: room.seats.flatMap((member, seat) => member ? [{ seat, name: member.name }] : []),
    status: room.match?.endTime ? 'finished' : room.match ? 'playing' : 'waiting',
    version: room.version,
    match: room.match,
    expiresAt: room.expiresAt,
    updatedAt: room.updatedAt,
  }
}

function validateRoom(room, actor, time) {
  requireRoomCondition(room && room.appId === actor.appId, 'NOT_FOUND', '找不到房间')
  requireRoomCondition(room.expiresAt > time, 'EXPIRED', '房间已到期')
  return room
}

function checkVersion(room, actor, expectedVersion) {
  requireRoomCondition(Number.isSafeInteger(expectedVersion), 'INVALID', '比分版本无效')
  requireRoomCondition(room.version === expectedVersion, 'CONFLICT', '房间信息已更新，请核对后重试', snapshot(room, actor))
}

async function saveRoom(tx, room, time) {
  room.version += 1
  room.updatedAt = time
  room.expiresAt = time + ROOM_LIFETIME
  room.memberIds = room.seats.flatMap((member) => member ? [member.openId] : [])
  await tx.setRoom(room.roomId, room)
}

function createRoomService(repository, rules, { now = Date.now, makeToken = () => randomBytes(24).toString('hex') } = {}) {
  const validFanIds = new Set(rules.FAN_OPTIONS.map(({ id }) => id))

  async function create(event, actor, time) {
    const name = inputName(event.name)
    const id = digest([actor.appId, actor.openId, inputOperationId(event.operationId)]).slice(0, 32)
    return repository.transaction(async (tx) => {
      const prior = await tx.getRoom(id)
      if (prior) {
        validateRoom(prior, actor, time)
        requireRoomCondition(prior.creatorName === name, 'INVALID', '同一操作标识不能创建不同房间')
        return snapshot(prior, actor)
      }
      const next = {
        roomId: id, appId: actor.appId, ownerOpenId: actor.openId, creatorName: name,
        seats: [{ openId: actor.openId, name }, null, null, null], invite: null, match: null,
        version: 0, createdAt: time,
      }
      await saveRoom(tx, next, time)
      return snapshot(next, actor)
    })
  }

  async function writeScore(tx, room, actor, event, time) {
    const { action, expectedVersion, index } = event
    const operationId = inputOperationId(event.operationId)
    const draft = action === 'record' ? checkedDraft(event.draft, rules, validFanIds) : null
    if (action === 'record') {
      requireRoomCondition(Number.isInteger(index) && index >= 0 && index < rules.ROUND_COUNT, 'INVALID', '盘序无效')
    }
    const operationKey = digest([room.roomId, operationId]).slice(0, 32)
    const signature = digest([action, expectedVersion, action === 'record' ? index : null, draft])
    const previous = await tx.getOperation(operationKey)
    if (previous) {
      requireRoomCondition(previous.signature === signature, 'INVALID', '同一操作标识不能提交不同内容')
      return previous.snapshot
    }
    if (action === 'start' && room.match) return snapshot(room, actor)

    checkVersion(room, actor, expectedVersion)
    if (action === 'start') {
      requireRoomCondition(room.seats.every(Boolean), 'INVALID', '四位选手入座后才可开局')
      const names = room.seats.map(({ name }) => name)
      const invalidNames = rules.validateNames(names)
      requireRoomCondition(!invalidNames, 'INVALID', invalidNames)
      room.match = rules.startMatchRecord({ ...rules.newMatchRecord(room.roomId, room.createdAt), names }, time)
      room.invite = null
    } else {
      requireRoomCondition(room.match && !room.match.endTime, 'INVALID', '当前对局不能提交盘分')
      requireRoomCondition(index <= room.match.records.length, 'INVALID', '请按盘序计分')
      room.match = rules.recordRound(room.match, index, draft, time)
    }
    await saveRoom(tx, room, time)
    const result = snapshot(room, actor)
    await tx.setOperation(operationKey, { roomId: room.roomId, signature, snapshot: result, expiresAt: room.expiresAt })
    return result
  }

  async function change(event, actor, time) {
    return repository.transaction(async (tx) => {
      const room = validateRoom(await tx.getRoom(event.roomId), actor, time)
      const seat = getMemberSeat(room, actor.openId)
      if (event.action === 'join') {
        if (seat >= 0) return snapshot(room, actor)
        requireRoomCondition(!room.match, 'FORBIDDEN', '房间已开局，请联系房主')
        const token = event.token
        requireRoomCondition(
          typeof token === 'string' && /^[a-f0-9]{48}$/.test(token) &&
            room.invite?.expiresAt > time && room.invite.digest === digest(token),
          'INVITE_EXPIRED', '邀请已失效，请联系房主重新邀请',
        )
        const free = room.seats.indexOf(null)
        requireRoomCondition(free >= 0, 'ROOM_FULL', '房间已经满员')
        const name = inputName(event.name)
        requireRoomCondition(!room.seats.some((member) => member?.name === name), 'INVALID', '请使用不同的称呼')
        room.seats[free] = { openId: actor.openId, name }
        await saveRoom(tx, room, time)
        return snapshot(room, actor)
      }

      requireRoomCondition(room.ownerOpenId === actor.openId, 'FORBIDDEN', '这个操作仅房主可用')
      if (event.action === 'start' || event.action === 'record') return writeScore(tx, room, actor, event, time)
      requireRoomCondition(!room.match, 'INVALID', '开局后座位已锁定')
      if (event.action === 'invite') {
        const token = makeToken()
        const expiresAt = time + INVITE_LIFETIME
        room.invite = { digest: digest(token), expiresAt }
        await saveRoom(tx, room, time)
        return { token, expiresAt, snapshot: snapshot(room, actor) }
      }

      checkVersion(room, actor, event.expectedVersion)
      if (event.action === 'seat') {
        const { from, to } = event
        requireRoomCondition(validSeat(from) && validSeat(to) && room.seats[from], 'INVALID', '座位无效')
        if (from === to) return snapshot(room, actor)
        const member = room.seats[from]
        room.seats[from] = room.seats[to]
        room.seats[to] = member
      } else {
        const member = validSeat(event.seat) ? room.seats[event.seat] : null
        requireRoomCondition(member && member.openId !== room.ownerOpenId, 'INVALID', '请选择可移出的选手')
        room.seats[event.seat] = null
        room.invite = null
      }
      await saveRoom(tx, room, time)
      return snapshot(room, actor)
    })
  }

  return async (event, actor) => {
    try {
      requireRoomCondition(actor?.appId && actor?.openId, 'FORBIDDEN', '请用微信进入房间')
      const time = now()
      let data
      switch (event?.action) {
        case 'create':
          data = await create(event, actor, time)
          break
        case 'list':
          data = (await repository.list(actor.appId, actor.openId, time)).map((room) => snapshot(room, actor))
          break
        case 'get': {
          requireRoomCondition(typeof event.roomId === 'string' && /^[a-f0-9]{32}$/.test(event.roomId), 'INVALID', '房间编号无效')
          const room = validateRoom(await repository.read(event.roomId), actor, time)
          requireRoomCondition(getMemberSeat(room, actor.openId) >= 0, 'FORBIDDEN', '你还没有加入这个房间')
          data = { snapshot: event.knownVersion === room.version ? null : snapshot(room, actor) }
          break
        }
        case 'join':
        case 'invite':
        case 'seat':
        case 'remove':
        case 'start':
        case 'record':
          requireRoomCondition(typeof event.roomId === 'string' && /^[a-f0-9]{32}$/.test(event.roomId), 'INVALID', '房间编号无效')
          data = await change(event, actor, time)
          break
        default:
          throw new RoomError('INVALID', '房间操作无效')
      }
      return { ok: true, data }
    } catch (error) {
      if (!(error instanceof RoomError)) throw error
      const result = { ok: false, code: error.code, message: error.message }
      if (error.snapshot) result.snapshot = error.snapshot
      return result
    }
  }
}

module.exports = { createRoomService }
