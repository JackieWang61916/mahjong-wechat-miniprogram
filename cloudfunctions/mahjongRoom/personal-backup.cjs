const { createHash } = require('node:crypto')

const { PERSONAL_COLLECTION, PERSONAL_CURSOR, PAGE_SIZE, describeBackup: describe } = require('./history.cjs')
const DELETE_LIMIT = 20
const REVISION_FIELDS = { appId: true, ownerOpenId: true, version: true, backedUpAt: true }
const PERSONAL_ACTIONS = new Set(['backupPersonal', 'getPersonal', 'listPersonal', 'renamePersonal', 'deletePersonal'])

class BackupError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function check(condition, code, message) {
  if (!condition) throw new BackupError(code, message)
}

function matchId(value) {
  check(typeof value === 'string' && value.trim().length > 0 && value.length <= 200, 'INVALID', '对局编号无效')
  return value
}

function validText(value) {
  return typeof value === 'string' && value.length <= 200
}

function validTime(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15
}

function validPoints(value) {
  return Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER / 128
}

function checkedMatch(value, rules) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'INVALID', '对局内容无效')
  const { id, name, createdAt, startTime, endTime, names, records } = value
  check(validText(name) && [createdAt, startTime, endTime].every(validTime), 'INVALID', '对局时间或名称无效')
  check(Array.isArray(names) && names.length === rules.playerIndexes.length && names.every(validText), 'INVALID', '选手姓名无效')
  check(Array.isArray(records) && records.length <= rules.ROUND_COUNT, 'INVALID', '对局盘数无效')
  const rows = records.map((round) => {
    check(round && typeof round === 'object', 'INVALID', '盘分格式无效')
    const { adjustments, fan, winner, discarder, draw, fanIds } = round
    const validSeat = (seat) => seat === -1 || rules.playerIndexes.includes(seat)
    check(Array.isArray(adjustments) && adjustments.length === rules.playerIndexes.length && adjustments.every(validPoints)
      && validPoints(fan) && validSeat(winner) && validSeat(discarder) && typeof draw === 'boolean'
      && Array.isArray(fanIds) && fanIds.length <= rules.FAN_OPTIONS.length && fanIds.every(Number.isSafeInteger), 'INVALID', '盘分或番种格式无效')
    try {
      return { adjustments, fan, winner, discarder, draw, fanIds, ...rules.penaltyFields(round.penalties, draw ? -1 : winner) }
    } catch (error) {
      throw new BackupError('INVALID', error.message)
    }
  })
  return { id: matchId(id), name, createdAt, startTime, endTime, names, records: rows }
}

function documentId(actor, id) {
  return createHash('sha256').update(JSON.stringify([actor.appId, actor.openId, id])).digest('hex').slice(0, 32)
}

function verifyOwner(backup, actor) {
  check(!backup || (backup.appId === actor.appId && backup.ownerOpenId === actor.openId), 'FORBIDDEN', '无权访问该备份')
}

function backupRef(input) {
  const id = matchId(input?.matchId)
  const { expectedVersion, backedUpAt } = input
  check(Number.isSafeInteger(expectedVersion) && expectedVersion > 0 && validTime(backedUpAt), 'INVALID', '备份版本或时间无效')
  return { matchId: id, expectedVersion, backedUpAt }
}

function verifyVersion(backup, reference) {
  check(backup.version === reference.expectedVersion && backup.backedUpAt === reference.backedUpAt,
    'CONFLICT', '云端备份已变化，请刷新后重试')
}

function createPersonalBackupService(repository, rules, now = Date.now) {
  async function save(input, actor) {
    const match = checkedMatch(input.match, rules)
    const id = documentId(actor, match.id)
    const expectedVersion = input.expectedVersion ?? 0
    check(Number.isSafeInteger(expectedVersion) && expectedVersion >= 0, 'INVALID', '备份版本无效')
    return repository.transaction(async (tx) => {
      const prior = await tx.read(id)
      verifyOwner(prior, actor)
      check(!input.legacyClient || !prior?.match?.records?.some(row => row.penalties?.length),
        'INVALID', '云端记录含处罚，请更新小程序后再替换')
      if (prior && JSON.stringify(checkedMatch(prior.match, rules)) === JSON.stringify(match)) return describe(prior)
      check((prior?.version ?? 0) === expectedVersion, 'CONFLICT', '已有不同的云端备份，请核对后再替换')
      const backedUpAt = now()
      const next = {
        appId: actor.appId, ownerOpenId: actor.openId, match, backedUpAt,
        version: expectedVersion + 1, sortKey: `${String(backedUpAt).padStart(16, '0')}:${id}`,
      }
      await tx.save(id, next)
      return describe(next)
    })
  }

  async function rename(input, actor) {
    const reference = backupRef(input)
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    check(validText(name) && name.length > 0, 'INVALID', '请输入有效的对局名称')
    const id = documentId(actor, reference.matchId)
    return repository.transaction(async (tx) => {
      const prior = await tx.read(id)
      verifyOwner(prior, actor)
      check(prior, 'NOT_FOUND', '找不到该云端备份')
      if (prior.match.name === name && prior.backedUpAt === reference.backedUpAt
        && prior.version === reference.expectedVersion + 1) return describe(prior)
      verifyVersion(prior, reference)
      if (prior.match.name === name) return describe(prior)
      const next = { ...prior, match: { ...prior.match, name }, version: prior.version + 1 }
      await tx.save(id, next)
      return describe(next)
    })
  }

  async function remove(input, actor) {
    check(Array.isArray(input.items) && input.items.length > 0 && input.items.length <= DELETE_LIMIT,
      'INVALID', `请选择 1 至 ${DELETE_LIMIT} 条云端备份`)
    const references = Array.from(input.items, backupRef)
    check(new Set(references.map((reference) => reference.matchId)).size === references.length, 'INVALID', '请选择不同的备份')
    return repository.transaction(async (tx) => {
      const ids = []
      for (const reference of references) {
        const id = documentId(actor, reference.matchId)
        const prior = await tx.read(id, REVISION_FIELDS)
        verifyOwner(prior, actor)
        if (!prior) continue
        verifyVersion(prior, reference)
        ids.push(id)
      }
      for (const id of ids) await tx.remove(id)
      return { deleted: ids.length }
    })
  }

  return async (input, actor) => {
    try {
      check(actor?.appId && actor?.openId, 'FORBIDDEN', '当前微信身份不可用')
      let data
      switch (input.action) {
        case 'backupPersonal':
          data = await save(input, actor)
          break
        case 'renamePersonal':
          data = await rename(input, actor)
          break
        case 'deletePersonal':
          data = await remove(input, actor)
          break
        case 'getPersonal': {
          const backup = await repository.read(documentId(actor, matchId(input.matchId)))
          verifyOwner(backup, actor)
          data = backup ? describe(backup) : null
          break
        }
        case 'listPersonal': {
          const cursor = input.cursor
          check(cursor === undefined || (typeof cursor === 'string' && PERSONAL_CURSOR.test(cursor)), 'INVALID', '备份列表页码无效')
          const page = await repository.list(actor.appId, actor.openId, cursor, PAGE_SIZE + 1)
          const items = page.slice(0, PAGE_SIZE)
          data = { items: items.map(describe) }
          if (page.length > PAGE_SIZE) data.nextCursor = items[items.length - 1].sortKey
          break
        }
        default:
          throw new BackupError('INVALID', '未知的备份操作')
      }
      return { ok: true, data }
    } catch (error) {
      if (!(error instanceof BackupError)) throw error
      return { ok: false, code: error.code, message: error.message }
    }
  }
}

function createPersonalBackupRepository(db, collectionPrefix = '') {
  const collection = collectionPrefix + PERSONAL_COLLECTION
  const document = (database, id) => database.collection(collection).doc(id)
  async function read(database, id, fields) {
    const doc = document(database, id)
    const query = fields ? doc.field(fields) : doc
    return (await query.get()).data
  }
  return {
    read: (id) => read(db, id),
    async list(appId, ownerOpenId, cursor, limit) {
      const filter = { appId, ownerOpenId }
      if (cursor) filter.sortKey = db.command.lt(cursor)
      const result = await db.collection(collection).where(filter).orderBy('sortKey', 'desc').limit(limit).get()
      return result.data
    },
    transaction(callback) {
      return db.runTransaction((tx) => callback({
        read: (id, fields) => read(tx, id, fields),
        save: (id, { _id, ...data }) => document(tx, id).set({ data }),
        remove: (id) => document(tx, id).remove(),
      }))
    },
  }
}

function isPersonalBackupAction(action) {
  return PERSONAL_ACTIONS.has(action)
}

module.exports = { createPersonalBackupRepository, createPersonalBackupService, isPersonalBackupAction }
