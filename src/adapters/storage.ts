import { newMatchRecord, readMatchRecord, type MatchRecord } from '../core/matches'

export const MATCH_STORAGE_KEY = 'mcr-scoreboard-matches'
const TEST_MATCH_STORAGE_KEY = 'mcr-scoreboard-matches-test'
const NAV_COLLAPSED_KEY = 'mcr-bottom-nav-collapsed'
type StoredMatch = { id?: unknown }
let simulatorMatches: StoredMatch[] = []

function matchStorageKey(): string | undefined {
  // #ifdef MP-WEIXIN
  if (isWechatSimulator()) return
  const account = uni.getAccountInfoSync?.()
  const envVersion = account?.miniProgram?.envVersion
  if (envVersion === 'develop' || envVersion === 'trial') return TEST_MATCH_STORAGE_KEY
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
  const saved: unknown = key === undefined ? simulatorMatches : uni.getStorageSync(key)
  return Array.isArray(saved) ? saved : []
}

// Same top-level acceptance rule as readMatchRecord, without reading any rounds.
function isStoredMatch(value: unknown): value is StoredMatch {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function loadMatchCount(): number {
  let count = 0
  for (const value of storedMatches(matchStorageKey())) {
    if (isStoredMatch(value)) count++
  }
  return count
}

export function loadMatches(): MatchRecord[] {
  const matches: MatchRecord[] = []
  storedMatches(matchStorageKey()).forEach((value, index) => {
    const record = readMatchRecord(value, `legacy-${index}`)
    if (record) matches.push(record)
  })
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

function writeMatches(key: string | undefined, records: StoredMatch[]): void {
  if (key === undefined) {
    // Simulator matches last only until the current app runtime is restarted.
    simulatorMatches = records
    return
  }
  uni.setStorageSync(key, records)
}

export function saveMatches(matches: MatchRecord[]): void {
  writeMatches(matchStorageKey(), JSON.parse(JSON.stringify(matches)))
}

export function createMatch(): MatchRecord {
  const match = emptyMatch()
  updateMatch(match)
  return match
}

export function updateMatch(match: MatchRecord): void {
  const key = matchStorageKey()
  const matches = matchesForEdit(key)
  const index = matches.findIndex((item) => item.id === match.id)
  const snapshot: MatchRecord = JSON.parse(JSON.stringify(match))
  if (index >= 0) matches[index] = snapshot
  else matches.unshift(snapshot)
  writeMatches(key, matches)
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
