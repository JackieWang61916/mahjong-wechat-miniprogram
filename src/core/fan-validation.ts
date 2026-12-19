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
  1: [38, 48, 65, 66], // 大四喜
  2: [54, 67], // 大三元
  4: [22, 59], // 九莲宝灯
  6: [22, 59], // 连七对
  7: [51, 59], // 十三幺
  8: [48, 55], // 清幺九
  9: [38], // 小四喜
  10: [54, 67], // 小三元
  11: [48, 55], // 字一色
  13: [19, 22, 60], // 一色双龙会
  14: [24, 68], // 一色四同顺
  15: [23, 48], // 一色四节高
  18: [48, 55], // 混幺九
  19: [59], // 七对
  20: [51, 59], // 七星不靠
  21: [48, 61], // 全双刻
  23: [24], // 一色三同顺
  26: [61], // 全中
  29: [60], // 三色双龙会
  34: [51, 59], // 全不靠
  31: [61], // 全带五
  47: [58], // 抢杠和
  54: [67], // 双箭刻
}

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
