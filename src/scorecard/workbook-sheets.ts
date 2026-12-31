import type { AppLanguage } from '../adapters/language'
import { fanLabel } from '../core/fan-labels'
import { FAN_OPTIONS } from '../core/fans'
import { workbookData, type Hand, type WorkbookContext } from './workbook-data'
import type { MatchResults } from './results'

type Column = [string, number, ('date' | 'duration' | 'percent' | 'points' | 'penalty')?]
type Row = (string | number | null)[]
type Sheet = { name: string; note: string; columns: Column[]; rows: () => Iterable<Row> }
export type ReportSheet = Sheet & { title: string }
const ratio = (n: number, d: number) => d > 0 ? n / d : null
const mean = (n: number, d: number) => d > 0 ? Math.round(n / d * 100) / 100 : null

export function reportSheets(results: MatchResults, language: AppLanguage, context: readonly WorkbookContext[] = []): ReportSheet[] {
  const en = language === 'en'
  const t = (zh: string, english: string) => en ? english : zh
  const winds = en ? ['East', 'South', 'West', 'North'] : results.seatOrder
  const fanNames = new Map(FAN_OPTIONS.map(fan => [fan.id, fanLabel(fan.name, language)]))
  const tags = (ids: number[]) => ids.map(id => fanNames.get(id)).join(' / ')
  const handName = (r: Hand) => en ? 'ESWN'[Math.floor((r.number - 1) / 4)] + ((r.number - 1) % 4 + 1) : r.label
  const outcome = { draw: t('荒庄', 'Draw'), self: t('自摸', 'Self-draw'), discard: t('点和', 'Discard win') }
  const ruling = { wrongTile: t('和错牌', 'Wrong tile'), underMin: t('错和', 'Wrong win'), notReady: t('诈和', 'False win') }
  const { games, standings } = workbookData(results, winds, context)
  const code: Column = [t('选手编号', 'Player ID'), 16]
  const no: Column = [t('局号', 'Match #'), 10]
  const round: Column = [t('盘序', 'Hand'), 10]
  const name: Column = [t('对局名称', 'Match'), 24]
  const seat: Column = [t('座位', 'Seat'), 10]
  const player: Column = [t('选手', 'Player'), 18]
  const start: Column = [t('开始时间', 'Started'), 23, 'date']
  const end: Column = [t('结束时间', 'Ended'), 23, 'date']
  const hands: Column = [t('已记盘数', 'Hands'), 14]
  const state: Column = [t('状态', 'Status'), 15]
  const finished = t('已结束', 'Finished')
  const order = t('局号对应「对局总览」。东、南、西、北按开局座位排列。', 'Match # links to Summary. Seats follow the original player order.')
  const sheets: Sheet[] = [
    {
      name: t('对局总览', 'Summary'),
      note: t('仅统计已确认盘。时间为北京时间，同分并列。', 'Confirmed hands only. Times are in UTC+8. Ties share a rank.'),
      columns: [no, name, player, seat, [t('总分', 'Points'), 14, 'points'], [t('名次', 'Rank'), 10], hands, state,
        start, end, [t('创建时间', 'Created'), 23, 'date'], [t('用时', 'Duration'), 14, 'duration'], code,
        [t('和牌', 'Wins'), 12], [t('自摸', 'Self-draws'), 15], [t('点炮', 'Deal-ins'), 13],
        [t('受罚', 'Penalties'), 14], [t('荒庄', 'Draws'), 12]],
      *rows() {
        for (const { m, labels, start, end, created, players } of games) for (const p of m.players) {
          yield [m.number, m.name, labels[p.seat], winds[p.seat], p.score, p.rank, m.rounds.length, finished,
            start, end, created, m.durationSeconds === null ? null : m.durationSeconds / 86400,
            players[p.seat].code, p.wins, p.selfDraws, p.discards, p.penalties, m.draws]
        }
      },
    },
    {
      name: t('逐盘计分', 'Scoreboard'), note: order,
      columns: [no, round, ...winds.flatMap((wind, i): Column[] => {
        const title = games.length === 1 && games[0].names[i] ? wind + ' · ' + games[0].names[i] : wind
        const width = Math.max(15, Math.min(34, title.length * 2 + 9))
        return [[title + t(' 得分', ' Pts'), width, 'points'], [title + t(' 累计', ' Total'), width, 'points']]
      }), [t('结果', 'Result'), 16], [t('和牌者', 'Winner'), 18], [t('点炮者', 'Discarder'), 18],
      [t('番数', 'Fan'), 10], [t('番种备注', 'Fan notes'), 42], [t('计入番种', 'Counted tags'), 38],
      [t('不计番种', 'Excluded tags'), 34], [t('建议番数', 'Suggested fan'), 17], [t('计番依据', 'Rule source'), 24], name],
      *rows() {
        for (const { m, labels, reviews } of games) for (const [i, r] of m.rounds.entries()) {
          const applied = reviews[i]
          const notes = r.result === 'draw' ? '荒庄' : r.fanNames.join('/') || '未标记番种'
          yield [m.number, handName(r), ...r.scores.flatMap((x, s) => [x, r.cumulative[s]]), outcome[r.result],
            r.winner === null ? null : labels[r.winner], r.discarder === null ? null : labels[r.discarder],
            r.fan, fanLabel(notes, language), applied ? tags(applied.counted) : null, applied ? tags(applied.excluded) : null,
            applied?.suggested ?? null, !applied ? null : applied.suggested === null
              ? t('含未知番种', 'Unknown pattern') : t('按现行规则推算', 'Current estimate'), m.name]
        }
      },
    },
    {
      name: t('分数明细', 'Details'),
      note: t('本盘 = 牌分 + 手动调整 + 各笔处罚变动。荒庄仍结算调整和处罚。', 'Hand total = play + adjustments + penalties. Draws count adjustments and penalties.'),
      columns: [no, round, seat, player, [t('牌分', 'Play'), 12, 'points'], [t('调整', 'Adjustment'), 15, 'points'],
        [t('处罚', 'Penalties'), 12, 'penalty'], [t('本盘', 'Hand total'), 14, 'points'],
        [t('累计', 'Running total'), 17, 'points'], [t('停和', 'Win barred'), 14], name],
      *rows() {
        for (const { m, labels } of games) for (const r of m.rounds) for (const [s, wind] of winds.entries()) {
          const net = r.penalties.reduce((sum, p) => sum + p.changes[s], 0)
          yield [m.number, handName(r), wind, labels[s], r.base[s], r.adjustments[s], net, r.scores[s],
            r.cumulative[s], r.penalties.some(p => p.seat === s) ? t('是', 'Yes') : t('否', 'No'), m.name]
        }
      },
    },
    {
      name: t('处罚记录', 'Penalties'),
      note: standings.some(p => p.penalties) ? order : t('所选对局无处罚记录。', 'No penalties in these games.'),
      columns: [no, round, [t('受罚人', 'Penalized player'), 20], seat, [t('类型', 'Ruling'), 17],
        ...winds.map((w): Column => [w + t('家变动', ' change'), 16, 'penalty']), [t('合计', 'Net'), 13, 'penalty'], name],
      *rows() {
        for (const { m, labels } of games) for (const r of m.rounds) for (const p of r.penalties) {
          yield [m.number, handName(r), labels[p.seat], winds[p.seat], ruling[p.kind], ...p.changes,
            p.changes.reduce((sum, x) => sum + x, 0), m.name]
        }
      },
    },
    {
      name: t('个人战绩', 'Player stats'),
      note: t('跨局按选手称呼汇总，编号仅在本文件内有效。和牌率、点炮率按盘数计算，自摸率按和牌次数计算。',
        'Grouped by display name in this file. Win and deal-in rates use hands. Self-draw rate uses wins.'),
      columns: [player, code, [t('参赛场次', 'Games'), 13], [t('完赛场次', 'Finished'), 13],
        [t('累计得分', 'Total'), 15, 'points'], [t('场均分', 'Average'), 14], [t('第一名次数', 'Firsts'), 15],
        [t('第一名率', 'First place %'), 18, 'percent'], [t('最长连冠', 'Best streak'), 16],
        [t('最高分', 'High'), 14, 'points'], [t('最低分', 'Low'), 14, 'points'], hands,
        [t('和牌', 'Wins'), 12], [t('和牌率', 'Win rate'), 14, 'percent'], [t('自摸', 'Self-draws'), 15],
        [t('自摸率', 'Self-draw %'), 16, 'percent'], [t('点炮', 'Deal-ins'), 13],
        [t('点炮率', 'Deal-in %'), 14, 'percent'], [t('平均和牌番数', 'Mean fan'), 17], [t('最高和牌番数', 'Top fan'), 17],
        [t('受罚次数', 'Rulings'), 14], [t('累计被扣分', 'Deductions'), 17, 'penalty'], [t('处罚净变化', 'Penalty net'), 17, 'penalty']],
      *rows() {
        for (const p of standings) {
          yield [p.name, p.code, p.games, p.games, p.points, mean(p.points, p.games),
            p.firsts, ratio(p.firsts, p.games), p.best, p.high, p.low, p.hands, p.wins, ratio(p.wins, p.hands),
            p.selfDraws, ratio(p.selfDraws, p.wins), p.discards, ratio(p.discards, p.hands), mean(p.fanSum, p.wins),
            p.topFan || null, p.penalties, p.deductions, p.netPenalty]
        }
      },
    },
    {
      name: t('赛事汇总', 'Match results'),
      note: t('每场一行。第一名包含所有并列选手，座位按开局顺序排列。',
        'One row per game. First place includes ties. Seats follow the original order.'),
      columns: [no, name, state, hands, [t('第一名', 'First place'), 26], [t('自摸', 'Self-draws'), 15],
        [t('点和', 'Discard wins'), 16], [t('荒庄', 'Draws'), 12], [t('最高番数', 'Top fan'), 13],
        [t('处罚笔数', 'Rulings'), 14], ...winds.flatMap((wind): Column[] =>
          [[wind + t('家', ' player'), 17], [wind + t('家总分', ' points'), 16, 'points']]), start, end],
      *rows() {
        for (const { m, seats, labels, start, end } of games) {
          const firsts = seats.filter(p => p.rank === 1).map(p => labels[p.seat]).join(' / ')
          const selfDraws = seats.reduce((sum, p) => sum + p.selfDraws, 0)
          yield [m.number, m.name, finished, m.rounds.length, firsts, selfDraws, m.rounds.length - m.draws - selfDraws,
            m.draws, m.peak?.fan ?? null, seats.reduce((sum, p) => sum + p.penalties, 0),
            ...seats.flatMap(p => [labels[p.seat], p.score]), start, end]
        }
      },
    },
    {
      name: t('番种统计', 'Fan frequency'),
      note: standings.some(p => p.fans.size)
        ? t('按现行规则推算计入番种。每个番种每盘最多统计一次，实际番数以录分为准。',
          'Counted patterns only, once per win. Estimates use current rules and do not change the recorded fan.')
        : t('所选对局无可统计的番种。未标记番种的和牌仍计入个人战绩。', 'No counted patterns. Untagged wins still count in player stats.'),
      columns: [player, code, [t('计入番种', 'Pattern'), 36], [t('出现盘数', 'Hands'), 16],
        [t('和牌次数', 'Wins'), 16], [t('占和牌比例', 'Share of wins'), 20, 'percent']],
      *rows() {
        for (const p of standings) {
          const fans = [...p.fans].sort((a, b) => b[1] - a[1] || a[0] - b[0])
          for (const [id, count] of fans) {
            yield [p.name, p.code, fanNames.get(id)!, count, p.wins, ratio(count, p.wins)]
          }
        }
      },
    },
  ]
  return sheets.map(sheet => ({ ...sheet, title: t('国标麻将计分', 'MCR Mahjong') + '  /  ' + sheet.name }))
}
