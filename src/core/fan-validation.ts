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

// Directly transcribed "不计" relationships from the MCR definition table.
// The right-hand fan is ignored in the sum when the left-hand fan is selected.
// The table stores labels only, so it cannot decide tile decomposition rules.
export const FAN_NOT_COUNTED_BY: Readonly<Record<number, readonly number[]>> = {
  1: [38, 48, 65, 66, 73], // 大四喜
  2: [54, 67, 73, 75], // 大三元
  3: [49], // 绿一色按2025补充细则不计混一色
  4: [22, 56, 59], // 九莲宝灯
  6: [22, 56, 59, 79], // 连七对
  7: [51, 56, 59, 79], // 十三幺
  8: [48, 55, 63, 73, 76], // 清幺九
  9: [38, 73], // 小四喜
  10: [54, 67, 73, 75], // 小三元
  11: [48, 55, 73], // 字一色
  12: [56], // 四暗刻必然门清，自摸只计自摸
  13: [19, 22, 60, 69, 70, 71, 72, 76], // 一色双龙会
  14: [24, 68, 69, 70, 71, 72, 75], // 一色四同顺
  15: [23, 48, 75], // 一色四节高
  16: [69, 70, 71, 72, 75], // 一色四步高
  18: [48, 55, 73], // 混幺九
  19: [56, 59, 79], // 七对
  20: [51, 56, 59], // 七星不靠
  21: [48, 61], // 全双刻
  23: [24, 69], // 一色三同顺
  22: [76], // 清一色
  25: [76], // 全大
  26: [61], // 全中
  27: [76], // 全小
  29: [60, 69, 70, 71, 72, 76], // 三色双龙会
  34: [51, 56, 59], // 全不靠
  36: [76], // 大于五
  37: [76], // 小于五
  31: [61], // 全带五
  38: [73, 75], // 三风刻
  40: [75], // 推不倒
  44: [80], // 妙手回春
  46: [80], // 杠上开花
  47: [58], // 抢杠和
  52: [79], // 全求人
  54: [67], // 双箭刻
  53: [64], // 双暗杠不计双暗刻
}

export const FAN_MAX_ONE_GROUPS: ReadonlyArray<{ code: string; ids: readonly number[]; message: string }> = [
  { code: 'kong', ids: [5, 17, 53, 57, 62, 74, 82], message: '杠类番种最多同时计算一项。' },
  { code: 'concealed-pung', ids: [12, 33, 64], message: '暗刻类番种最多同时计算一项。' },
  { code: 'wait', ids: [77, 78, 79], message: '边张、坎张、单调将最多同时计算一项。' },
]

const PROMPT_CODES = new Set(['not-counted', 'group-cap', 'sequence-cap', 'no-fan-exclusive'])

export function fanSelectionConflict(fanIds: number[], id: number): boolean {
  if (fanIds.includes(id)) return false
  const result = validateFanSelection([...fanIds, id])
  return result.warnings.some(({ code }) => PROMPT_CODES.has(code))
}

const FOUR_SEQUENCE_PARENTS = [13, 14, 16, 29]
const THREE_SEQUENCE_PARENTS = [23, 28, 30, 39, 41, 42]
const GENERAL_SEQUENCE_FANS = [69, 70, 71, 72]

const options = new Map<number, FanOption>(FAN_OPTIONS.map((option) => [option.id, option]))

function issue(code: string, message: string, fanIds: number[]): FanValidationIssue {
  return { code, message, fanIds }
}

function optionName(id: number): string {
  return options.get(id)?.name ?? `#${id}`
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

  const noFan = normalizedIds.includes(43)
  const ignoredIds = new Set<number>()
  if (noFan && normalizedIds.length > 1) {
    warnings.push(issue('no-fan-exclusive', '无番和不能与其他番种同时计分，其他标签不会计入。', normalizedIds.filter((id) => id !== 43)))
    normalizedIds.filter((id) => id !== 43).forEach((id) => ignoredIds.add(id))
  }
  for (const [parent, children] of Object.entries(FAN_NOT_COUNTED_BY)) {
    const left = Number(parent)
    for (const right of children) {
      if (seen.has(left) && seen.has(right)) {
        ignoredIds.add(right)
        warnings.push(issue(
          'not-counted',
          `「${optionName(right)}」已包含在「${optionName(left)}」的牌型中，本次不重复计分。`,
          [left, right],
        ))
      }
    }
  }

  for (const group of FAN_MAX_ONE_GROUPS) {
    const selected = normalizedIds.filter((id) => group.ids.includes(id))
    if (selected.length <= 1) continue
    const keep = [...selected].sort((left, right) =>
      (options.get(right)?.fan ?? 0) - (options.get(left)?.fan ?? 0))[0]
    for (const ignored of selected.filter((id) => id !== keep)) {
      ignoredIds.add(ignored)
      warnings.push(issue('group-cap', `${group.message}「${optionName(ignored)}」本次不重复计分。`, [keep, ignored]))
    }
  }

  const fourSequence = FOUR_SEQUENCE_PARENTS.some((id) => seen.has(id))
  const threeSequence = THREE_SEQUENCE_PARENTS.some((id) => seen.has(id))
  const selectedGeneral = normalizedIds.filter((id) => GENERAL_SEQUENCE_FANS.includes(id))
  if (selectedGeneral.length && (fourSequence || threeSequence)) {
    const keep = fourSequence ? undefined : selectedGeneral[0]
    for (const ignored of selectedGeneral) {
      if (ignored === keep) continue
      ignoredIds.add(ignored)
      warnings.push(issue(
        'sequence-cap',
        fourSequence ? '四顺子番种存在时，一般高、喜相逢、老少副和连六不计。'
          : '三顺子番种存在时，一般高、喜相逢、老少副和连六最多再计一项。',
        keep === undefined ? [ignored] : [keep, ignored],
      ))
    }
  }

  const effectiveIds = normalizedIds.filter((id) => !ignoredIds.has(id))
  const total = effectiveIds.reduce((sum, id) => sum + (options.get(id)?.fan ?? 0), 0)
  const suggestedFan = Math.max(MINIMUM_FAN, total)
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
