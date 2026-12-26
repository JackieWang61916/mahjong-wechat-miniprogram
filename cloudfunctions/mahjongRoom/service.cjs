const { createHash, randomBytes } = require('node:crypto')
const { avatarDataUrl } = require('./room-avatar.cjs')
const { isRoomCodeVersion, isScene, makeScene, roomCodeDataUrl } = require('./room-code.cjs')
const { validateFanSelection } = require('./scoring/fan-validation.js')

const ROOM_LIFETIME = 7 * 24 * 60 * 60 * 1000
const INVITE_LIFETIME = 30 * 60 * 1000
const SCORE_LIMIT = 1_000_000
const seatCount = 4
const WECHAT_PERSONAL_ENTITY_NOT_VERIFIED = 85412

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

function inputAvatar(value) {
  const url = avatarDataUrl(value)
  requireRoomCondition(url, 'INVALID', '头像须为不超过 128 像素和 40 KB 的 JPEG 或 PNG')
  return url
}

function profileId(actor) {
  return digest([actor.appId, actor.openId]).slice(0, 32)
}

function publicProfile(profile) {
  if (!profile) return null
  const result = { nickname: profile.nickname }
  if (profile.avatarUrl) result.avatarUrl = profile.avatarUrl
  return result
}

async function saveProfile(tx, actor, id, nickname, avatarUrl, time) {
  const profile = { appId: actor.appId, openId: actor.openId, nickname, updatedAt: time }
  if (avatarUrl) profile.avatarUrl = avatarUrl
  await tx.setProfile(id, profile)
  return publicProfile(profile)
}

async function newMember(tx, actor, name, event, time) {
  const id = profileId(actor)
  const previous = await tx.getProfile(id)
  const avatarUrl = event.saveProfile === true && event.avatar !== undefined
    ? inputAvatar(event.avatar)
    : previous?.avatarUrl
  if (event.saveProfile === true) await saveProfile(tx, actor, id, name, avatarUrl, time)
  const member = { openId: actor.openId, name }
  if (avatarUrl) member.avatarUrl = avatarUrl
  return member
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
      'INVALID', '荒庄仅记录调整分和处罚')
  } else {
    requireRoomCondition(validSeat(winner) && validSeat(discarder), 'INVALID', '请选择和牌者和点炮者')
    requireRoomCondition(validScore(fan) && fan >= rules.MIN_FAN, 'INVALID', '请输入有效番数')
    const validation = validateFanSelection(fanIds, fan)
    requireRoomCondition(validation.errors.length === 0, 'INVALID', validation.errors[0]?.message ?? '番种组合无效')
  }
  try {
    return { adjustments: [...adjustments], fan, winner, discarder, draw, fanIds: [...fanIds],
      ...rules.penaltyFields(value.penalties, winner) }
  } catch (error) {
    throw new RoomError('INVALID', error.message)
  }
}

function getMemberSeat(room, openId) {
  return room.seats.findIndex((member) => member?.openId === openId)
}

function snapshot(room, actor, includeAvatars = true) {
  const showAvatars = includeAvatars && !room.match
  const owner = room.ownerOpenId === actor.openId
  return {
    roomId: room.roomId,
    owner,
    viewerSeat: getMemberSeat(room, actor.openId),
    viewerKey: digest([actor.appId, actor.openId]).slice(0, 32),
    members: room.seats.flatMap((member, seat) => {
      if (!member) return []
      const player = { seat, name: member.name }
      if (showAvatars && member.avatarUrl) player.avatarUrl = member.avatarUrl
      return [player]
    }),
    status: room.match?.endTime ? 'finished' : room.match ? 'playing' : 'waiting',
    version: room.version,
    match: room.match,
    expiresAt: room.expiresAt,
    updatedAt: room.updatedAt,
    ...(showAvatars && owner && room.qrInvite ? { qrExpiresAt: room.qrInvite.expiresAt } : {}),
  }
}

function validateRoom(room, actor, time) {
  requireRoomCondition(room && room.appId === actor.appId && !room.dissolvedAt, 'NOT_FOUND', '找不到房间')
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

function archiveSnapshot(archive, actor) {
  return { ...snapshot(archive, actor, false), expiresAt: 0, archived: true }
}

function seatsWithoutAvatars(seats) {
  return seats.map((member) => member ? { openId: member.openId, name: member.name } : null)
}

function revokeRoomCode(room) {
  room.qrInvite = null
  room.qrRevocation = (room.qrRevocation ?? 0) + 1
}

function unexpiredInvitation(invitation, credential, time) {
  return invitation?.expiresAt > time && invitation.digest === digest(credential)
}

function checkChatInvite(room, token, time) {
  requireRoomCondition(!room.match && typeof token === 'string' && /^[a-f0-9]{48}$/.test(token) &&
    unexpiredInvitation(room.invite, token, time),
    'INVITE_EXPIRED', '邀请已失效，请联系房主重新邀请')
}

function availableSeat(room) {
  const seat = room.seats.indexOf(null)
  requireRoomCondition(seat >= 0, 'ROOM_FULL', '房间已经满员')
  return seat
}

function cachedRoomCode(room, envVersion, time) {
  const code = room.qrInvite
  if (code?.envVersion === envVersion && code.expiresAt > time) {
    return { imageUrl: code.imageUrl, expiresAt: code.expiresAt }
  }
}

async function saveArchive(tx, room) {
  const { appId, roomId, ownerOpenId, memberIds, seats, match, version, archivedAt, updatedAt } = room
  await tx.setArchive(roomId, {
    appId, roomId, ownerOpenId, memberIds, seats: seatsWithoutAvatars(seats), match, version, archivedAt, updatedAt,
    sortKey: String(archivedAt).padStart(16, '0') + '-' + roomId,
  })
}

function createRoomService(repository, rules, { now = Date.now, makeToken = () => randomBytes(24).toString('hex'), generateRoomCode } = {}) {
  const validFanIds = new Set(rules.FAN_OPTIONS.map(({ id }) => id))

  function validateCodeOwner(room, actor, time) {
    validateRoom(room, actor, time)
    requireRoomCondition(room.ownerOpenId === actor.openId, 'FORBIDDEN', '仅房主可以查看房间码')
    requireRoomCondition(!room.match, 'INVALID', '房间已开局，不能生成房间码')
  }

  async function getRoomCode(event, actor, time) {
    const { roomId, envVersion } = event
    requireRoomCondition(isRoomCodeVersion(envVersion), 'INVALID', '小程序版本无效')
    const initial = await repository.read(roomId)
    validateCodeOwner(initial, actor, time)
    const cached = cachedRoomCode(initial, envVersion, time)
    if (cached) return cached

    requireRoomCondition(typeof generateRoomCode === 'function', 'OFFLINE', '房间码服务暂不可用')
    const scene = makeScene()
    let image
    try {
      image = await generateRoomCode({ scene, envVersion })
    } catch (error) {
      if (Number(error?.errCode ?? error?.code) === WECHAT_PERSONAL_ENTITY_NOT_VERIFIED) {
        throw new RoomError('CONFIG', '小程序完成微信认证后才可生成房间码，可先发送邀请卡。')
      }
      throw error
    }
    const imageUrl = roomCodeDataUrl(image)
    requireRoomCondition(imageUrl, 'OFFLINE', '房间码生成失败，请重试')
    return repository.transaction(async (tx) => {
      const currentTime = now()
      const room = await tx.getRoom(roomId)
      validateCodeOwner(room, actor, currentTime)
      requireRoomCondition(room.qrRevocation === initial.qrRevocation, 'CONFLICT', '房间邀请已更新，请重新生成')
      const currentCode = cachedRoomCode(room, envVersion, currentTime)
      if (currentCode) return currentCode
      requireRoomCondition(room.qrInvite?.digest === initial.qrInvite?.digest, 'CONFLICT', '房间邀请已更新，请重新生成')
      const expiresAt = Math.min(room.expiresAt, currentTime + INVITE_LIFETIME)
      room.qrInvite = { digest: digest(scene), imageUrl, envVersion, expiresAt }
      // Generating the preview must not bump the version for seat or score changes.
      await tx.setRoom(roomId, room)
      return { imageUrl, expiresAt }
    })
  }

  async function guestPreview(room, actor) {
    availableSeat(room)
    let profile = null
    try {
      profile = publicProfile(await repository.readProfile(profileId(actor)))
    } catch {
      // Prefill is optional. A failed profile lookup must not prevent manual entry.
    }
    return { snapshot: null, profile }
  }

  async function resolveRoomCode(event, actor, time) {
    const { scene } = event
    requireRoomCondition(isScene(scene), 'INVALID', '房间码无效')
    const matches = await repository.findRoomsByCode(actor.appId, digest(scene))
    const room = matches[0]
    requireRoomCondition(matches.length === 1 && room.appId === actor.appId && !room.dissolvedAt && !room.match &&
      room.expiresAt > time && unexpiredInvitation(room.qrInvite, scene, time),
    'INVITE_EXPIRED', '房间码已失效，请联系房主重新生成')
    if (event.preflight !== true) return { roomId: room.roomId }
    const preview = getMemberSeat(room, actor.openId) >= 0
      ? { snapshot: snapshot(room, actor) }
      : await guestPreview(room, actor)
    return { roomId: room.roomId, ...preview }
  }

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
      requireRoomCondition(!await tx.getArchive(id), 'INVALID', '该房间已归档，请重新创建房间')
      const member = await newMember(tx, actor, name, event, time)
      const next = {
        roomId: id, appId: actor.appId, ownerOpenId: actor.openId, creatorName: name,
        seats: [member, null, null, null], invite: null, match: null,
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
    if (action === 'finish' && room.archivedAt) return snapshot(room, actor)

    checkVersion(room, actor, expectedVersion)
    if (action === 'start') {
      requireRoomCondition(room.seats.every(Boolean), 'INVALID', '四位选手入座后才可开局')
      const names = room.seats.map(({ name }) => name)
      const invalidNames = rules.validateNames(names)
      requireRoomCondition(!invalidNames, 'INVALID', invalidNames)
      room.match = rules.startMatchRecord({ ...rules.newMatchRecord(room.roomId, room.createdAt), names }, time)
      room.seats = seatsWithoutAvatars(room.seats)
      room.invite = null
      revokeRoomCode(room)
    } else if (action === 'finish') {
      requireRoomCondition(room.match, 'INVALID', '房间开局后才可结束并保存')
      room.match = { ...room.match, endTime: room.match.endTime || time }
    } else {
      requireRoomCondition(room.match && !room.match.endTime, 'INVALID', '当前对局不能提交盘分')
      requireRoomCondition(index <= room.match.records.length, 'INVALID', '请按盘序计分')
      requireRoomCondition(!event.legacyClient || !room.match.records[index]?.penalties?.length,
        'INVALID', '本盘含处罚，请更新小程序后再修改')
      room.match = rules.recordRound(room.match, index, draft, time)
    }
    if (action === 'record' && room.match && !room.match.endTime) {
      room.lastChange = {
        type: 'record', roomId: room.roomId, fromVersion: room.version, version: room.version + 1,
        updatedAt: time, expiresAt: time + ROOM_LIFETIME, status: 'playing', matchId: room.match.id,
        index, record: room.match.records[index],
      }
    } else {
      delete room.lastChange
    }
    const archiveNeeded = Boolean(room.match.endTime && !room.archivedAt)
    if (archiveNeeded) room.archivedAt = room.match.endTime
    await saveRoom(tx, room, time)
    if (archiveNeeded) await saveArchive(tx, room)
    const result = snapshot(room, actor)
    await tx.setOperation(operationKey, { roomId: room.roomId, signature, snapshot: result, expiresAt: room.expiresAt })
    return result
  }

  async function changeWaitingMembership(event, actor, time) {
    const { action, roomId, expectedVersion } = event
    const operationId = inputOperationId(event.operationId)
    const operationKey = digest([actor.appId, actor.openId, roomId, operationId]).slice(0, 32)
    const signature = digest([action, expectedVersion])
    return repository.transaction(async (tx) => {
      const previous = await tx.getOperation(operationKey)
      if (previous) {
        requireRoomCondition(previous.signature === signature, 'INVALID', '同一操作标识不能提交不同内容')
        return { roomId }
      }

      const room = validateRoom(await tx.getRoom(roomId), actor, time)
      const leaving = action === 'leave'
      const seat = getMemberSeat(room, actor.openId)
      const owner = room.ownerOpenId === actor.openId
      requireRoomCondition(leaving ? seat >= 0 && !owner : owner, 'FORBIDDEN', '当前账号无权执行此操作')
      requireRoomCondition(!room.match, 'INVALID', '开局后座位已锁定')
      checkVersion(room, actor, expectedVersion)
      room.invite = null
      revokeRoomCode(room)
      if (leaving) {
        room.seats[seat] = null
        await saveRoom(tx, room, time)
      } else {
        room.dissolvedAt = time
        room.expiresAt = time
        room.seats = seatsWithoutAvatars(room.seats)
        await tx.setRoom(roomId, room)
      }
      await tx.setOperation(operationKey, { roomId, signature, expiresAt: time + ROOM_LIFETIME })
      return { roomId }
    })
  }

  async function getRoomView(event, actor, time) {
    const withInvite = event.inviteToken !== undefined
    const room = await repository.read(event.roomId, { view: true, withInvite })
    if (!room || (room.appId === actor.appId && !room.dissolvedAt && room.expiresAt <= time)) {
      const archive = await repository.readArchive(event.roomId)
      if (archive?.appId === actor.appId) {
        requireRoomCondition(getMemberSeat(archive, actor.openId) >= 0, 'FORBIDDEN', '你不是这局的参赛成员')
        return { snapshot: event.knownVersion === archive.version ? null : archiveSnapshot(archive, actor) }
      }
    }
    validateRoom(room, actor, time)
    if (getMemberSeat(room, actor.openId) < 0) {
      requireRoomCondition(withInvite, 'FORBIDDEN', '你还没有加入这个房间')
      checkChatInvite(room, event.inviteToken, time)
      return guestPreview(room, actor)
    }
    if (event.knownVersion === room.version) return { snapshot: null }
    const change = room.lastChange
    // 旧版会传 knownVersion，却只读取 snapshot。仅给支持新协议的客户端发单盘增量。
    if (!event.legacyClient && event.knownVersion !== undefined && room.match && !room.match.endTime && change
      && change.type === 'record' && change.fromVersion === event.knownVersion && change.version === room.version) {
      return { snapshot: null, delta: change }
    }
    return { snapshot: snapshot(room, actor) }
  }

  async function hideArchive(roomId, actor) {
    return repository.transaction(async (tx) => {
      const archive = await tx.getArchive(roomId)
      requireRoomCondition(archive?.appId === actor.appId, 'NOT_FOUND', '找不到房间归档')
      requireRoomCondition(getMemberSeat(archive, actor.openId) >= 0, 'FORBIDDEN', '你不是这局的参赛成员')
      const hiddenFor = archive.hiddenFor ?? []
      if (!hiddenFor.includes(actor.openId)) {
        await tx.setArchiveHiddenFor(roomId, [...hiddenFor, actor.openId])
      }
      return { hidden: true }
    })
  }

  async function setSeatAvatar(event, actor, time) {
    return repository.transaction(async (tx) => {
      const room = validateRoom(await tx.getRoom(event.roomId), actor, time)
      const seat = getMemberSeat(room, actor.openId)
      requireRoomCondition(seat >= 0, 'FORBIDDEN', '你还没有加入这个房间')
      requireRoomCondition(!room.match, 'INVALID', '开局后不能修改座位头像')
      const avatarUrl = inputAvatar(event.avatar)
      if (room.seats[seat].avatarUrl !== avatarUrl) {
        room.seats[seat].avatarUrl = avatarUrl
        await saveRoom(tx, room, time)
      }
      return snapshot(room, actor)
    })
  }

  async function changeProfile(event, actor, time) {
    const nickname = inputName(event.nickname)
    const id = profileId(actor)
    return repository.transaction(async (tx) => {
      const previous = await tx.getProfile(id)
      const avatarUrl = event.avatar === undefined ? previous?.avatarUrl : inputAvatar(event.avatar)
      return saveProfile(tx, actor, id, nickname, avatarUrl, time)
    })
  }

  async function change(event, actor, time) {
    return repository.transaction(async (tx) => {
      const room = await tx.getRoom(event.roomId)
      const checkedAt = event.action === 'join' ? now() : time
      validateRoom(room, actor, checkedAt)
      const seat = getMemberSeat(room, actor.openId)
      if (event.action === 'join') {
        if (seat >= 0) return snapshot(room, actor)
        requireRoomCondition(!room.match, 'FORBIDDEN', '房间已开局，请联系房主')
        const { scene, token } = event
        requireRoomCondition(scene === undefined || token === undefined, 'INVALID', '请使用一种入座邀请')
        if (scene !== undefined) {
          requireRoomCondition(isScene(scene) && unexpiredInvitation(room.qrInvite, scene, checkedAt),
            'INVITE_EXPIRED', '房间码已失效，请联系房主重新生成')
        } else {
          checkChatInvite(room, token, checkedAt)
        }
        const free = availableSeat(room)
        const name = inputName(event.name)
        requireRoomCondition(!room.seats.some((member) => member?.name === name), 'INVALID', '请使用不同的称呼')
        room.seats[free] = await newMember(tx, actor, name, event, checkedAt)
        await saveRoom(tx, room, checkedAt)
        return snapshot(room, actor)
      }

      requireRoomCondition(room.ownerOpenId === actor.openId, 'FORBIDDEN', '这个操作仅房主可用')
      if (event.action === 'start' || event.action === 'record' || event.action === 'finish') {
        return writeScore(tx, room, actor, event, time)
      }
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
        revokeRoomCode(room)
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
        case 'getProfile':
          data = publicProfile(await repository.readProfile(profileId(actor)))
          break
        case 'saveProfile':
          data = await changeProfile(event, actor, time)
          break
        case 'create':
          data = await create(event, actor, time)
          break
        case 'list': {
          const summary = event.summary === true
          const rooms = await repository.list(actor.appId, actor.openId, time, summary)
          data = rooms.map((room) => {
            const view = snapshot(room, actor, false)
            if (!summary) return view
            const { viewerKey, match, ...card } = view
            return { ...card, match: match ? { name: match.name } : null }
          })
          break
        }
        case 'archiveList': {
          const { offset = 0 } = event
          requireRoomCondition(Number.isSafeInteger(offset) && offset >= 0, 'INVALID', '归档分页位置无效')
          data = (await repository.listArchives(actor.appId, actor.openId, offset)).map((archive) => archiveSnapshot(archive, actor))
          break
        }
        case 'hideArchive':
          requireRoomCondition(typeof event.roomId === 'string' && /^[a-f0-9]{32}$/.test(event.roomId), 'INVALID', '房间编号无效')
          data = await hideArchive(event.roomId, actor)
          break
        case 'get':
          requireRoomCondition(typeof event.roomId === 'string' && /^[a-f0-9]{32}$/.test(event.roomId), 'INVALID', '房间编号无效')
          data = await getRoomView(event, actor, time)
          break
        case 'getRoomCode':
          requireRoomCondition(typeof event.roomId === 'string' && /^[a-f0-9]{32}$/.test(event.roomId), 'INVALID', '房间编号无效')
          data = await getRoomCode(event, actor, time)
          break
        case 'resolveRoomCode':
          data = await resolveRoomCode(event, actor, time)
          break
        case 'setAvatar':
          requireRoomCondition(typeof event.roomId === 'string' && /^[a-f0-9]{32}$/.test(event.roomId), 'INVALID', '房间编号无效')
          data = await setSeatAvatar(event, actor, time)
          break
        case 'leave':
        case 'dissolve':
          requireRoomCondition(typeof event.roomId === 'string' && /^[a-f0-9]{32}$/.test(event.roomId), 'INVALID', '房间编号无效')
          data = await changeWaitingMembership(event, actor, time)
          break
        case 'join':
        case 'invite':
        case 'seat':
        case 'remove':
        case 'start':
        case 'record':
        case 'finish':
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
