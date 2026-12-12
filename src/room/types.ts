import type { MatchRecord, RoundRecord } from '../core/matches'

export interface RoomAvatar {
  mime: 'image/jpeg' | 'image/png'
  data: string
}

export interface RoomProfile {
  nickname: string
  avatarUrl?: string
}

export type RoomCodeVersion = 'develop' | 'trial' | 'release'

export interface RoomCode {
  imageUrl: string
  expiresAt: number
}

interface RoomProfileChoice {
  saveProfile?: true
  avatar?: RoomAvatar
}

export interface RoomSnapshot {
  roomId: string
  owner: boolean
  viewerSeat: number
  viewerKey: string
  members: Array<{ seat: number; name: string; avatarUrl?: string }>
  status: 'waiting' | 'playing' | 'finished'
  version: number
  match: MatchRecord | null
  expiresAt: number
  updatedAt: number
  qrExpiresAt?: number
  archived?: true
}

interface VersionedRoom {
  roomId: string
  expectedVersion: number
}

interface RoomOperation extends VersionedRoom {
  operationId: string
}

export interface PersonalMatchBackup {
  match: MatchRecord
  version: number
  backedUpAt: number
}

export interface PersonalBackupRevision {
  matchId: string
  expectedVersion: number
  backedUpAt: number
}

export interface RoomActions {
  getProfile: { input: Record<string, never>; output: RoomProfile | null }
  saveProfile: { input: { nickname: string; avatar?: RoomAvatar }; output: RoomProfile }
  create: { input: { name: string; operationId: string } & RoomProfileChoice; output: RoomSnapshot }
  list: { input: Record<string, never>; output: RoomSnapshot[] }
  get: { input: { roomId: string; knownVersion?: number }; output: { snapshot: RoomSnapshot | null } }
  join: { input: { roomId: string; token?: string; scene?: string; name?: string } & RoomProfileChoice; output: RoomSnapshot }
  getRoomCode: { input: { roomId: string; envVersion: RoomCodeVersion }; output: RoomCode }
  resolveRoomCode: { input: { scene: string }; output: { roomId: string } }
  setAvatar: { input: { roomId: string; avatar: RoomAvatar }; output: RoomSnapshot }
  invite: { input: { roomId: string }; output: { token: string; expiresAt: number; snapshot: RoomSnapshot } }
  seat: { input: VersionedRoom & { from: number; to: number }; output: RoomSnapshot }
  remove: { input: VersionedRoom & { seat: number }; output: RoomSnapshot }
  leave: { input: RoomOperation; output: { roomId: string } }
  dissolve: { input: RoomOperation; output: { roomId: string } }
  start: { input: RoomOperation; output: RoomSnapshot }
  finish: { input: RoomOperation; output: RoomSnapshot }
  record: {
    input: RoomOperation & { index: number; draft: RoundRecord }
    output: RoomSnapshot
  }
  archiveList: { input: { offset?: number }; output: RoomSnapshot[] }
  hideArchive: { input: { roomId: string }; output: { hidden: true } }
  getPersonal: { input: { matchId: string }; output: PersonalMatchBackup | null }
  listPersonal: { input: { cursor?: string }; output: { items: PersonalMatchBackup[]; nextCursor?: string } }
  backupPersonal: { input: { match: MatchRecord; expectedVersion?: number }; output: PersonalMatchBackup }
  renamePersonal: { input: PersonalBackupRevision & { name: string }; output: PersonalMatchBackup }
  deletePersonal: { input: { items: PersonalBackupRevision[] }; output: { deleted: number } }
}
