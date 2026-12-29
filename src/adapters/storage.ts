import { newMatchRecord, readMatchRecord, type MatchRecord } from '../core/matches'
import { showMessage } from './feedback'
import { tr } from './language'

export const MATCH_STORAGE_KEY = 'mcr-scoreboard-matches'
const TEST_MATCH_STORAGE_KEY = 'mcr-scoreboard-matches-test'
const NAV_COLLAPSED_KEY = 'mcr-bottom-nav-collapsed'
const MATCH_INDEX_SUFFIX = '-index-v2'
const MATCH_RECORD_SUFFIX = '-record-v2:'

type StoredMatch = { id?: unknown }
type StoredIndex = { version: 2; ids: string[]; checksum: string }
type MatchStorageLayout = { indexKey: string; recordKey: (id: string) => string }
let simulatorMatches: StoredMatch[] = []

function indexChecksum(ids: string[]): string {
  let hash = 2166136261
  for (const char of ids.join('\0')) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function matchStorageLayout(key: string): MatchStorageLayout {
  return {
    indexKey: `${key}${MATCH_INDEX_SUFFIX}`,
    recordKey: (id) => `${key}${MATCH_RECORD_SUFFIX}${encodeURIComponent(id)}`,
  }
}

function matchStorageKey(): string | undefined {
  // #ifdef MP-WEIXIN
  if (isWechatSimulator()) return
  if (typeof uni.getAccountInfoSync === 'function') {
    const version = uni.getAccountInfoSync()?.miniProgram?.envVersion
    if (version === 'develop' || version === 'trial') return TEST_MATCH_STORAGE_KEY
    if (version !== 'release') throw new Error('Unknown Mini Program version')
  }
  // #endif
  return MATCH_STORAGE_KEY
}

export function isWechatSimulator(): boolean {
  // #ifdef MP-WEIXIN
  try {
    return uni.getDeviceInfo?.()?.platform === 'devtools'
  } catch {
    try {
      return uni.getSystemInfoSync?.()?.platform === 'devtools'
    } catch {
      return false
    }
  }
  // #endif
  return false
}

export function emptyMatch(now = Date.now()): MatchRecord {
  const id = `${now}-${Math.random().toString(36).slice(2, 8)}`
  return newMatchRecord(id, now)
}

function readStorageValue(key: string): unknown {
  let saved: unknown
  try {
    saved = uni.getStorageSync(key)
  } catch {
    saved = undefined
  }
  if (saved == null || saved === '') saved = uni.getStorageSync(key)
  return saved
}

function storedMatches(key: string | undefined): unknown[] {
  if (key === undefined) return simulatorMatches
  const saved = readStorageValue(key)
  if (Array.isArray(saved)) return saved
  if ((saved == null || saved === '') && !uni.getStorageInfoSync?.()?.keys?.includes(key)) return []
  throw new Error('Invalid match storage')
}

function independentStorageAvailable(key: string | undefined): key is string {
  // Older runtimes and the simulator fall back to the legacy array format.
  if (key === undefined || typeof uni.getStorageInfoSync !== 'function') return false
  const { indexKey } = matchStorageLayout(key)
  if (hasStorageKey(key) || hasStorageKey(indexKey)) return true
  // A legacy array returned without a matching storage-info key belongs to a
  // compatibility bridge. Keep using that array instead of migrating blindly.
  const legacy = readStorageValue(key)
  return legacy == null || legacy === ''
}

function hasStorageKey(key: string): boolean {
  try {
    return uni.getStorageInfoSync?.()?.keys?.includes(key) === true
  } catch {
    return false
  }
}

function readIndependentIndex(key: string | undefined): string[] | undefined {
  if (key === undefined || typeof uni.getStorageInfoSync !== 'function') return
  const { indexKey } = matchStorageLayout(key)
  const saved = readStorageValue(indexKey)
  if (Array.isArray(saved) && saved.every(id => typeof id === 'string' && id.length > 0)
    && new Set(saved).size === saved.length) return [...saved]
  if (isStoredIndex(saved) && saved.checksum === indexChecksum(saved.ids)
    && new Set(saved.ids).size === saved.ids.length) return [...saved.ids]

  // 只在索引异常时枚举本环境的独立键。迁移未提交前，旧数组仍是完整来源。
  const { keys } = uni.getStorageInfoSync()
  if (keys.includes(key)) return
  const rebuilt = rebuildIndependentIndex(key, keys)
  if (rebuilt.length) {
    try {
      writeIndependentIndex(key, rebuilt)
    } catch {
      // 即使空间不足，仍能用恢复出的列表查看本机对局。下次访问再尝试持久化。
    }
    return rebuilt
  }
  if (keys.includes(indexKey)) throw new Error('Invalid match index')
}

function rebuildIndependentIndex(key: string, keys: string[]): string[] {
  const prefix = `${key}${MATCH_RECORD_SUFFIX}`
  const records: Array<{ id: string; createdAt: number }> = []
  for (const recordKey of keys) {
    if (!recordKey.startsWith(prefix)) continue
    let id: string
    try {
      id = decodeURIComponent(recordKey.slice(prefix.length))
    } catch {
      continue
    }
    if (!id || prefix + encodeURIComponent(id) !== recordKey) continue
    let createdAt = 0
    try {
      createdAt = readIndependentRecord(key, id).createdAt
    } catch {
      // 暂时读不到内容的键也保留，避免一次异常令它永久失去索引。
    }
    records.push({ id, createdAt })
  }
  return records.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)).map(({ id }) => id)
}

function readIndependentRecord(key: string, id: string): MatchRecord {
  const value = readStorageValue(matchStorageLayout(key).recordKey(id))
  if (!isStoredMatch(value) || value.id !== id) throw new Error('Missing or mismatched match record')
  const match = readMatchRecord(value, id)
  if (!match) throw new Error('Invalid match record')
  return match
}

// Same top-level acceptance rule as readMatchRecord, without reading any rounds.
function isStoredMatch(value: unknown): value is StoredMatch {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStoredIndex(value: unknown): value is StoredIndex {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && (value as { version?: unknown }).version === 2
    && Array.isArray((value as { ids?: unknown }).ids)
    && (value as { ids: unknown[] }).ids.every((id) => typeof id === 'string' && id.length > 0)
    && typeof (value as { checksum?: unknown }).checksum === 'string'
}

// The native storage bridge may reorder object keys when decoding JSON.
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]))
  }
  if (!isStoredMatch(a) || !isStoredMatch(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) =>
    Object.prototype.hasOwnProperty.call(b, key) && sameValue(Reflect.get(a, key), Reflect.get(b, key)))
}

function writeIndependentRecord(key: string, record: StoredMatch): void {
  if (typeof record.id !== 'string' || !record.id) throw new Error('Missing match ID')
  const recordKey = matchStorageLayout(key).recordKey(record.id)
  uni.setStorageSync(recordKey, record)
  if (!sameValue(readStorageValue(recordKey), record)) throw new Error('Match write was not confirmed')
}

function writeIndependentIndex(key: string, ids: string[]): void {
  const { indexKey } = matchStorageLayout(key)
  uni.setStorageSync(indexKey, { version: 2, ids, checksum: indexChecksum(ids) })
  const saved = readStorageValue(indexKey)
  if (!isStoredIndex(saved)
      || saved.ids.length !== ids.length || saved.ids.some((id: unknown, index: number) => id !== ids[index])
      || saved.checksum !== indexChecksum(ids)) {
    throw new Error('Match index write was not confirmed')
  }
}

function removeIndependentRecord(key: string, id: string): void {
  const target = matchStorageLayout(key).recordKey(id)
  uni.removeStorageSync(target)
  if (uni.getStorageInfoSync().keys.includes(target)) throw new Error('Match deletion was not confirmed')
}

function legacyRecords(key: string | undefined): StoredMatch[] {
  const values = storedMatches(key)
  // 先保留所有真实编号，再给缺号、重号的旧局分配稳定编号，避免迁移时覆盖另一局。
  const reserved = new Set(values.filter(isStoredMatch).map(row => row.id))
  const used = new Set<string>()
  const matches: StoredMatch[] = []
  values.forEach((value, index) => {
    if (!isStoredMatch(value)) return
    if (typeof value.id === 'string' && value.id && !used.has(value.id)) {
      used.add(value.id)
      matches.push(value)
      return
    }
    let id = `legacy-${index}`
    let suffix = 0
    while (reserved.has(id) || used.has(id)) id = `legacy-${index}-${++suffix}`
    used.add(id)
    matches.push({ ...value, id })
  })
  if (!key || !uni.getStorageInfoSync) return matches
  const { keys } = uni.getStorageInfoSync()
  if (!keys.includes(key)) return matches

  // 中断的迁移可能同时留下旧数组和部分单局键。相同内容复用原键，
  // 若独立记录已有新比分，则给旧副本稳定编号。再次中断时仍能认出该副本。
  const independent = new Map<string, StoredMatch>()
  const { recordKey } = matchStorageLayout(key)
  for (const id of rebuildIndependentIndex(key, keys)) {
    const raw = readStorageValue(recordKey(id))
    if (!isStoredMatch(raw) || raw.id !== id) throw new Error('Invalid migration record')
    independent.set(id, raw)
  }
  if (!independent.size) return matches
  for (const [index, row] of matches.entries()) {
    let id = String(row.id)
    if (independent.has(id) && !sameValue(independent.get(id), row)) {
      let suffix = 0
      do {
        id = `legacy-copy-${index}-${++suffix}`
      } while (used.has(id) || (independent.has(id) && !sameValue(independent.get(id), { ...row, id })))
      used.add(id)
      matches[index] = { ...row, id }
    }
    independent.delete(id)
  }
  return [...independent.values(), ...matches]
}

function migrateLegacy(key: string, records: StoredMatch[]): string[] {
  const ids = records.map((record) => String(record.id))
  const { recordKey } = matchStorageLayout(key)
  const present = new Set(uni.getStorageInfoSync().keys)
  records.forEach((record, index) => {
    const target = recordKey(ids[index])
    if (!present.has(target)) writeIndependentRecord(key, record)
    else if (!sameValue(readStorageValue(target), record)) throw new Error('Match changed during migration')
  })
  // The index is the commit point. The legacy array stays in place if any
  // record or index write fails, so the next attempt can safely retry.
  writeIndependentIndex(key, ids)
  if (typeof uni.removeStorageSync === 'function') uni.removeStorageSync(key)
  return ids
}

type EditableHistory = { key: string; ids: string[] } | { key: string | undefined; records: StoredMatch[] }

function historyForEdit(key: string | undefined): EditableHistory {
  const ids = readIndependentIndex(key)
  if (key && ids) return { key, ids }
  const records = legacyRecords(key)
  if (!independentStorageAvailable(key)) return { key, records }
  if (!records.length && !hasStorageKey(key)) return { key, ids: [] }
  return { key, ids: migrateLegacy(key, records) }
}

function reportReadError() {
  showMessage(tr('暂时无法读取历史对局，请重试', 'Could not read match history. Try again.'))
}

const warnedAboutSpace = new Set<string>()

// 仅在首页读取存档数量时检查，录分时不枚举所有键，也不弹出容量提示。
function homeStorageKeys(key: string | undefined) {
  if (!key) return
  try {
    const info = uni.getStorageInfoSync?.()
    if (!info) return
    if (info.limitSize > 0 && info.currentSize >= 0) {
      if (info.currentSize < info.limitSize * 0.9) warnedAboutSpace.delete(key)
      else if (!warnedAboutSpace.has(key)) {
        warnedAboutSpace.add(key)
        showMessage(tr('本机存储空间将满，请及时备份对局', 'Storage almost full. Back up your matches.'))
      }
    }
    return new Set(info.keys)
  } catch {
    // 容量查询失败不影响已有索引的读取。
  }
}

export function loadMatchCount(): number {
  try {
    const key = matchStorageKey()
    const ids = readIndependentIndex(key)
    const present = homeStorageKeys(key)
    if (key && ids) {
      if (!present) return ids.length
      const { recordKey } = matchStorageLayout(key)
      return ids.filter(id => present.has(recordKey(id))).length
    }
    if (key && present?.has(key) && [...present].some(k => k.startsWith(key + MATCH_RECORD_SUFFIX))) {
      return legacyRecords(key).length
    }
    let count = 0
    for (const value of storedMatches(key)) {
      if (isStoredMatch(value)) count++
    }
    return count
  } catch {
    reportReadError()
    return 0
  }
}

export function loadMatchById(id: string): MatchRecord | undefined {
  if (!id) return
  try {
    const key = matchStorageKey()
    const ids = readIndependentIndex(key)
    if (key && ids) {
      if (!ids.includes(id)) return
      return readIndependentRecord(key, id)
    }
    const record = legacyRecords(key).find(item => item.id === id)
    return readMatchRecord(record, id)
  } catch {
    // 计分页找不到记录时按原流程回到首页提示，不能凭空创建一局。
    return
  }
}

// 逐局解析，进入计分页时可在找到第一局进行中的记录后停止读取。
function visitMatches(visit: (match: MatchRecord) => boolean, strict = false) {
  const key = matchStorageKey()
  const ids = readIndependentIndex(key)
  const legacy = ids ? [] : legacyRecords(key)
  let incomplete = false
  let readable = false
  for (let i = 0; i < (ids ?? legacy).length; i++) {
    let record: MatchRecord | undefined
    try {
      record = key && ids ? readIndependentRecord(key, ids[i]) : readMatchRecord(legacy[i], `legacy-${i}`)
    } catch (error) {
      if (strict) throw error
      incomplete = true
      continue
    }
    if (!record) continue
    readable = true
    if (visit(record)) break
  }
  if (incomplete && !readable) throw new Error('Match history unavailable')
  if (incomplete) showMessage(tr('部分对局暂时无法读取，已保留原存档', 'Some matches are unreadable. Original data kept.'))
}

export function resumableMatchId(): string | undefined {
  let first: string | undefined
  let unfinished: string | undefined
  let active: string | undefined
  visitMatches(match => {
    first ??= match.id
    if (!match.endTime) {
      unfinished ??= match.id
      if (match.startTime > 0) active = match.id
    }
    return !!active
  })
  return active ?? unfinished ?? first
}

export function loadMatches(options?: { strict: boolean }): MatchRecord[] {
  const matches: MatchRecord[] = []
  try {
    visitMatches(match => {
      matches.push(match)
      return false
    }, options?.strict)
  } catch (error) {
    // Only the two local display pages can safely handle an empty result.
    // A restore or a new match must never assume a failed read means no history.
    if (options?.strict || typeof getCurrentPages !== 'function') throw error
    const stack = getCurrentPages()
    const route = stack[stack.length - 1]?.route
    if (route === 'pages/scoreboard/index') return []
    if (route !== 'pages/history/index') throw error
    reportReadError()
    return []
  }
  return matches
}

function writeArray(key: string | undefined, records: StoredMatch[], changedIndex?: number): void {
  if (key === undefined) {
    // Simulator matches last only until the current app runtime is restarted.
    simulatorMatches = records
    return
  }
  uni.setStorageSync(key, records)
  // Check just the affected record, without re-parsing every hand of every match.
  const saved = storedMatches(key)
  if (saved.length !== records.length ||
      (changedIndex !== undefined && !sameValue(saved[changedIndex], records[changedIndex]))) {
    throw new Error('Match write was not confirmed')
  }
}

export function saveMatches(matches: MatchRecord[]): void {
  const records: MatchRecord[] = JSON.parse(JSON.stringify(matches))
  const ids = records.map(row => row.id)
  const keep = new Set(ids)
  if (keep.size !== ids.length || ids.some(id => !id)) throw new Error('Invalid match IDs')
  const history = historyForEdit(matchStorageKey())
  if ('records' in history) return writeArray(history.key, records)
  const previous = new Set(history.ids)
  const { recordKey } = matchStorageLayout(history.key)
  const present = new Set(uni.getStorageInfoSync().keys)
  const changes = records.filter(record => {
    if (previous.has(record.id)) return !sameValue(readIndependentRecord(history.key, record.id), record)
    if (present.has(recordKey(record.id))) throw new Error('Unindexed match ID')
    return true
  })
  changes.forEach(record => writeIndependentRecord(history.key, record))
  if (!sameValue(ids, history.ids)) writeIndependentIndex(history.key, ids)
  for (const id of history.ids) {
    if (!keep.has(id)) removeIndependentRecord(history.key, id)
  }
}

export function createMatch(): MatchRecord {
  return prepareNewMatch().match
}

export interface MatchLaunch {
  key: string | undefined
  match: MatchRecord
}

export function prepareNewMatch(retry?: MatchLaunch): MatchLaunch {
  const key = matchStorageKey()
  if (retry && retry.key === key && sameValue(loadMatchById(retry.match.id), retry.match)) return retry
  const match = emptyMatch()
  putMatch(historyForEdit(key), match, true)
  // Keep the simulator's saved copy independent from the returned editable object.
  return { key, match: { ...match, names: [...match.names], records: [] } }
}

export function updateMatch(match: MatchRecord): void {
  if (!match.id) throw new Error('Missing match ID')
  const snapshot: MatchRecord = JSON.parse(JSON.stringify(match))
  putMatch(historyForEdit(matchStorageKey()), snapshot, false)
}

function putMatch(history: EditableHistory, snapshot: MatchRecord, create: boolean) {
  const { id } = snapshot
  if ('ids' in history) {
    const { key, ids } = history
    if (ids.includes(id)) {
      if (create) throw new Error('Duplicate match ID')
      // 已有对局只改自己的记录。先核对目标，写后读回确认，不重写索引。
      readIndependentRecord(key, id)
      writeIndependentRecord(key, snapshot)
      return
    }
    const { recordKey, indexKey } = matchStorageLayout(key)
    const target = recordKey(id)
    if (uni.getStorageInfoSync().keys.includes(target)) throw new Error('Unindexed match ID')
    try {
      writeIndependentRecord(key, snapshot)
      writeIndependentIndex(key, [id, ...ids])
    } catch (error) {
      // 索引可能已经落盘而读回超时。只有确定尚未提交，且本次临时记录没变，才移除它。
      const saved = readStorageValue(indexKey)
      const current = isStoredIndex(saved) ? saved.ids : saved
      const uncommitted = Array.isArray(current) ? !current.includes(id) : !uni.getStorageInfoSync().keys.includes(indexKey)
      if (uncommitted && sameValue(readStorageValue(target), snapshot)) {
        uni.removeStorageSync?.(target)
      }
      throw error
    }
    return
  }
  const { key, records } = history
  const index = records.findIndex(item => item.id === id)
  if (create && index >= 0) throw new Error('Duplicate match ID')
  if (index >= 0) records[index] = snapshot
  else records.unshift(snapshot)
  writeArray(key, records, Math.max(index, 0))
}

export function discardUnopenedMatch({ key, match }: MatchLaunch): void {
  if (key !== matchStorageKey()) return
  const history = historyForEdit(key)
  // A late navigation failure must never erase a game that has since been edited.
  const firstId = 'ids' in history ? history.ids[0] : history.records[0]?.id
  if (firstId !== match.id || !sameValue(loadMatchById(match.id), match)) return
  removeMatch(history, match.id)
}

export function deleteMatch(id: string, expected?: MatchRecord): boolean {
  // 弹窗期间用户可能已切页或更改对局，须核对当前内容。
  if (expected && !sameValue(loadMatchById(id), expected)) return false
  removeMatch(historyForEdit(matchStorageKey()), id)
  return true
}

function removeMatch(history: EditableHistory, id: string) {
  if ('records' in history) return writeArray(history.key, history.records.filter(row => row.id !== id))
  const { key, ids } = history
  if (!ids.includes(id)) return
  writeIndependentIndex(key, ids.filter(item => item !== id))
  try {
    removeIndependentRecord(key, id)
  } catch (error) {
    if (hasStorageKey(matchStorageLayout(key).recordKey(id))) writeIndependentIndex(key, ids)
    throw error
  }
}

export function loadNavCollapsed(): boolean {
  try {
    return uni.getStorageSync(NAV_COLLAPSED_KEY) === true
  } catch {
    return false
  }
}

export function saveNavCollapsed(value: boolean): void {
  uni.setStorageSync(NAV_COLLAPSED_KEY, value)
}
