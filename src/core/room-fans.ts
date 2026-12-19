import { FAN_OPTIONS } from './fans'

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
