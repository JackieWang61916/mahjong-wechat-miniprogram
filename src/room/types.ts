import type { MatchRecord, RoundRecord } from '../core/matches'

export interface RoomSnapshot {
  roomId: string
  owner: boolean
  viewerSeat: number
  viewerKey: string
  members: Array<{ seat: number; name: string }>
  status: 'waiting' | 'playing' | 'finished'
  version: number
  match: MatchRecord | null
  expiresAt: number
  updatedAt: number
}

interface VersionedRoom {
  roomId: string
  expectedVersion: number
}

export interface RoomActions {
  create: { input: { name: string; operationId: string }; output: RoomSnapshot }
  list: { input: Record<string, never>; output: RoomSnapshot[] }
  get: { input: { roomId: string; knownVersion?: number }; output: { snapshot: RoomSnapshot | null } }
  join: { input: { roomId: string; token?: string; name?: string }; output: RoomSnapshot }
  invite: { input: { roomId: string }; output: { token: string; expiresAt: number; snapshot: RoomSnapshot } }
  seat: { input: VersionedRoom & { from: number; to: number }; output: RoomSnapshot }
  remove: { input: VersionedRoom & { seat: number }; output: RoomSnapshot }
  start: { input: VersionedRoom & { operationId: string }; output: RoomSnapshot }
  record: {
    input: VersionedRoom & { index: number; draft: RoundRecord; operationId: string }
    output: RoomSnapshot
  }
}
