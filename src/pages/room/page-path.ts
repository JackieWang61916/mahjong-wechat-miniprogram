import type { RoomSnapshot } from '../../room/types'

export const ROOM_JOIN_PAGE = '/pages/room/join'

export function roomPagePath(room: Pick<RoomSnapshot, 'roomId' | 'status'>): string {
  const page = room.status === 'waiting' ? 'waiting' : 'scoreboard'
  return `/pages/room/${page}?roomId=${encodeURIComponent(room.roomId)}`
}

export function roomCodeScene(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 96) return
  try {
    const scene = decodeURIComponent(value)
    if (scene.length === 32 && /^[A-Za-z0-9_-]+$/.test(scene)) return scene
  } catch {
    // Invalid percent encoding cannot be a room code.
  }
}

export function roomCodeFromScanPath(path: unknown): string | undefined {
  if (typeof path !== 'string' || path.length > 512) return
  const [page, query, extra] = path.split('?')
  if (!query || extra !== undefined || (page !== ROOM_JOIN_PAGE && `/${page}` !== ROOM_JOIN_PAGE)) return
  const params = query.split('&').filter((param) => param.startsWith('scene='))
  if (params.length === 1) return roomCodeScene(params[0].slice('scene='.length))
}
