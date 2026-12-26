export const penaltyKinds = ['underMin', 'wrongTile', 'notReady'] as const
export type PenaltyKind = typeof penaltyKinds[number]
export interface RoundPenalty {
  seat: number
  kind: PenaltyKind
  changes: number[]
}

export const MAX_POINT_CHANGE = 1_000_000

export function parsePenaltyChange(raw: string): number | null {
  const text = raw.trim().normalize('NFKC').replace(/[−–—]/g, '-')
  if (!text) return 0
  const n = Number(text)
  return /^[+-]?[0-9]+$/.test(text) && Number.isSafeInteger(n) && Math.abs(n) <= MAX_POINT_CHANGE ? n || 0 : null
}

export function isStopped(penalties: RoundPenalty[] | undefined, seat: number) {
  return !!penalties?.some(item => item.seat === seat)
}

export type PenaltyTarget = { winner: number; discarder: number; penalties?: RoundPenalty[] }

// 改判或撤销要替换整笔四人变动，不能在上一轮净分上再加一次。
export function applyPenalty<T extends PenaltyTarget>(fields: T, previousSeat?: number, entry?: RoundPenalty): T {
  const list = (fields.penalties ?? []).filter(item => item.seat !== previousSeat)
  if (entry) list.push(entry)
  const next = { ...fields }
  delete next.penalties
  Object.assign(next, penaltyFields(list))
  if (isStopped(next.penalties, next.winner)) {
    if (next.discarder === next.winner) next.discarder = -1
    next.winner = -1
  }
  return next
}

// 每笔处罚的四个分差按开局选手顺序保存。停和只由 seat 决定。
export function penaltyFields(value: unknown, winner = -1): { penalties?: RoundPenalty[] } {
  if (value === undefined) return {}
  if (!Array.isArray(value) || value.length > 4) throw new Error('处罚记录无效')
  if (!value.length) return {}
  const seen = new Set<number>()
  const penalties = Array.from(value, (input): RoundPenalty => {
    const { seat, kind, changes } = input ?? {}
    if (!Number.isInteger(seat) || seat < 0 || seat >= 4 || !penaltyKinds.includes(kind)) {
      throw new Error('受罚选手或处罚类型无效')
    }
    if (seen.has(seat)) throw new Error('同一选手请修改原处罚')
    if (seat === winner) throw new Error('受罚选手本盘停和')
    seen.add(seat)
    if (!Array.isArray(changes) || changes.length !== 4 ||
        !Array.from(changes).every(n => Number.isSafeInteger(n) && Math.abs(n) <= MAX_POINT_CHANGE)) {
      throw new Error('请填写四家的整数处罚变动，绝对值最多 100 万')
    }
    return { seat, kind, changes: [...changes] }
  })
  return { penalties }
}

export function penaltyTotals(penalties: readonly RoundPenalty[] = []): number[] {
  const sums = [0, 0, 0, 0]
  for (const { changes } of penalties) {
    for (let i = 0; i < 4; i++) sums[i] += changes[i]
  }
  return sums
}
