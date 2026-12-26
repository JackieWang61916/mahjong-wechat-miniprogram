import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPersonalBackupRepository, createPersonalBackupService, isPersonalBackupAction } from '../cloudfunctions/mahjongRoom/personal-backup.cjs'
import rules from '../cloudfunctions/mahjongRoom/scoring/matches.js'

function fixture() {
  const items = new Map()
  let tail = Promise.resolve()
  let time = 1000
  const service = createPersonalBackupService({
    read: async (id) => items.get(id),
    list: async (appId, openId, cursor, limit) => [...items.values()]
      .filter((item) => item.appId === appId && item.ownerOpenId === openId && (!cursor || item.sortKey < cursor))
      .sort((left, right) => right.sortKey.localeCompare(left.sortKey))
      .slice(0, limit),
    transaction(callback) {
      const result = tail.then(async () => {
        const pending = new Map(items)
        const data = await callback({
          read: async (id) => pending.get(id),
          save: async (id, item) => pending.set(id, item),
          remove: async (id) => pending.delete(id),
        })
        items.clear()
        for (const [id, item] of pending) items.set(id, item)
        return data
      })
      tail = result.catch(() => {})
      return result
    },
  }, rules, () => time)
  function send(action, data, openId = 'account-a', appId = 'app-a') {
    return service({ action, ...data }, { appId, openId })
  }
  return { send, items, advanceClock: () => { time += 1 } }
}

const newMatch = (id = 'match-1') => ({
  id, name: '赛事对局', createdAt: 1, startTime: 0, endTime: 0,
  names: ['东', '南', '西', '北'], records: [],
})

test('个人备份只含已结算处罚，四项改动、零分停和和改判均可回读', async () => {
  const { send } = fixture()
  const penalty = { seat: 2, kind: 'wrongTile', changes: [10,10,-30,10] }
  const round = { ...rules.emptyRound(), fan: 8, winner: 0, discarder: 2, penalties: [penalty] }
  const match = { ...newMatch(), startTime: 2, records: [round], penaltyDraft: { index: 1, round } }
  const save = async (penalties, expectedVersion) => send('backupPersonal', {
    match: { ...match, records: [{ ...round, penalties }] }, expectedVersion,
  })
  const first = await save([penalty])
  assert.deepEqual(first.data.match.records,[round])
  assert.equal('penaltyDraft' in first.data.match,false)
  assert.equal((await save([{ ...penalty,seat:0 }],1)).code,'INVALID')
  assert.equal((await save([{ ...penalty,changes:[-30] }],1)).code,'INVALID')
  assert.equal((await save([{ ...penalty,kind:'underMin' }])).code,'CONFLICT')
  const changed = await save([{ ...penalty,changes:[0,0,0,0] }],1)
  const read = await send('getPersonal', { matchId: match.id })
  assert.deepEqual(read,changed)
  assert.equal(read.data.version,2)
  assert.deepEqual(read.data.match.records[0].penalties[0].changes,[0,0,0,0])
})

test('个人备份仅当前小程序身份可读取，重复发送相同内容不产生新记录', async () => {
  const { send, items } = fixture()
  const match = newMatch()
  const first = await send('backupPersonal', { match, ownerOpenId: 'account-b' })
  assert.deepEqual(first, { ok: true, data: { match, version: 1, backedUpAt: 1000 } })
  const stored = items.values().next().value
  stored.match = Object.fromEntries(Object.entries(stored.match).reverse())
  assert.deepEqual(await send('backupPersonal', { match }), first)
  assert.equal(items.size, 1)
  assert.deepEqual(await send('getPersonal', { matchId: match.id }, 'account-b'), { ok: true, data: null })
  assert.deepEqual(await send('getPersonal', { matchId: match.id }, 'account-a', 'other-app'), { ok: true, data: null })
  assert.equal((await send('listPersonal', {}, 'account-a', '')).code, 'FORBIDDEN')
  assert.deepEqual((await send('listPersonal', {})).data.items, [first.data])
})

test('替换个人备份需要确认版本，并发修改不会覆盖较新版本', async () => {
  const { send } = fixture()
  const match = newMatch()
  await send('backupPersonal', { match })
  assert.equal((await send('backupPersonal', { match: { ...match, name: '旧设备副本' } })).code, 'CONFLICT')
  const [left, right] = await Promise.all([
    send('backupPersonal', { match: { ...match, name: '第一份改动' }, expectedVersion: 1 }),
    send('backupPersonal', { match: { ...match, name: '第二份改动' }, expectedVersion: 1 }),
  ])
  assert.equal(left.ok, true)
  assert.equal(right.code, 'CONFLICT')
  assert.equal((await send('getPersonal', { matchId: match.id })).data.version, 2)
})

test('分页覆盖同一时刻的全部个人备份，拒绝无效对局', async () => {
  const { send } = fixture()
  assert.equal((await send('backupPersonal', { match: { ...newMatch(), records: [null] } })).code, 'INVALID')
  await Promise.all(Array.from({ length: 22 }, (_, index) => send('backupPersonal', { match: newMatch(`match-${index}`) })))
  const first = (await send('listPersonal', {})).data
  const second = (await send('listPersonal', { cursor: first.nextCursor })).data
  assert.equal(first.items.length, 20)
  assert.equal(second.items.length, 2)
  assert.equal(new Set([...first.items, ...second.items].map(({ match }) => match.id)).size, 22)
  assert.equal(second.nextCursor, undefined)
})

function backupRef(backup) {
  return { matchId: backup.match.id, expectedVersion: backup.version, backedUpAt: backup.backedUpAt }
}

test('个人备份重命名保留原始备份时间与盘分，拒绝越权或过期改名', async () => {
  const { send, advanceClock } = fixture()
  const match = {
    ...newMatch(),
    records: [{ adjustments: [0, 0, 0, 0], fan: 8, winner: 0, discarder: 1, draw: false, fanIds: [] }],
  }
  const { data: backup } = await send('backupPersonal', { match })
  const payload = { ...backupRef(backup), name: '  周日对局  ', match: { records: [] } }
  advanceClock()
  assert.equal((await send('renamePersonal', payload, 'account-b')).code, 'NOT_FOUND')
  assert.equal((await send('renamePersonal', payload, 'account-a', 'app-b')).code, 'NOT_FOUND')
  const expected = { match: { ...match, name: '周日对局' }, version: 2, backedUpAt: backup.backedUpAt }
  assert.deepEqual(await send('renamePersonal', payload), { ok: true, data: expected })
  assert.deepEqual(await send('renamePersonal', payload), { ok: true, data: expected })
  assert.equal((await send('renamePersonal', { ...payload, name: '旧设备名称' })).code, 'CONFLICT')
  assert.equal((await send('renamePersonal', { ...backupRef(expected), name: '   ' })).code, 'INVALID')
  assert.equal((await send('renamePersonal', { ...backupRef(expected), name: '名'.repeat(201) })).code, 'INVALID')
  assert.deepEqual((await send('getPersonal', { matchId: match.id })).data, expected)
})

test('批量删除个人备份按账号和小程序隔离，任一版本过期则全部保留', async () => {
  const { send } = fixture()
  const a = (await send('backupPersonal', { match: newMatch('match-a') })).data
  const b = (await send('backupPersonal', { match: newMatch('match-b') })).data
  const otherAccount = (await send('backupPersonal', { match: a.match }, 'account-b')).data
  const otherApp = (await send('backupPersonal', { match: a.match }, 'account-a', 'app-b')).data
  const renamed = (await send('renamePersonal', { ...backupRef(b), name: '新名称' })).data
  const original = { items: [backupRef(a), backupRef(b)] }
  assert.equal((await send('deletePersonal', original)).code, 'CONFLICT')
  assert.equal((await send('listPersonal', {})).data.items.length, 2)
  assert.equal((await send('deletePersonal', { items: [] })).code, 'INVALID')
  assert.equal((await send('deletePersonal', { items: [backupRef(a), backupRef(a)] })).code, 'INVALID')
  const tooMany = Array.from({ length: 21 }, (_, index) => ({ ...backupRef(a), matchId: `match-${index}` }))
  assert.equal((await send('deletePersonal', { items: tooMany })).code, 'INVALID')
  const payload = { items: [backupRef(a), backupRef(renamed)], ownerOpenId: 'account-b', appId: 'app-b' }
  assert.deepEqual(await send('deletePersonal', payload), { ok: true, data: { deleted: 2 } })
  assert.deepEqual(await send('deletePersonal', payload), { ok: true, data: { deleted: 0 } })
  assert.deepEqual((await send('listPersonal', {})).data.items, [])
  assert.deepEqual((await send('listPersonal', {}, 'account-b')).data.items, [otherAccount])
  assert.deepEqual((await send('listPersonal', {}, 'account-a', 'app-b')).data.items, [otherApp])
})

test('删除后重新备份的同版本对局受原备份时间保护', async () => {
  const { send, advanceClock } = fixture()
  const match = newMatch()
  const original = (await send('backupPersonal', { match })).data
  const ref = backupRef(original)
  await send('deletePersonal', { items: [ref] })
  advanceClock()
  const recreated = (await send('backupPersonal', { match })).data
  assert.equal(recreated.version, original.version)
  assert.equal((await send('deletePersonal', { items: [ref] })).code, 'CONFLICT')
  assert.equal((await send('renamePersonal', { ...ref, name: '过期名称' })).code, 'CONFLICT')
  assert.deepEqual((await send('getPersonal', { matchId: match.id })).data, recreated)
})

test('个人备份写入保留环境集合前缀并使用事务文档操作', async () => {
  const items = new Map()
  const collections = []
  let revisionReads = 0
  const tx = {
    collection(name) {
      collections.push(name)
      return {
        doc(id) {
          return {
            field(fields) {
              assert.deepEqual(fields, { appId: true, ownerOpenId: true, version: true, backedUpAt: true })
              revisionReads++
              return this
            },
            async get() {
              return { data: items.has(id) ? { ...items.get(id), _id: id } : null }
            },
            async set({ data }) {
              assert.equal(Object.hasOwn(data, '_id'), false)
              items.set(id, data)
            },
            async remove() {
              items.delete(id)
            },
          }
        },
      }
    },
  }
  const repository = createPersonalBackupRepository({ runTransaction: (callback) => callback(tx) }, 'prod_')
  const service = createPersonalBackupService(repository, rules, () => 1000)
  const actor = { appId: 'app-a', openId: 'account-a' }
  const original = await service({ action: 'backupPersonal', match: newMatch() }, actor)
  assert.equal(isPersonalBackupAction('renamePersonal'), true)
  const renamed = await service({ action: 'renamePersonal', ...backupRef(original.data), name: '新名称' }, actor)
  assert.equal(renamed.ok, true)
  assert.equal(isPersonalBackupAction('deletePersonal'), true)
  assert.deepEqual(await service({ action: 'deletePersonal', items: [backupRef(renamed.data)] }, actor), { ok: true, data: { deleted: 1 } })
  assert.deepEqual([...new Set(collections)], ['prod_personal_matches'])
  assert.equal(revisionReads, 1)
  assert.equal(items.size, 0)
})

test('满批删除在最后一条发生冲突时保留整批，重试时跳过已删除项', async () => {
  const { send, items } = fixture()
  const refs = []
  for (let i = 0; i < 20; i++) {
    const saved = await send('backupPersonal', { match: newMatch('batch-' + i) })
    refs.push(backupRef(saved.data))
  }
  const latest = await send('renamePersonal', { ...refs[19], name: '新版本' })
  assert.equal((await send('deletePersonal', { items: refs })).code, 'CONFLICT')
  assert.equal(items.size, 20)
  refs[19] = backupRef(latest.data)
  await send('deletePersonal', { items: [refs[0]] })
  assert.deepEqual(await send('deletePersonal', { items: refs }), { ok: true, data: { deleted: 19 } })
  assert.equal(items.size, 0)
})
