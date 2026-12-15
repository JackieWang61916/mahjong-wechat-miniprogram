import { newMatchRecord, readMatchRecord, type MatchRecord } from '../core/matches'
import { showMessage } from './feedback'
import { tr } from './language'

export const MATCH_STORAGE_KEY = 'mcr-scoreboard-matches'
const TEST_MATCH_STORAGE_KEY = 'mcr-scoreboard-matches-test'
const NAV_COLLAPSED_KEY = 'mcr-bottom-nav-collapsed'
type StoredMatch = { id?: unknown }
let simulatorMatches: StoredMatch[] = []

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
    // In older WeChat runtimes uni-app can expose a proxy for an absent API.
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

function storedMatches(key: string | undefined): unknown[] {
  if (key === undefined) return simulatorMatches
  let saved: unknown
  try {
    saved = uni.getStorageSync(key)
  } catch {
    // Retry once, just as for an unexpected empty read.
    saved = undefined
  }
  if (saved == null || saved === '') saved = uni.getStorageSync(key)
  if (Array.isArray(saved)) return saved
  if ((saved == null || saved === '') && !uni.getStorageInfoSync?.()?.keys?.includes(key)) return []
  throw new Error('Invalid match storage')
}

// Same top-level acceptance rule as readMatchRecord, without reading any rounds.
function isStoredMatch(value: unknown): value is StoredMatch {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function reportReadError() {
  showMessage(tr('暂时无法读取历史对局，请重试', 'Could not read match history. Try again.'))
}

export function loadMatchCount(): number {
  try {
    let count = 0
    for (const value of storedMatches(matchStorageKey())) {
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
    storedMatches(matchStorageKey()).forEach((value, index) => {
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

function matchesForEdit(key: string | undefined): StoredMatch[] {
  const matches: StoredMatch[] = []
  storedMatches(key).forEach((value, index) => {
    if (!isStoredMatch(value)) return
    // Pin fallback IDs before filtering or inserting changes the original positions.
    matches.push(typeof value.id === 'string' && value.id ? value : { ...value, id: `legacy-${index}` })
  })
  return matches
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

function writeMatches(key: string | undefined, records: StoredMatch[], changedIndex?: number): void {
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
