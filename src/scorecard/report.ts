import {
  ROUND_COUNT, WINDS, fanName, formatTimestamp, playerIndexes, scoreSummary, type MatchRecord,
} from '../core/matches'

export function hasScorecard(match?: MatchRecord | null): match is MatchRecord {
  return !!match && match.endTime > 0 && Array.isArray(match.records)
    && match.records.length > 0 && match.records.length <= ROUND_COUNT
}

function elapsed(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':')
}

// 只投影成绩单使用的字段。走势始终按原座位取值，表格另按最终得分排序。
export function createScorecard(match: MatchRecord) {
  if (!hasScorecard(match)) return null
  const { records, startTime, endTime } = match
  const { totals, rankings, cumulativeScores } = scoreSummary(records)
  const players = playerIndexes.map(seat => ({
    seat, name: match.names[seat] || WINDS[seat],
    rank: ['一', '二', '三', '四'].indexOf(rankings[seat]) + 1, score: totals[seat],
    wins: 0, selfDraws: 0, discards: 0, penalties: 0,
  }))
  let draws = 0
  let peak: { seat: number; index: number; fan: number; patterns: string; ties: number } | null = null
  for (const [index, row] of records.entries()) {
    for (const penalty of row.penalties ?? []) players[penalty.seat].penalties++
    if (row.draw || row.fan <= 0) {
      draws++
      continue
    }
    if (!players[row.winner] || !players[row.discarder]) return null
    players[row.winner].wins++
    if (row.winner === row.discarder) players[row.winner].selfDraws++
    else players[row.discarder].discards++
    if (!peak || row.fan > peak.fan) {
      peak = { seat: row.winner, index, fan: row.fan, patterns: fanName(row), ties: 1 }
    } else if (peak.fan === row.fan) peak.ties++
  }
  const timed = startTime > 0 && endTime >= startTime
  return {
    players: players.sort((a, b) => b.score - a.score || a.seat - b.seat),
    trend: cumulativeScores, draws, peak,
    start: timed ? formatTimestamp(startTime) : '', end: formatTimestamp(endTime),
    duration: timed ? elapsed(endTime - startTime) : '',
  }
}

export type Scorecard = NonNullable<ReturnType<typeof createScorecard>>
