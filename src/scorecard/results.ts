import { FAN_OPTIONS, WINDS, roundBreakdown, roundLabels, type MatchRecord } from '../core/matches'
import { createScorecard } from './report'

// 对外文件使用本次导出的局序。投影公开字段，不复制存档 ID、房间、账号或草稿。
export function createResults(matches: readonly MatchRecord[]) {
  if (!matches.length) throw new Error('No completed matches')
  return {
    schemaVersion: 1,
    timeZone: 'Asia/Shanghai',
    seatOrder: [...WINDS],
    matches: matches.map((match, index) => {
      const report = createScorecard(match)
      if (!report) throw new Error('Invalid or unfinished match')
      const { players, start, end, draws, peak, trend } = report
      return {
        number: index + 1, name: match.name, start: start || null, end,
        durationSeconds: start ? Math.floor((match.endTime - match.startTime) / 1000) : null,
        players, draws, peak,
        rounds: match.records.map((row, i) => {
          const { base, adjustments, net } = roundBreakdown(row)
          const draw = row.draw || row.fan <= 0
          const self = row.winner === row.discarder
          const result: 'draw' | 'self' | 'discard' = draw ? 'draw' : self ? 'self' : 'discard'
          const fanIds = draw ? [] : [...row.fanIds]
          if (!net.every(Number.isFinite) || !Number.isFinite(row.fan)) throw new Error('Invalid score')
          return {
            number: i + 1, label: roundLabels[i], result,
            winner: draw ? null : row.winner, discarder: draw || self ? null : row.discarder,
            fan: draw ? 0 : row.fan, fanIds,
            fanNames: fanIds.map(id => FAN_OPTIONS.find(option => option.id === id)?.name ?? `#${id}`),
            base, adjustments,
            penalties: (row.penalties ?? []).map(({ seat, kind, changes }) => ({ seat, kind, changes: [...changes] })),
            scores: net, cumulative: trend[i],
          }
        }),
      }
    }),
  }
}

export type MatchResults = ReturnType<typeof createResults>
