import assert from 'node:assert/strict'
import test from 'node:test'
import { createPersonalBackupRepository } from '../cloudfunctions/mahjongRoom/personal-backup.cjs'
import { createCloudRepository, purgeExpired } from '../cloudfunctions/mahjongRoom/repository.cjs'
import { historyPage } from '../cloudfunctions/mahjongRoom/history.cjs'

function memoryDatabase() {
  const tables = new Map()
  const matches = (document, filter) => {
    if (typeof filter === 'function') return filter(document)
    return Object.entries(filter).every(([field, condition]) => {
      const value = field.split('.').reduce((object, key) => object?.[key], document)
      return typeof condition === 'function' ? condition(value) : value === condition
    })
  }

  const db = {
    updates: 0,
    RegExp: ({ regexp, options }) => {
      const pattern = new RegExp(regexp, options)
      return (names) => names.some((name) => pattern.test(name))
    },
    command: {
      and: (conditions) => (value) => conditions.every((condition) => matches(value, condition)),
      or: (conditions) => (value) => conditions.some((condition) => matches(value, condition)),
      gte: (value) => (field) => field >= value,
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
        const selected = () => [...rows].filter(([, document]) => matches(document, filter))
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
            db.updates++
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

const actor = { appId: 'app', openId: 'owner' }
function historyRow(index, kind) {
  const id = index.toString(16).padStart(32, '0')
  const match = {
    id, name: '测试', names: ['春', '夏', '秋', '冬'],
    createdAt: Date.UTC(2026, 11, 11, 16), startTime: 0, endTime: 1, records: [{ draw: true }],
  }
  return {
    ...owner, roomId: id, memberIds: ['owner', 'guest'], match, version: 1, backedUpAt: 123,
    sortKey: '0000000000000123' + (kind === 'archive' ? '-' : ':') + id,
  }
}

test('房间归档按游标翻页，移出前页不会跳过下一局，摘要不带盘分及身份', async () => {
  const { db } = memoryDatabase()
  const rooms = createCloudRepository(db)
  const rows = Array.from({ length: 42 }, (_, index) => historyRow(41 - index, 'archive'))
  for (const row of rows) await rooms.transaction((tx) => tx.setArchive(row.roomId, row))
  const list = async (cursor) => (await historyPage(db, '', { kind: 'archive', cursor }, actor)).data
  const first = await list()
  assert.equal(first.items.length, 20)
  const { records, id, ...fields } = rows[0].match
  assert.deepEqual(first.items[0], { roomId: id, status: 'finished', match: { ...fields, roundCount: records.length } })
  await rooms.transaction((tx) => tx.setArchiveHiddenFor(id, ['owner']))
  const second = await list(first.nextCursor)
  const third = await list(second.nextCursor)
  assert.deepEqual([...second.items, ...third.items].map((r) => r.roomId), rows.slice(20).map((r) => r.roomId))
  assert.equal(third.nextCursor, undefined)
  assert.equal((await list()).items[0].roomId, rows[1].roomId)
  const guest = await historyPage(db, '', { kind: 'archive' }, { ...actor, openId: 'guest' })
  assert.equal(guest.data.items[0].roomId, id)
  assert.equal((await historyPage(db, 'prod_', { kind: 'archive' }, actor)).data.items.length, 0)
})

test('历史查询按北京时间和姓名字面子串匹配，保护账户边界和原始对局', async () => {
  const { db } = memoryDatabase()
  const store = createPersonalBackupRepository(db, 'prod_')
  const rows = Array.from({ length: 20 }, (_, index) => historyRow(index, 'personal'))
  rows[0].match.names[0] = '小张.A+[B]（İ）'
  rows[1].match.createdAt--
  rows[2].match.startTime = rows[2].match.createdAt
  rows[2].match.createdAt = 0
  rows[3].match.endTime = rows[3].match.createdAt
  rows[3].match.createdAt = 0
  for (const row of rows) await store.transaction((tx) => tx.save(row.roomId, row))
  const list = (input, identity = actor) => historyPage(db, 'prod_', { kind: 'personal', ...input }, identity)
  assert.equal((await list({})).data.nextCursor, undefined)
  assert.equal((await list({ date: '2026-12-12' })).data.items.length, 19)
  assert.equal((await list({ date: '2026-12-11' })).data.items.length, 1)
  const { data } = await list({ date: '2026-12-12', player: ' 张.a+[b] ' })
  assert.deepEqual(data.items, [{ match: rows[0].match, version: 1, backedUpAt: 123 }])
  assert.equal((await list({ player: 'i' })).data.items.length, 1)
  assert.equal((await list({ player: '.*' })).data.items.length, 0)
  assert.equal((await list({ ownerOpenId: 'owner' }, { ...actor, openId: 'guest' })).data.items.length, 0)
  assert.equal((await list({}, { ...actor, appId: 'other' })).data.items.length, 0)
  assert.equal((await list({}, {})).code, 'FORBIDDEN')
  for (const input of [{ cursor: 'bad' }, { kind: 'unknown' }, { date: '2026-02-31' }, { player: {} }]) {
    assert.equal((await list(input)).code, 'INVALID')
  }
})

test('旧归档缺少对局时仍能扫描到下一页的有效记录', async () => {
  const { db } = memoryDatabase()
  const rooms = createCloudRepository(db)
  await rooms.transaction(async (tx) => {
    for (let i = 0; i <= 20; i++) {
      const row = historyRow(i, 'archive')
      if (i) row.match = null
      await tx.setArchive(row.roomId, row)
    }
  })
  const input = { kind: 'archive' }
  const first = await historyPage(db, '', input, actor)
  assert.deepEqual(first.data.items, [])
  assert.equal(first.data.nextCursor, historyRow(1, 'archive').sortKey)
  const next = await historyPage(db, '', { ...input, cursor: first.data.nextCursor }, actor)
  assert.deepEqual(next.data.items.map((row) => row.roomId), [historyRow(0, 'archive').roomId])
})

test('两千局中检索最后一局，个人备份和归档都在分页前按姓名过滤', async () => {
  const { db, tables } = memoryDatabase()
  for (const [kind, collection] of [['personal', 'personal_matches'], ['archive', 'room_archives']]) {
    const rows = new Map()
    tables.set(collection, rows)
    for (let i = 0; i < 2000; i++) {
      const row = historyRow(i, kind)
      if (i === 0) row.match.names[0] = '张三'
      rows.set(row.roomId, row)
    }
    const hit = await historyPage(db, '', { kind, player: '三' }, actor)
    assert.equal(hit.data.items.length, 1)
    assert.equal(hit.data.items[0].match.names[0], '张三')
    assert.equal(hit.data.nextCursor, undefined)
    const miss = await historyPage(db, '', { kind, player: '五' }, actor)
    assert.deepEqual(miss.data, { kind, items: [] })
  }
})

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

test('满批清理按续期时间合并更新，保留所有活跃房间的重试快照', async () => {
  const { db, tables } = memoryDatabase()
  const rooms = createCloudRepository(db)
  await rooms.transaction(async (tx) => {
    for (let i = 0; i < 50; i++) {
      const roomId = 'r' + i
      await tx.setRoom(roomId, { expiresAt: i < 30 ? 100 : 200 })
      await tx.setOperation('op' + i, { roomId, expiresAt: 5, snapshot: { version: i } })
    }
  })
  assert.deepEqual(await purgeExpired(db, 10), { rooms: 0, operations: 0 })
  assert.equal(db.updates, 2)
  for (let i = 0; i < 50; i++) {
    const op = tables.get('room_operations').get('op' + i)
    assert.equal(op.expiresAt, i < 30 ? 100 : 200)
    assert.equal(op.snapshot.version, i)
  }
})
