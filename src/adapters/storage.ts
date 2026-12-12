import { newMatchRecord, readMatchRecord, type MatchRecord } from '../core/matches'

export const MATCH_STORAGE_KEY = 'mcr-scoreboard-matches'
const TEST_MATCH_STORAGE_KEY = 'mcr-scoreboard-matches-test'
const NAV_COLLAPSED_KEY = 'mcr-bottom-nav-collapsed'
let simulatorMatches: MatchRecord[] = []

function matchStorageKey(): string {
  // #ifdef MP-WEIXIN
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

export function loadMatches(): MatchRecord[] {
  const saved: unknown = isWechatSimulator() ? simulatorMatches : uni.getStorageSync(matchStorageKey())
  if (!Array.isArray(saved)) return []
  const matches: MatchRecord[] = []
  saved.forEach((value, index) => {
    const record = readMatchRecord(value, `legacy-${index}`)
    if (record) matches.push(record)
  })
  return matches
}

export function saveMatches(matches: MatchRecord[]): void {
  const records: MatchRecord[] = JSON.parse(JSON.stringify(matches))
  if (isWechatSimulator()) {
    // Simulator matches last only until the current app runtime is restarted.
    simulatorMatches = records
    return
  }
  uni.setStorageSync(matchStorageKey(), records)
}

export function createMatch(): MatchRecord {
  const match = emptyMatch()
  updateMatch(match)
  return match
}

export function updateMatch(match: MatchRecord): void {
  const matches = loadMatches()
  const index = matches.findIndex((item) => item.id === match.id)
  if (index >= 0) matches[index] = match
  else matches.unshift(match)
  saveMatches(matches)
}

export function deleteMatch(id: string): void {
  saveMatches(loadMatches().filter((match) => match.id !== id))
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
