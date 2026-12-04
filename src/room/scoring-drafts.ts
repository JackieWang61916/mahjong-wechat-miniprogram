import type { RoundRecord } from '../core/matches'
import type { RoomRoundFields, RoundOutcome } from './scoring'

export interface PendingRoomRound {
  operationId: string
  expectedVersion: number
  draft: RoundRecord
}

export interface RoomScoreDraft {
  index: number
  version: number
  outcome: RoundOutcome | ''
  fields: RoomRoundFields
  pending?: PendingRoomRound
  needsReview?: boolean
}

const simulatorDrafts = new Map<string, RoomScoreDraft>()

function isSimulator(): boolean {
  return uni.getDeviceInfo?.()?.platform === 'devtools'
}

export function loadRoomDraft(key: string): RoomScoreDraft | null {
  const draft = (isSimulator() ? simulatorDrafts.get(key) : uni.getStorageSync(key)) as RoomScoreDraft | undefined
  if (!draft || !Number.isInteger(draft.index) || !Number.isInteger(draft.version)
    || !Array.isArray(draft.fields?.fanIds) || !Array.isArray(draft.fields?.adjustments)) return null
  return draft
}

export function saveRoomDraft(key: string, draft: RoomScoreDraft | null): void {
  if (isSimulator()) {
    if (draft) simulatorDrafts.set(key, JSON.parse(JSON.stringify(draft)) as RoomScoreDraft)
    else simulatorDrafts.delete(key)
  } else if (draft) {
    uni.setStorageSync(key, draft)
  } else {
    uni.removeStorageSync(key)
  }
}
