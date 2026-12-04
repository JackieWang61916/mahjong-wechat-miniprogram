import type { RoomSnapshot } from '../../room/types'

export function roomPagePath(room: Pick<RoomSnapshot, 'roomId' | 'status'>): string {
  const page = room.status === 'waiting' ? 'waiting' : 'scoreboard'
  return `/pages/room/${page}?roomId=${encodeURIComponent(room.roomId)}`
}
