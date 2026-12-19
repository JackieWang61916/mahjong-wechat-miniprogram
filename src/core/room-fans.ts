import { FAN_OPTIONS } from './fans'
import type { RoundRecord } from './matches'

export const ROOM_FAN_OPTIONS = [
  ...FAN_OPTIONS,
  { id: 82, name: '明暗杠', fan: 5 },
  { id: 69, name: '一般高', fan: 1 }, { id: 70, name: '喜相逢', fan: 1 }, { id: 71, name: '连六', fan: 1 }, { id: 72, name: '老少副', fan: 1 },
  { id: 73, name: '幺九刻', fan: 1 }, { id: 74, name: '明杠', fan: 1 }, { id: 75, name: '缺一门', fan: 1 }, { id: 76, name: '无字', fan: 1 },
  { id: 77, name: '边张', fan: 1 }, { id: 78, name: '坎张', fan: 1 }, { id: 79, name: '单调将', fan: 1 }, { id: 80, name: '自摸', fan: 1 }, { id: 81, name: '花牌', fan: 1 },
] as const

export const ROOM_FAN_GROUPS = Array.from(new Set(ROOM_FAN_OPTIONS.map(({ fan }) => fan)))
  .sort((left, right) => left - right)
  .map((fan) => ({ fan, items: ROOM_FAN_OPTIONS.filter((option) => option.fan === fan) }))

export function toggleRoomFan(record: RoundRecord, id: number, minimumFan = 8): RoundRecord {
  if (record.draw || !ROOM_FAN_OPTIONS.some((option) => option.id === id)) return record
  const fanIds = record.fanIds.includes(id)
    ? record.fanIds.filter((value) => value !== id)
    : [...record.fanIds, id]
  const sum = ROOM_FAN_OPTIONS.reduce((total, option) => total + (fanIds.includes(option.id) ? option.fan : 0), 0)
  return { ...record, fanIds, fan: Math.max(minimumFan, sum) }
}

export function roomFanName(record: RoundRecord): string {
  if (record.draw || record.fan <= 0) return '荒庄'
  const names = record.fanIds.map((id) => ROOM_FAN_OPTIONS.find((option) => option.id === id)?.name)
  return names.filter(Boolean).join('/') || '未标记番种'
}
