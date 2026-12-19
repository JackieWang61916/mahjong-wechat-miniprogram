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
  if (!independentStorageAvailable(key)) return
  const { indexKey } = matchStorageLayout(key)
  const saved = readStorageValue(indexKey)
  if (saved == null || saved === '') return
  if (Array.isArray(saved) && saved.every((id) => typeof id === 'string' && id.length > 0)) {
    if (new Set(saved).size !== saved.length) throw new Error('Invalid match index')
    return [...saved]
  }
  if (isStoredIndex(saved)) {
    const ids = [...saved.ids]
    if (new Set(ids).size !== ids.length) throw new Error('Invalid match index')
    if (saved.checksum === indexChecksum(ids)) return ids
    const rebuilt = rebuildIndependentIndex(key)
    if (rebuilt) {
      writeIndependentIndex(key, rebuilt)
      return rebuilt
    }
    throw new Error('Corrupt match index')
  }
  // Some test doubles return the legacy value for every key. Treat that as an
  // absent index when the index key itself is not registered.
  if (!hasStorageKey(indexKey)) return
  throw new Error('Invalid match index')
}

function rebuildIndependentIndex(key: string): string[] | undefined {
  const prefix = `${key}${MATCH_RECORD_SUFFIX}`
  let keys: string[] = []
  try {
    keys = (uni.getStorageInfoSync?.()?.keys ?? []).filter((item) => item.startsWith(prefix))
  } catch {
    return
  }
  const records: Array<{ id: string; value: StoredMatch }> = []
  for (const recordKey of keys) {
    const id = decodeURIComponent(recordKey.slice(prefix.length))
    const value = readStorageValue(recordKey)
    if (!isStoredMatch(value)) return
    records.push({ id, value })
  }
  return records
    .sort((left, right) => Number((right.value as { createdAt?: unknown }).createdAt ?? 0)
      - Number((left.value as { createdAt?: unknown }).createdAt ?? 0)
      || left.id.localeCompare(right.id))
    .map(({ id }) => id)
}

function readIndependentRecords(key: string, ids: string[]): StoredMatch[] {
  const { recordKey } = matchStorageLayout(key)
  return ids.map((id) => {
    const value = readStorageValue(recordKey(id))
    if (!isStoredMatch(value)) throw new Error('Missing match record')
    return value
  })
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
  if (typeof uni.removeStorageSync === 'function') uni.removeStorageSync(matchStorageLayout(key).recordKey(id))
}

function legacyMatchesForEdit(key: string | undefined): StoredMatch[] {
  const matches: StoredMatch[] = []
  storedMatches(key).forEach((value, index) => {
    if (!isStoredMatch(value)) return
    // Pin fallback IDs before filtering or inserting changes the original positions.
    matches.push(typeof value.id === 'string' && value.id ? value : { ...value, id: `legacy-${index}` })
  })
  return matches
}

function migrateLegacy(key: string, records: StoredMatch[]): StoredMatch[] {
  const ids = records.map((record) => String(record.id))
  records.forEach((record) => writeIndependentRecord(key, record))
  // The index is the commit point. The legacy array stays in place if any
  // record or index write fails, so the next attempt can safely retry.
  writeIndependentIndex(key, ids)
  if (typeof uni.removeStorageSync === 'function') uni.removeStorageSync(key)
  return records
}

function matchesForEdit(key: string | undefined): StoredMatch[] {
  if (!independentStorageAvailable(key)) return legacyMatchesForEdit(key)
  const ids = readIndependentIndex(key)
  if (ids) return readIndependentRecords(key, ids)
  return migrateLegacy(key, legacyMatchesForEdit(key))
}

function reportReadError() {
  showMessage(tr('暂时无法读取历史对局，请重试', 'Could not read match history. Try again.'))
}

export function loadMatchCount(): number {
  try {
    const key = matchStorageKey()
    const ids = readIndependentIndex(key)
    if (ids) return ids.length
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

export function loadMatches(options?: { strict: boolean }): MatchRecord[] {
  const matches: MatchRecord[] = []
  try {
    const key = matchStorageKey()
    const ids = readIndependentIndex(key)
    const values = ids ? readIndependentRecords(key as string, ids) : storedMatches(key)
    values.forEach((value, index) => {
      const record = readMatchRecord(value, `legacy-${index}`)
      if (record) matches.push(record)
    })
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

function writeMatches(key: string | undefined, records: StoredMatch[], changedIndex?: number): void {
  if (key === undefined) {
    // Simulator matches last only until the current app runtime is restarted.
    simulatorMatches = records
    return
  }
  if (independentStorageAvailable(key)) {
    const previous = matchesForEdit(key)
    const previousIds = previous.map((record) => String(record.id))
    const ids = records.map((record) => {
      if (typeof record.id !== 'string' || !record.id) throw new Error('Missing match ID')
      return record.id
    })
    const removedIds = previousIds.filter((id) => !ids.includes(id))
    const changedRecord = changedIndex !== undefined ? records[changedIndex] : undefined
    const addedIds = ids.filter((id) => !previousIds.includes(id))
    const recordsToWrite = changedRecord && (addedIds.length > 0 || removedIds.length === 0)
      ? [changedRecord]
      : changedIndex === undefined && removedIds.length > 0 && addedIds.length === 0 ? [] : records
    recordsToWrite.forEach((record) => writeIndependentRecord(key, record))
    writeIndependentIndex(key, ids)
    removedIds.forEach((id) => removeIndependentRecord(key, id))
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
  writeMatches(matchStorageKey(), JSON.parse(JSON.stringify(matches)))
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
  const matches = matchesForEdit(key)
  if (retry && retry.key === key) {
    const previous = matches.find((item) => item.id === retry.match.id)
    if (sameValue(previous, retry.match)) return retry
  }
  const match = emptyMatch()
  matches.unshift(match)
  writeMatches(key, matches, 0)
  // Keep the simulator's saved copy independent from the returned editable object.
  return { key, match: { ...match, names: [...match.names], records: [] } }
}

export function updateMatch(match: MatchRecord): void {
  if (!match.id) throw new Error('Missing match ID')
  const key = matchStorageKey()
  const matches = matchesForEdit(key)
  const index = matches.findIndex((item) => item.id === match.id)
  const snapshot: MatchRecord = JSON.parse(JSON.stringify(match))
  if (index >= 0) matches[index] = snapshot
  else matches.unshift(snapshot)
  writeMatches(key, matches, index >= 0 ? index : 0)
}

export function discardUnopenedMatch({ key, match }: MatchLaunch): void {
  if (key !== matchStorageKey()) return
  const matches = matchesForEdit(key)
  // A late navigation failure must never erase a game that has since been edited.
  if (matches[0]?.id !== match.id || !sameValue(matches[0], match)) return
  writeMatches(key, matches.slice(1))
}

export function deleteMatch(id: string): void {
  const key = matchStorageKey()
  writeMatches(key, matchesForEdit(key).filter((match) => match.id !== id))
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
