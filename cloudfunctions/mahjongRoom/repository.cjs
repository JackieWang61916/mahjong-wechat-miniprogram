const ROOM_COLLECTION = 'rooms'
const OPERATION_COLLECTION = 'room_operations'
const CLEANUP_BATCH_SIZE = 50

function roomDocument(db, id) {
  return db.collection(ROOM_COLLECTION).doc(id)
}

function operationDocument(db, id) {
  return db.collection(OPERATION_COLLECTION).doc(id)
}

async function readDocument(document) {
  return (await document.get()).data
}

function setDocument(document, value) {
  const { _id, ...data } = value
  return document.set({ data })
}

function createCloudRepository(db) {
  return {
    read(id) {
      return readDocument(roomDocument(db, id))
    },
    async list(appId, openId, time) {
      const { data } = await db.collection(ROOM_COLLECTION)
        .where({ appId, memberIds: db.command.in([openId]), expiresAt: db.command.gt(time) })
        .orderBy('updatedAt', 'desc')
        .limit(20)
        .get()
      return data
    },
    transaction(callback) {
      return db.runTransaction((tx) => callback({
        getRoom: (id) => readDocument(roomDocument(tx, id)),
        setRoom: (id, room) => setDocument(roomDocument(tx, id), room),
        getOperation: (id) => readDocument(operationDocument(tx, id)),
        setOperation: (id, operation) => setDocument(operationDocument(tx, id), operation),
      }))
    },
  }
}

async function removeExpiredRooms(db, now) {
  const collection = db.collection(ROOM_COLLECTION)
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

async function removeExpiredOperations(db, now) {
  const operations = db.collection(OPERATION_COLLECTION)
  const expiry = db.command.lte(now)
  const { data: candidates } = await operations.where({ expiresAt: expiry })
    .orderBy('expiresAt', 'asc')
    .limit(CLEANUP_BATCH_SIZE)
    .field({ _id: true, roomId: true })
    .get()
  if (!candidates.length) return 0

  const { data: activeRooms } = await db.collection(ROOM_COLLECTION).where({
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

async function purgeExpired(db, now) {
  const rooms = await removeExpiredRooms(db, now)
  const operations = await removeExpiredOperations(db, now)
  return { rooms, operations }
}

module.exports = { createCloudRepository, purgeExpired }
