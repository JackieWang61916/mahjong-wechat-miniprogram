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

// These are direct subset or alternative-pattern exclusions. They do not try
// to infer a hand from tiles, because the score entry stores fan labels only.
const EXCLUSIVE_PAIRS: Array<[number, number]> = [
  [1, 9], [2, 10], [3, 40], [5, 17], [5, 53], [5, 57], [5, 62],
  [6, 19], [8, 55], [8, 18], [9, 38], [10, 54], [11, 49], [12, 33],
  [12, 64], [13, 19], [14, 23], [15, 24], [16, 30], [17, 53], [17, 57],
  [17, 62], [19, 43], [21, 48], [22, 49], [25, 36], [27, 37], [28, 39],
  [30, 50], [33, 64], [34, 35], [43, 44], [43, 45], [43, 46], [43, 47],
  [43, 59],
]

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
  if (noFan && normalizedIds.length > 1) {
    errors.push(issue('no-fan-exclusive', '无番和不能与其他番种同时计分。', normalizedIds.filter((id) => id !== 43)))
  }
  for (const [left, right] of EXCLUSIVE_PAIRS) {
    if (seen.has(left) && seen.has(right)) {
      errors.push(issue(
        'exclusive',
        `「${optionName(left)}」与「${optionName(right)}」属于互斥番种，请保留较高或正确的一项。`,
        [left, right],
      ))
    }
  }

  const total = normalizedIds.reduce((sum, id) => sum + (options.get(id)?.fan ?? 0), 0)
  const suggestedFan = Math.max(MINIMUM_FAN, total)
  const numericFan = Number(declaredFan)
  if (declaredFan !== undefined && Number.isFinite(numericFan)) {
    if (numericFan < suggestedFan) {
      errors.push(issue('fan-too-low', `已选番种合计至少为 ${suggestedFan} 番，请调整录入番数。`, normalizedIds))
    } else if (numericFan > suggestedFan && normalizedIds.length > 0) {
      warnings.push(issue('fan-may-miss', `当前标签合计 ${suggestedFan} 番，录入为 ${numericFan} 番，请确认是否遗漏番种。`, normalizedIds))
    }
  }

  return { normalizedIds, total, suggestedFan, errors, warnings, ok: errors.length === 0 }
}
