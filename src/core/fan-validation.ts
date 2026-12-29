import { FAN_OPTIONS } from './fans'

export const MINIMUM_FAN = 8

type FanOption = (typeof FAN_OPTIONS)[number]
export type FanValidationIssue = {
  code: string
  message: string
  fanIds: number[]
}

export type FanValidationResult = {
  normalizedIds: number[]
  effectiveIds: number[]
  total: number
  suggestedFan: number
  errors: FanValidationIssue[]
  warnings: FanValidationIssue[]
  ok: boolean
}

export const FAN_SHORTCUTS = [
  { id: 'men-qing-ping-he', label: '门清 + 平和', fanIds: [59, 60] },
  { id: 'men-qing-duan-yao', label: '门清 + 断幺', fanIds: [59, 61] },
  { id: 'no-fan', label: '无番和', fanIds: [43] },
] as const

// 只排除凭标签能确定的关系。大三元等可能另有独立幺九刻，不能一律扣掉它。
export const FAN_NOT_COUNTED_BY: Readonly<Record<number, readonly number[]>> = {
  1: [38, 48, 65, 66, 73], // 大四喜
  2: [54, 67], // 大三元
  3: [49], // 绿一色按2025补充细则不计混一色
  4: [22, 56, 59], // 九莲宝灯
  5: [48, 79], // 四杠
  6: [19, 22, 56, 59, 60, 79], // 连七对
  7: [51, 56, 59, 79], // 十三幺
  8: [18, 48, 55, 63, 73, 76], // 清幺九
  9: [38], // 小四喜
  10: [54, 67], // 小三元
  11: [48, 55, 73], // 字一色
  12: [48, 56, 59], // 四暗刻
  13: [19, 22, 60, 69, 70, 71, 72, 75, 76], // 一色双龙会
  14: [24, 68, 69, 70, 71, 72], // 一色四同顺
  15: [23, 48], // 一色四节高
  16: [69, 70, 71, 72], // 一色四步高
  18: [48, 55, 73], // 混幺九
  19: [56, 59, 79], // 七对
  20: [51, 56, 59, 79], // 七星不靠
  21: [48, 61], // 全双刻
  22: [76], // 清一色
  23: [24, 69], // 一色三同顺
  24: [23], // 一色三节高
  25: [36, 76], // 全大。按 73 项核对表不重复计大于五。
  26: [61], // 全中
  27: [37, 76], // 全小。同一口径不重复计小于五。
  29: [60, 69, 70, 71, 72, 76], // 三色双龙会
  31: [61], // 全带五
  34: [51, 56, 59, 79], // 全不靠
  36: [76], // 大于五
  37: [76], // 小于五
  40: [75], // 推不倒
  41: [70], // 三色三同顺
  44: [80], // 妙手回春
  46: [80], // 杠上开花
  47: [58], // 抢杠和
  52: [79], // 全求人
  53: [64], // 双暗杠不计双暗刻
  54: [67], // 双箭刻
  60: [76], // 平和
}

export const FAN_MAX_ONE_GROUPS: ReadonlyArray<{ code: string; ids: readonly number[]; message: string }> = [
  { code: 'kong', ids: [5, 17, 53, 57, 62, 74, 82], message: '杠类番种最多同时计算一项。' },
  { code: 'concealed-pung', ids: [12, 33, 64], message: '暗刻类番种最多同时计算一项。' },
  { code: 'wait', ids: [77, 78, 79], message: '边张、坎张、单钓将最多同时计算一项。' },
]

const PROMPT_CODES = new Set(['not-counted', 'group-cap', 'sequence-cap', 'no-fan-exclusive'])

export function fanSelectionConflict(fanIds: number[], id: number): boolean {
  if (fanIds.includes(id)) return false
  // 计数上限的提示可能只列出不计的子项，不能仅判断提示里是否有新选的 id。
  const conflicts = (ids: number[]) => validateFanSelection(ids).warnings
    .filter(({ code }) => PROMPT_CODES.has(code))
    // 同一对双向互斥标签可能换了保留项，不应再次弹窗。
    .map(({ code, fanIds }) => code + ':' + [...fanIds].sort((a, b) => a - b).join(':'))
  const next = conflicts([...fanIds, id])
  if (!next.length) return false
  const existing = new Set(conflicts(fanIds))
  return next.some(key => !existing.has(key))
}

const FOUR_SEQUENCE_PARENTS = [13, 14, 16, 29]
const THREE_SEQUENCE_PARENTS = [23, 28, 30, 39, 41, 50]
const GENERAL_SEQUENCE_FANS = [69, 70, 71, 72]

const options = new Map<number, FanOption>(FAN_OPTIONS.map((option) => [option.id, option]))

function issue(code: string, message: string, fanIds: number[]): FanValidationIssue {
  return { code, message, fanIds }
}

function optionName(id: number): string {
  return options.get(id)?.name ?? `#${id}`
}

function points(id: number) {
  return options.get(id)?.fan ?? 0
}

// 先处理高番。只有通过组内限制且没有被主番覆盖的项目才能再排除子项。
function scoreSelection(ids: number[], preferred: number | undefined) {
  const warnings: FanValidationIssue[] = []
  const eligible = new Set(ids)
  if (eligible.has(43)) {
    const excluded = ids.filter(id => id !== 43 && id !== 81)
    if (excluded.length) {
      warnings.push(issue('no-fan-exclusive', '无番和只可另加花牌，其他标签不计。', excluded))
      excluded.forEach(id => eligible.delete(id))
    }
  }
  const ranked = [...eligible].sort((a, b) =>
    points(b) - points(a) || Number(b === preferred) - Number(a === preferred) || a - b)
  const taken = new Map<string, number>()
  for (const id of ranked) {
    if (!eligible.has(id)) continue
    const group = FAN_MAX_ONE_GROUPS.find(item => item.ids.includes(id))
    if (group) {
      const keep = taken.get(group.code)
      if (keep !== undefined) {
        eligible.delete(id)
        warnings.push(issue('group-cap', `${group.message}「${optionName(id)}」本次不重复计分。`, [keep, id]))
        continue
      }
      taken.set(group.code, id)
    }
    for (const child of FAN_NOT_COUNTED_BY[id] ?? []) {
      if (!eligible.delete(child)) continue
      warnings.push(issue('not-counted',
        `已计「${optionName(id)}」，不再加计「${optionName(child)}」。`, [id, child]))
    }
  }

  const fourSequence = FOUR_SEQUENCE_PARENTS.some(id => eligible.has(id))
  const threeSequence = THREE_SEQUENCE_PARENTS.some(id => eligible.has(id))
  const general = GENERAL_SEQUENCE_FANS.filter(id => eligible.has(id))
  // 未标记主体时没有面子数，只采用无需看牌就能确定的上限。
  const limit = fourSequence ? 0 : threeSequence ? 1 : 3
  for (const ignored of general.slice(limit)) {
    eligible.delete(ignored)
    warnings.push(issue('sequence-cap',
      `一般高、喜相逢、老少副和连六最多合计 ${limit} 番。`, [...general.slice(0, limit), ignored]))
  }
  const effectiveIds = [...eligible]
  // 一次勾选代表一花；花牌在起和分之外另加，不推断是否补花成和。
  const flowers = eligible.has(81) ? 1 : 0
  const base = effectiveIds.reduce((sum, id) => id === 81 ? sum : sum + points(id), 0)
  return { effectiveIds, total: base + flowers, suggestedFan: Math.max(MINIMUM_FAN, base) + flowers, warnings }
}

export function validateFanSelection(fanIds: unknown[], declaredFan?: unknown): FanValidationResult {
  const normalizedIds: number[] = []
  const errors: FanValidationIssue[] = []
  const warnings: FanValidationIssue[] = []
  const seen = new Set<number>()

  for (const value of Array.isArray(fanIds) ? fanIds : []) {
    const id = Number(value)
    if (!Number.isInteger(id) || !options.has(id)) {
      errors.push(issue('invalid-id', '存在无法识别的番种，请重新选择。', []))
      continue
    }
    if (seen.has(id)) {
      warnings.push(issue('duplicate-id', `番种「${optionName(id)}」已重复，系统只计算一次。`, [id]))
      continue
    }
    seen.add(id)
    normalizedIds.push(id)
  }

  // 两个 24 番互相排除。比较两种解释的实际总番，等分保留先选项。
  const pair = seen.has(23) && seen.has(24)
  const first = pair ? normalizedIds.find(id => id === 23 || id === 24) : undefined
  let score = scoreSelection(normalizedIds, first)
  if (pair) {
    const other = scoreSelection(normalizedIds, first === 23 ? 24 : 23)
    if (other.total > score.total) score = other
  }
  const { effectiveIds, total, suggestedFan } = score
  warnings.push(...score.warnings)
  const numericFan = Number(declaredFan)
  if (declaredFan !== undefined && Number.isFinite(numericFan)) {
    if (numericFan < suggestedFan) {
      errors.push(issue('fan-too-low', `已选番种合计至少为 ${suggestedFan} 番，请调整录入番数。`, normalizedIds))
    } else if (numericFan > suggestedFan && normalizedIds.length > 0) {
      warnings.push(issue('fan-may-miss', `当前标签合计 ${suggestedFan} 番，录入为 ${numericFan} 番，请确认是否遗漏番种。`, normalizedIds))
    }
  }

  return { normalizedIds, effectiveIds, total, suggestedFan, errors, warnings, ok: errors.length === 0 }
}
