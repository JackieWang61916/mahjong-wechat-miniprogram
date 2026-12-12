const ROOM_COLLECTION = 'rooms'
const OPERATION_COLLECTION = 'room_operations'
const ARCHIVE_COLLECTION = 'room_archives'
const PROFILE_COLLECTION = 'room_profiles'
const CLEANUP_BATCH_SIZE = 50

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
    read(id) {
      return readDocument(db.collection(rooms).doc(id))
    },
    async findRoomsByCode(appId, digest) {
      const { data } = await db.collection(rooms)
        .where({ appId, 'qrInvite.digest': digest })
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
    async list(appId, openId, time) {
      const { data } = await db.collection(rooms)
        .where({ appId, memberIds: db.command.in([openId]), expiresAt: db.command.gt(time) })
        .orderBy('updatedAt', 'desc')
        .limit(20)
        .get()
      return data
    },
    async listArchives(appId, openId, offset) {
      const { data } = await db.collection(archives)
        .where({ appId, memberIds: db.command.in([openId]), hiddenFor: db.command.nin([openId]) })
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
  const activeRoomIds = new Set(activeRooms.map(({ _id }) => _id))
  const expired = candidates.filter(({ roomId }) => !activeRoomIds.has(roomId))

  // An active room may have extended its lifetime since the original operation.
  await Promise.all(activeRooms.map(({ _id, expiresAt }) => operations.where({
    _id: db.command.in(candidates.filter(({ roomId }) => roomId === _id).map((op) => op._id)),
    expiresAt: expiry,
  }).update({ data: { expiresAt } })))
  if (!expired.length) return 0

  const response = await operations.where({
    _id: db.command.in(expired.map(({ _id }) => _id)),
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
