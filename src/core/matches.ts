import { FAN_OPTIONS } from './fans'
import { MINIMUM_FAN, validateFanSelection } from './fan-validation'
import { penaltyFields, penaltyTotals, type RoundPenalty } from './penalties'
export { penaltyFields } from './penalties'
export { FAN_OPTIONS, FAN_GROUPS } from './fans'

export const WINDS = ['东', '南', '西', '北']
const RANKS = ['一', '二', '三', '四']
export const playerIndexes = [0, 1, 2, 3]
export const ROUND_COUNT = 16
export const MIN_FAN = MINIMUM_FAN
export const roundLabels = Array.from({ length: ROUND_COUNT }, (_, index) =>
  `${WINDS[Math.floor(index / 4)]}风${WINDS[index % 4]}`)

export type RoundRecord = {
  adjustments: number[]
  penalties?: RoundPenalty[]
  fan: number
  winner: number
  discarder: number
  draw: boolean
  fanIds: number[]
}

export type MatchRecord = {
  id: string
  name: string
  createdAt: number
  startTime: number
  endTime: number
  names: string[]
  records: RoundRecord[]
  // 只随本机存档保存。未结算盘不参加计分，也不进入云备份。
  penaltyDraft?: { index: number; round: RoundRecord }
}

export function emptyRound(): RoundRecord {
  return { adjustments: [0, 0, 0, 0], fan: 0, winner: -1, discarder: -1, draw: false, fanIds: [] }
}

export function cloneRecord(record: RoundRecord): RoundRecord {
  return { ...record, adjustments: [...record.adjustments], fanIds: [...record.fanIds], ...penaltyFields(record.penalties) }
}

function beijingDateTime(timestamp: number) {
  const date = new Date(timestamp + 8 * 60 * 60 * 1000)
  const pad = (value: number) => value < 10 ? `0${value}` : String(value)
  return {
    day: [date.getUTCFullYear(), pad(date.getUTCMonth() + 1), pad(date.getUTCDate())],
    time: [pad(date.getUTCHours()), pad(date.getUTCMinutes()), pad(date.getUTCSeconds())],
  }
}

export function formatTimestamp(timestamp: number): string {
  const { day, time } = beijingDateTime(timestamp)
  return `${day.join('-')} ${time.join(':')}`
}

export function formatMatchName(timestamp: number): string {
  const { day, time } = beijingDateTime(timestamp)
  return `${day.join('')}-${time[0]}${time[1]}`
}

export function newMatchRecord(id: string, now: number): MatchRecord {
  return { id, name: formatMatchName(now), createdAt: now, startTime: 0, endTime: 0, names: ['', '', '', ''], records: [] }
}

export function validateNames(names: string[]): string {
  const trimmed = names.map((name) => name.trim())
  if (trimmed.length !== playerIndexes.length || trimmed.some((name) => !name)) return '请输入四名参赛选手姓名'
  if (new Set(trimmed).size !== trimmed.length) return '参赛选手姓名不能相同'
  return ''
}

export function startMatchRecord(match: MatchRecord, now: number): MatchRecord {
  if (match.startTime) return match
  const error = validateNames(match.names)
  if (error) throw new Error(error)
  return { ...match, names: match.names.map((name) => name.trim()), startTime: now, endTime: 0, records: [] }
}

export function toggleRoundFan(record: RoundRecord, id: number): RoundRecord {
  if (record.draw || !FAN_OPTIONS.some((option) => option.id === id)) return record
  const fanIds = record.fanIds.includes(id) ? record.fanIds.filter((value) => value !== id) : [...record.fanIds, id]
  // 仅在选择变化时自动算番。备注保留全部标签，结算和读档沿用操作者确认的番数。
  return { ...record, fanIds, fan: validateFanSelection(fanIds).suggestedFan }
}

export function fanName(record: RoundRecord): string {
  if (record.draw || record.fan <= 0) return '荒庄'
  const names = record.fanIds.map((id) => FAN_OPTIONS.find((option) => option.id === id)?.name)
  return names.filter(Boolean).join('/') || '未标记番种'
}

function finiteNumber(value: unknown, fallback = 0): number {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function adjustments(values: unknown): number[] {
  return playerIndexes.map((index) => Array.isArray(values) ? finiteNumber(values[index]) : 0)
}

export function clearPenaltyDraft(match: MatchRecord): MatchRecord {
  const { penaltyDraft: _draft, ...confirmed } = match
  return confirmed
}

export function stagePenaltyDraft(match: MatchRecord, index: number, round: RoundRecord): MatchRecord {
  if (!match.startTime || match.endTime || !Number.isInteger(index) || index < 0 ||
      index > match.records.length || index >= ROUND_COUNT) throw new Error('当前盘不能暂存处罚')
  if (match.penaltyDraft && match.penaltyDraft.index !== index) throw new Error('请先处理已暂存的盘分')
  return { ...match, penaltyDraft: { index, round: cloneRecord(round) } }
}

export function recordRound(match: MatchRecord, index: number, draft: RoundRecord, now: number): MatchRecord {
  if (!match.startTime || match.endTime) throw new Error('请在进行中的对局里计分')
  if (!Number.isInteger(index) || index < 0 || index >= ROUND_COUNT || index > match.records.length) {
    throw new Error('请按盘序计分')
  }
  if (!draft.draw && (!playerIndexes.includes(draft.winner) || !playerIndexes.includes(draft.discarder))) {
    throw new Error('请选择和牌者与点炮者，或勾选荒庄')
  }
  const record: RoundRecord = {
    adjustments: adjustments(draft.adjustments),
    fan: draft.draw ? 0 : Math.max(MIN_FAN, finiteNumber(draft.fan)),
    winner: draft.draw ? -1 : draft.winner,
    discarder: draft.draw ? -1 : draft.discarder,
    draw: draft.draw,
    fanIds: [...draft.fanIds],
    ...penaltyFields(draft.penalties, draft.draw ? -1 : draft.winner),
  }
  const records = [...match.records]
  records[index] = record
  if (match.penaltyDraft && match.penaltyDraft.index !== index) throw new Error('请先处理已暂存的盘分')
  return { ...clearPenaltyDraft(match), records, endTime: index === ROUND_COUNT - 1 ? now : match.endTime }
}

export function resetMatchScores(match: MatchRecord): MatchRecord {
  return { ...clearPenaltyDraft(match), records: [], endTime: 0 }
}

export function undoLastRound(match: MatchRecord): MatchRecord {
  if (!match.records.length) return match
  return { ...clearPenaltyDraft(match), records: match.records.slice(0, -1), endTime: 0 }
}

function applyHandScore(record: RoundRecord, adjusted: number[]): number[] {
  if (record.draw || record.fan <= 0) return adjusted
  const fan = Math.max(MIN_FAN, finiteNumber(record.fan))
  const selfDraw = record.winner === record.discarder
  return adjusted.map((value, index) => {
    if (index === record.winner) return value + (selfDraw ? (fan + 8) * 3 : fan + 24)
    if (selfDraw || index === record.discarder) return value - fan - 8
    return value - 8
  })
}

export function roundBreakdown(record: RoundRecord) {
  const base = applyHandScore(record, [0, 0, 0, 0])
  const manual = adjustments(record.adjustments)
  const penalties = penaltyTotals(record.penalties)
  return { base, adjustments: manual, penalties, net: base.map((n, i) => n + manual[i] + penalties[i]) }
}

export function roundChanges(record: RoundRecord): number[] {
  if (record.penalties?.length) return roundBreakdown(record).net
  return applyHandScore(record, adjustments(record.adjustments))
}

export function scoreSummary(records: RoundRecord[]) {
  const roundScores = records.map(roundChanges)
  const totals = [0, 0, 0, 0]
  const cumulativeScores = roundScores.map((changes) => changes.map((value, index) => {
    totals[index] += value
    return totals[index]
  }))
  const rankings = totals.map((score) => RANKS[totals.filter((other) => other > score).length])
  return { roundScores, cumulativeScores, totals, rankings }
}

function seatsByScore(totals: number[]) {
  return [...playerIndexes].sort((a, b) => totals[b] - totals[a] || a - b)
}

export function rankedPlayers(match: MatchRecord) {
  const { totals, rankings } = scoreSummary(match.records)
  return seatsByScore(totals).map((seat) => ({
    seat, name: match.names[seat] || WINDS[seat], score: totals[seat], rank: rankings[seat],
  }))
}

export function chaseTable(names: string[], totals: number[]) {
  const order = seatsByScore(totals)
  const rows: Array<{ chaser: string; target: string; diff: number; selfDraw: number; against: number; outside: number }> = []
  for (const [position, chaser] of order.entries()) {
    for (const target of order.slice(0, position)) {
      const diff = totals[target] - totals[chaser]
      const afterBase = Math.max(diff - 32, 0)
      rows.push({
        chaser: names[chaser] || WINDS[chaser], target: names[target] || WINDS[target], diff,
        selfDraw: Math.max(Math.floor(afterBase / 4) + 1, MIN_FAN),
        against: Math.max(Math.floor(afterBase / 2) + 1, MIN_FAN),
        outside: Math.max(afterBase + 1, MIN_FAN),
      })
    }
  }
  return rows
}

// Older scoreboards may omit names, adjustments or selected fan IDs.
export function readMatchRecord(value: unknown, fallbackId: string): MatchRecord | undefined {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return
  const saved = value as Partial<MatchRecord>
  const createdAt = finiteNumber(saved.createdAt)
  const id = typeof saved.id === 'string' && saved.id ? saved.id : fallbackId
  const names = Array.isArray(saved.names) ? saved.names : []
  const readRound = (row: RoundRecord) => {
    const record = row && typeof row === 'object' ? row : emptyRound()
    return {
      ...record, adjustments: adjustments(record.adjustments), fan: finiteNumber(record.fan),
      winner: finiteNumber(record.winner, -1), discarder: finiteNumber(record.discarder, -1),
      draw: record.draw === true, fanIds: Array.isArray(record.fanIds) ? [...record.fanIds] : [],
      ...penaltyFields(record.penalties, record.draw ? -1 : record.winner),
    }
  }
  const records = Array.isArray(saved.records) ? saved.records.map(readRound) : []
  const match = {
    ...saved, id, createdAt, name: typeof saved.name === 'string' ? saved.name : formatTimestamp(createdAt),
    startTime: finiteNumber(saved.startTime), endTime: finiteNumber(saved.endTime),
    names: playerIndexes.map((index) => typeof names[index] === 'string' ? names[index] : ''),
    records,
  }
  const draft = saved.penaltyDraft
  if (draft) {
    delete match.penaltyDraft
    if (draft.round && match.startTime && !match.endTime && Number.isInteger(draft.index) &&
        draft.index >= 0 && draft.index <= records.length && draft.index < ROUND_COUNT) {
      match.penaltyDraft = { index: draft.index, round: readRound(draft.round) }
    }
  }
  return match
}
