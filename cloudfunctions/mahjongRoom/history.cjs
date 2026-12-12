const PERSONAL_COLLECTION = 'personal_matches'
const ARCHIVE_COLLECTION = 'room_archives'
const PAGE_SIZE = 20
const PERSONAL_CURSOR = /^\d{16}:[a-f0-9]{32}$/
const ARCHIVE_CURSOR = /^\d{16}-[a-f0-9]{32}$/
const DAY_MS = 86400000

function archiveScope(db, appId, openId) {
  return { appId, memberIds: db.command.in([openId]), hiddenFor: db.command.nin([openId]) }
}

function describeBackup({ match, version, backedUpAt }) {
  return { match, version, backedUpAt }
}

function describeArchive({ roomId, match }) {
  const { name, names, createdAt, startTime, endTime, records } = match
  return {
    roomId, status: 'finished',
    match: { name, names, createdAt, startTime, endTime, roundCount: records.length },
  }
}

// Use only literal fragments with predictable case folding as a database prefilter.
// The full Unicode substring is checked in JS, including punctuation and dotted I.
function playerFragment(player) {
  const fragments = player.match(/[a-hjl-z0-9\u3400-\u9fff]+/g)
  return fragments?.sort((a, b) => b.length - a.length)[0]
}

function searchFilter(db, scope, start, player) {
  const cmd = db.command
  const fragment = playerFragment(player)
  if (fragment) scope['match.names'] = db.RegExp({ regexp: fragment, options: 'i' })
  if (start === undefined) return scope

  // Legacy games may only have a start or end time. Check precedence after the query.
  const candidates = ['createdAt', 'startTime', 'endTime'].map((field) => ({
    ['match.' + field]: cmd.and([cmd.gte(start), cmd.lt(start + DAY_MS)]),
  }))
  return cmd.and([scope, cmd.or(candidates)])
}

async function historyPage(db, prefix, input, actor) {
  if (!actor?.appId || !actor.openId) return { ok: false, code: 'FORBIDDEN', message: '当前微信身份不可用' }
  const { kind, cursor, date = '', player = '' } = input
  const archive = kind === 'archive'
  const cursorFormat = archive ? ARCHIVE_CURSOR : PERSONAL_CURSOR
  if ((!archive && kind !== 'personal') || typeof player !== 'string' || player.length > 400 ||
      typeof date !== 'string' || (cursor !== undefined && (typeof cursor !== 'string' || !cursorFormat.test(cursor)))) {
    return { ok: false, code: 'INVALID', message: '对局查询条件无效' }
  }

  let start
  if (date) {
    const utc = Date.parse(date + 'T00:00:00Z')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== date) {
      return { ok: false, code: 'INVALID', message: '对局日期无效' }
    }
    start = utc - 8 * 3600000
  }

  const scope = archive ? archiveScope(db, actor.appId, actor.openId) : { appId: actor.appId, ownerOpenId: actor.openId }
  if (cursor) scope.sortKey = db.command.lt(cursor)
  const needle = player.trim().toLowerCase()
  const fields = archive
    ? { roomId: true, match: true, sortKey: true }
    : { match: true, backedUpAt: true, version: true, sortKey: true }
  const { data: rows } = await db.collection(prefix + (archive ? ARCHIVE_COLLECTION : PERSONAL_COLLECTION))
    .where(searchFilter(db, scope, start, needle))
    .orderBy('sortKey', 'desc').limit(PAGE_SIZE + 1).field(fields).get()

  // Advance over scanned candidates even when none of them pass the exact predicate.
  const candidates = rows.slice(0, PAGE_SIZE)
  const items = []
  for (const row of candidates) {
    const { match } = row
    if (archive && !match) continue
    const time = match.createdAt || match.startTime || match.endTime
    if (start !== undefined && !(time > 0 && time >= start && time < start + DAY_MS)) continue
    if (needle && !match.names.some((name) => name.toLowerCase().includes(needle))) continue
    items.push(archive ? describeArchive(row) : describeBackup(row))
  }
  const data = { kind, items }
  if (rows.length > PAGE_SIZE) data.nextCursor = candidates[PAGE_SIZE - 1].sortKey
  return { ok: true, data }
}

module.exports = { historyPage, describeBackup, archiveScope, ARCHIVE_COLLECTION, PERSONAL_COLLECTION, PERSONAL_CURSOR, PAGE_SIZE }
