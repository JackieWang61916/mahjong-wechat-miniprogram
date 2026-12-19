const ROOM_COLLECTION = 'rooms'
const OPERATION_COLLECTION = 'room_operations'
const { ARCHIVE_COLLECTION, archiveScope } = require('./history.cjs')
const PROFILE_COLLECTION = 'room_profiles'
const CLEANUP_BATCH_SIZE = 50

const roomViewFields = {
  _id: false, appId: true, roomId: true, ownerOpenId: true, seats: true, match: true,
  version: true, updatedAt: true, expiresAt: true, dissolvedAt: true, lastChange: true, 'qrInvite.expiresAt': true,
}

async function readDocument(document) {
  return (await document.get()).data
}

function setDocument(document, value) {
  const { _id, ...data } = value
  return document.set({ data })
}

function createCloudRepository(db, collectionPrefix = '') {
  const rooms = collectionPrefix + ROOM_COLLECTION
  const operations = collectionPrefix + OPERATION_COLLECTION
  const archives = collectionPrefix + ARCHIVE_COLLECTION
  const profiles = collectionPrefix + PROFILE_COLLECTION

  return {
    read(id, { view = false, withInvite = false } = {}) {
      const document = db.collection(rooms).doc(id)
      if (!view) return readDocument(document)
      return readDocument(document.field(withInvite ? { ...roomViewFields, invite: true } : roomViewFields))
    },
    async findRoomsByCode(appId, digest) {
      const { data } = await db.collection(rooms)
        .where({ appId, 'qrInvite.digest': digest })
        .field({ ...roomViewFields, 'qrInvite.digest': true })
        .limit(2)
        .get()
      return data
    },
    readArchive(id) {
      return readDocument(db.collection(archives).doc(id))
    },
    readProfile(id) {
      return readDocument(db.collection(profiles).doc(id))
    },
    async list(appId, openId, time, summary = false) {
      const { data } = await db.collection(rooms)
        .where({ appId, memberIds: db.command.in([openId]), expiresAt: db.command.gt(time) })
        // Exclude avatars rather than projecting seat children so empty seats keep their indices.
        .field({
          _id: false, appId: false, creatorName: false, memberIds: false, createdAt: false,
          qrInvite: false, qrRevocation: false, invite: false, 'seats.avatarUrl': false,
          ...(summary ? { 'match.records': false, 'match.names': false, 'match.id': false,
            'match.createdAt': false, 'match.startTime': false } : {}),
        })
        .orderBy('updatedAt', 'desc')
        .limit(20)
        .get()
      return data
    },
    async listArchives(appId, openId, offset) {
      const { data } = await db.collection(archives)
        .where(archiveScope(db, appId, openId))
        .orderBy('sortKey', 'desc')
        .skip(offset)
        .limit(20)
        .get()
      return data
    },
    transaction(callback) {
      return db.runTransaction((tx) => callback({
        getRoom: (id) => readDocument(tx.collection(rooms).doc(id)),
        setRoom: (id, room) => setDocument(tx.collection(rooms).doc(id), room),
        getOperation: (id) => readDocument(tx.collection(operations).doc(id)),
        setOperation: (id, operation) => setDocument(tx.collection(operations).doc(id), operation),
        getArchive: (id) => readDocument(tx.collection(archives).doc(id)),
        setArchive: (id, archive) => setDocument(tx.collection(archives).doc(id), archive),
        setArchiveHiddenFor: (id, hiddenFor) => tx.collection(archives).doc(id).update({ data: { hiddenFor } }),
        getProfile: (id) => readDocument(tx.collection(profiles).doc(id)),
        setProfile: (id, profile) => setDocument(tx.collection(profiles).doc(id), profile),
      }))
    },
  }
}

async function removeExpiredRooms(db, now, collectionPrefix) {
  const collection = db.collection(collectionPrefix + ROOM_COLLECTION)
  const expiry = db.command.lte(now)
  const { data } = await collection
    .where({ expiresAt: expiry })
    .orderBy('expiresAt', 'asc')
    .limit(CLEANUP_BATCH_SIZE)
    .field({ _id: true })
    .get()
  if (!data.length) return 0

  // Recheck the expiration condition at deletion time in case a room changed.
  const response = await collection.where({
    _id: db.command.in(data.map(({ _id }) => _id)),
    expiresAt: expiry,
  }).remove()
  return response.stats.removed
}

async function removeExpiredOperations(db, now, collectionPrefix) {
  const operations = db.collection(collectionPrefix + OPERATION_COLLECTION)
  const expiry = db.command.lte(now)
  const { data: candidates } = await operations.where({ expiresAt: expiry })
    .orderBy('expiresAt', 'asc')
    .limit(CLEANUP_BATCH_SIZE)
    .field({ _id: true, roomId: true })
    .get()
  if (!candidates.length) return 0

  const { data: activeRooms } = await db.collection(collectionPrefix + ROOM_COLLECTION).where({
    _id: db.command.in([...new Set(candidates.map(({ roomId }) => roomId))]),
    expiresAt: db.command.gt(now),
  }).field({ _id: true, expiresAt: true }).limit(CLEANUP_BATCH_SIZE).get()
  const activeUntil = new Map(activeRooms.map(({ _id, expiresAt }) => [_id, expiresAt]))
  const renewals = new Map()
  const expired = []
  // Group only identical expiry times. A retry must live as long as its own room.
  for (const { roomId, _id } of candidates) {
    const expiresAt = activeUntil.get(roomId)
    if (expiresAt === undefined) {
      expired.push(_id)
      continue
    }
    if (!renewals.has(expiresAt)) renewals.set(expiresAt, [])
    renewals.get(expiresAt).push(_id)
  }

  await Promise.all([...renewals].map(([expiresAt, ids]) => operations.where({
    _id: db.command.in(ids),
    expiresAt: expiry,
  }).update({ data: { expiresAt } })))
  if (!expired.length) return 0

  const response = await operations.where({
    _id: db.command.in(expired),
    expiresAt: expiry,
  }).remove()
  return response.stats.removed
}

async function purgeExpired(db, now, collectionPrefix = '') {
  const rooms = await removeExpiredRooms(db, now, collectionPrefix)
  const operations = await removeExpiredOperations(db, now, collectionPrefix)
  return { rooms, operations }
}

module.exports = { createCloudRepository, purgeExpired }
