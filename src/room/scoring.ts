import { MIN_FAN, playerIndexes, type RoundRecord } from '../core/matches'
import { validateFanSelection } from '../core/fan-validation'
import { MAX_POINT_CHANGE, penaltyFields, type RoundPenalty } from '../core/penalties'

export type RoundOutcome = 'discard' | 'self' | 'draw'

export type RoomRoundFields = {
  winner: number
  discarder: number
  fan: string | number
  fanIds: number[]
  adjustments: (string | number)[]
  penalties?: RoundPenalty[]
}

export const MAX_ROOM_SCORE = MAX_POINT_CHANGE

export function prepareRoomRound(outcome: RoundOutcome, fields: RoomRoundFields): RoundRecord {
  const adjustments = fields.adjustments.map((value) => Number(value))
  if (adjustments.length !== playerIndexes.length
    || adjustments.some((value) => !Number.isSafeInteger(value) || Math.abs(value) > MAX_ROOM_SCORE)) {
    throw new Error('请填写四家的整数调整分，绝对值最多 100 万')
  }
  if (outcome === 'draw') {
    return { adjustments, fan: 0, winner: -1, discarder: -1, draw: true, fanIds: [], ...penaltyFields(fields.penalties) }
  }
  if (!playerIndexes.includes(fields.winner)) throw new Error('请选择和牌者')
  const discarder = outcome === 'self' ? fields.winner : fields.discarder
  if (!playerIndexes.includes(discarder)) throw new Error('请选择点炮者')
  if (outcome === 'discard' && fields.winner === discarder) throw new Error('和牌者与点炮者应为不同选手')
  const fan = Number(fields.fan)
  if (!Number.isSafeInteger(fan) || fan < MIN_FAN || fan > MAX_ROOM_SCORE) {
    throw new Error(`番数必须为 ${MIN_FAN} 到 100 万之间的整数`)
  }
  const validation = validateFanSelection(fields.fanIds, fan)
  if (validation.errors.length) throw new Error(validation.errors[0].message)
  return { adjustments, fan, winner: fields.winner, discarder, draw: false, fanIds: [...fields.fanIds],
    ...penaltyFields(fields.penalties, fields.winner) }
}

export function roomRoundDraftKey(environment: string, viewerKey: string, roomId: string): string {
  return ['mcr-room-draft', environment, viewerKey, roomId].map(encodeURIComponent).join(':')
}
