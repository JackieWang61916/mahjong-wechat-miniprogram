import { validateFanSelection } from '../core/fan-validation'
import type { MatchRecord } from '../core/matches'
import type { MatchResults } from './results'

export type WorkbookContext = Pick<MatchRecord, 'names' | 'createdAt' | 'endTime'>
export type Hand = MatchResults['matches'][number]['rounds'][number]

function excelDate(time: string | null) {
  // 成绩单时间已转为北京时间，Excel 序列值不再套用导出设备的时区。
  return time ? Date.parse(time.replace(' ', 'T') + 'Z') / 86400000 + 25569 : null
}

function review(hand: Hand) {
  if (!hand.fanIds.length) return null
  const { normalizedIds, effectiveIds, suggestedFan, ok } = validateFanSelection(hand.fanIds)
  return { counted: effectiveIds, excluded: normalizedIds.filter(id => !effectiveIds.includes(id)),
    suggested: ok ? suggestedFan : null }
}

function newPlayer(name: string, number: number) {
  return {
    name, code: 'P' + String(number).padStart(3, '0'),
    games: 0, firsts: 0, streak: 0, best: 0, points: 0, high: -Infinity, low: Infinity,
    hands: 0, wins: 0, selfDraws: 0, discards: 0, fanSum: 0, topFan: 0,
    penalties: 0, deductions: 0, netPenalty: 0, fans: new Map<number, number>(),
  }
}

export function workbookData(results: MatchResults, winds: string[], context: readonly WorkbookContext[]) {
  const people = new Map<string, ReturnType<typeof newPlayer>>()
  const games = results.matches.map((m, i) => {
    const seats = [...m.players].sort((a, b) => a.seat - b.seat)
    const names = seats.map(p => (context[i]?.names[p.seat] ?? p.name).trim().normalize('NFC'))
    // 存档只有称呼。重名同桌或缺名时只标识这一局的座位，不能据此认定为同一个人。
    const players = names.map((name, seat) => {
      const unique = name && names.indexOf(name) === names.lastIndexOf(name)
      const key = unique ? 'name:' + name : `seat:${m.number}:${seat}`
      const label = unique ? name : winds[seat] + (name ? '·' + name : '')
      if (!people.has(key)) people.set(key, newPlayer(label, people.size + 1))
      return people.get(key)!
    })
    const created = context[i]?.createdAt
    return { m, seats, names, players, labels: players.map(p => p.name), reviews: m.rounds.map(review),
      start: excelDate(m.start), end: excelDate(m.end), finishedAt: context[i]?.endTime ?? Date.parse(m.end.replace(' ', 'T') + '+08:00'),
      created: created && created > 0 ? (Math.floor(created / 1000) + 28800) / 86400 + 25569 : null }
  })

  // 连冠依实际完局时间计算，保留文件内的原始局号和顺序。
  const ordered = [...games].sort((a, b) => a.finishedAt - b.finishedAt
    || (a.created ?? 0) - (b.created ?? 0) || a.m.number - b.m.number)
  for (const { m, seats, players, reviews } of ordered) {
    for (const seat of seats) {
      const p = players[seat.seat]
      p.games++
      p.points += seat.score
      p.high = Math.max(p.high, seat.score)
      p.low = Math.min(p.low, seat.score)
      if (seat.rank === 1) {
        p.firsts++
        p.best = Math.max(p.best, ++p.streak)
      } else p.streak = 0
      p.hands += m.rounds.length
      p.wins += seat.wins
      p.selfDraws += seat.selfDraws
      p.discards += seat.discards
      p.penalties += seat.penalties
    }
    for (const [i, hand] of m.rounds.entries()) {
      for (const entry of hand.penalties) players.forEach((p, s) => {
        p.deductions += Math.min(0, entry.changes[s])
        p.netPenalty += entry.changes[s]
      })
      if (hand.winner === null) continue
      const p = players[hand.winner]
      p.fanSum += hand.fan
      p.topFan = Math.max(p.topFan, hand.fan)
      for (const id of reviews[i]?.counted ?? []) p.fans.set(id, (p.fans.get(id) ?? 0) + 1)
    }
  }
  const standings = [...people.values()].sort((a, b) => b.points - a.points || b.firsts - a.firsts
    || b.hands - a.hands || a.name.localeCompare(b.name))
  return { games, standings }
}
