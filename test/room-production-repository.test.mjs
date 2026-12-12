import assert from 'node:assert/strict'
import test from 'node:test'
import { createPersonalBackupRepository } from '../cloudfunctions/mahjongRoom/personal-backup.cjs'
import { createCloudRepository, purgeExpired } from '../cloudfunctions/mahjongRoom/repository.cjs'

function memoryDatabase() {
  const tables = new Map()

  const db = {
    command: {
      in: (values) => (field) => (Array.isArray(field) ? field : [field]).some((value) => values.includes(value)),
      nin: (values) => (field) => !(Array.isArray(field) ? field : [field]).some((value) => values.includes(value)),
      gt: (value) => (field) => field > value,
      lte: (value) => (field) => field <= value,
      lt: (value) => (field) => field < value,
    },
    runTransaction: (operation) => operation(db),
    collection(name) {
      if (!tables.has(name)) tables.set(name, new Map())
      const rows = tables.get(name)
      function query(filter) {
        let compare
        let offset = 0
        let limit = Infinity
        const selected = () => [...rows].filter(([, document]) => Object.entries(filter).every(([field, condition]) => {
          const value = field.split('.').reduce((object, key) => object?.[key], document)
          return typeof condition === 'function' ? condition(value) : value === condition
        }))
        return {
          orderBy(field, direction) {
            const sign = direction === 'asc' ? 1 : -1
            compare = ([, left], [, right]) => {
              if (left[field] === right[field]) return 0
              return left[field] < right[field] ? -sign : sign
            }
            return this
          },
          limit(value) {
            limit = value
            return this
          },
          skip(value) {
            offset = value
            return this
          },
          field() { return this },
          async get() {
            const matches = selected()
            if (compare) matches.sort(compare)
            return { data: matches.slice(offset, offset + limit).map(([, value]) => value) }
          },
          async remove() {
            const matches = selected()
            for (const [id] of matches) rows.delete(id)
            return { stats: { removed: matches.length } }
          },
          async update({ data }) {
            for (const [id, value] of selected()) rows.set(id, { ...value, ...data })
          },
        }
      }
      return {
        where: query,
        doc(id) {
          return {
            async get() { return { data: rows.get(id) } },
            async set({ data }) { rows.set(id, { ...data, _id: id }) },
            async update({ data }) { rows.set(id, { ...rows.get(id), ...data }) },
          }
        },
      }
    },
  }
  return { db, tables }
}

const owner = { appId: 'app', ownerOpenId: 'owner' }

test('formal and trial repositories keep the same account and document IDs in separate collections', async () => {
  const { db, tables } = memoryDatabase()

  for (const [prefix, marker] of [['', 'trial'], ['prod_', 'production']]) {
    const rooms = createCloudRepository(db, prefix)
    const backups = createPersonalBackupRepository(db, prefix)
    const room = { ...owner, memberIds: ['owner'], expiresAt: 50, qrInvite: { digest: 'code' }, marker }
    await rooms.transaction(async (tx) => {
      await tx.setRoom('room', room)
      await tx.setOperation('op', { marker })
      await tx.setArchive('room', room)
      await tx.setProfile('profile', { marker })
      assert.equal((await tx.getRoom('room')).marker, marker)
      assert.equal((await tx.getOperation('op')).marker, marker)
      assert.equal((await tx.getArchive('room')).marker, marker)
      assert.equal((await tx.getProfile('profile')).marker, marker)
    })
    await backups.transaction((tx) => tx.save('backup', { ...owner, marker }))
  }

  for (const [prefix, marker] of [['', 'trial'], ['prod_', 'production']]) {
    const rooms = createCloudRepository(db, prefix)
    const backups = createPersonalBackupRepository(db, prefix)
    assert.equal((await rooms.read('room')).marker, marker)
    assert.deepEqual((await rooms.findRoomsByCode('app', 'code')).map((room) => room.marker), [marker])
    assert.deepEqual((await rooms.list('app', 'owner', 1)).map((room) => room.marker), [marker])
    assert.deepEqual((await rooms.listArchives('app', 'owner', 0)).map((room) => room.marker), [marker])
    assert.equal((await rooms.readArchive('room')).marker, marker)
    assert.equal((await rooms.readProfile('profile')).marker, marker)
    assert.equal((await backups.read('backup')).marker, marker)
    assert.deepEqual((await backups.list('app', 'owner', undefined, 10)).map((backup) => backup.marker), [marker])
  }
  assert.equal(tables.size, 10)
})

test('room archive visibility applies before pagination and preserves separate trial and production data', async () => {
  const { db } = memoryDatabase()
  const trial = createCloudRepository(db)
  const production = createCloudRepository(db, 'prod_')
  const archives = Array.from({ length: 23 }, (_, index) => String(index).padStart(2, '0'))
  for (const repository of [trial, production]) {
    await repository.transaction(async (tx) => {
      for (const sortKey of archives) {
        await tx.setArchive(sortKey, { ...owner, memberIds: ['owner', 'guest'], sortKey })
      }
    })
  }
  await trial.transaction(async (tx) => {
    await tx.setArchiveHiddenFor('22', ['owner'])
    await tx.setArchiveHiddenFor('01', ['owner'])
  })
  const descending = [...archives].reverse()
  const visible = descending.filter((id) => id !== '22' && id !== '01')
  const ids = (documents) => documents.map((document) => document._id)

  assert.deepEqual(ids(await trial.listArchives('app', 'owner', 0)), visible.slice(0, 20))
  assert.deepEqual(ids(await trial.listArchives('app', 'owner', 20)), visible.slice(20))
  assert.deepEqual(ids(await trial.listArchives('app', 'guest', 0)), descending.slice(0, 20))
  assert.deepEqual(ids(await production.listArchives('app', 'owner', 0)), descending.slice(0, 20))
  assert.equal((await trial.readArchive('22')).sortKey, '22')
  assert.equal((await production.readArchive('22')).hiddenFor, undefined)
})

test('formal cleanup removes or extends only formal rooms and operations', async () => {
  const { db } = memoryDatabase()
  const trial = createCloudRepository(db)
  const production = createCloudRepository(db, 'prod_')

  for (const rooms of [trial, production]) {
    await rooms.transaction(async (tx) => {
      await tx.setRoom('expired', { expiresAt: 5 })
      await tx.setRoom('active', { expiresAt: 50 })
      await tx.setOperation('expired-op', { roomId: 'expired', expiresAt: 5 })
      await tx.setOperation('extend-op', { roomId: 'active', expiresAt: 5 })
    })
  }

  assert.deepEqual(await purgeExpired(db, 10, 'prod_'), { rooms: 1, operations: 1 })
  assert.equal(await production.read('expired'), undefined)
  assert.equal((await production.read('active')).expiresAt, 50)
  await production.transaction(async (tx) => {
    assert.equal(await tx.getOperation('expired-op'), undefined)
    assert.equal((await tx.getOperation('extend-op')).expiresAt, 50)
  })
  assert.equal((await trial.read('expired')).expiresAt, 5)
  await trial.transaction(async (tx) => {
    assert.equal((await tx.getOperation('expired-op')).expiresAt, 5)
    assert.equal((await tx.getOperation('extend-op')).expiresAt, 5)
  })
})
