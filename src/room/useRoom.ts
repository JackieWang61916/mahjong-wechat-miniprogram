import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { ref, shallowRef, type Ref } from 'vue'
import { callRoom, getRoomMessage, RoomError } from './client'
import type { RoomScoreDelta, RoomSnapshot } from './types'

type Connection = 'loading' | 'current' | 'offline' | 'unavailable'
const inaccessibleCodes = new Set(['FORBIDDEN', 'NOT_FOUND', 'EXPIRED', 'CONFIG', 'INVALID'])
const pollInterval = 3000
const waitingPollCeiling = 6000

export function roomPollDelay(
  status: RoomSnapshot['status'] | undefined,
  unchangedPolls: number,
  failures: number,
) {
  if (failures > 0) return Math.min(30000, pollInterval * 2 ** failures)
  if (status !== 'waiting') return pollInterval
  return Math.min(waitingPollCeiling, pollInterval * 2 ** Math.min(Math.max(unchangedPolls, 0), 1))
}

export function acceptRoomSnapshot(
  roomId: string,
  current: RoomSnapshot | null,
  incoming: RoomSnapshot,
): RoomSnapshot | null {
  if (incoming.roomId !== roomId) return current
  if (current?.roomId === roomId && current.version > incoming.version) return current
  return incoming
}

export function applyRoomScoreDelta(current: RoomSnapshot | null, delta: RoomScoreDelta): RoomSnapshot | null {
  if (!current || current.roomId !== delta.roomId || current.version + 1 !== delta.version
    || current.match?.id !== delta.matchId || current.status !== 'playing') return null
  const records = [...current.match.records]
  if (delta.index < 0 || delta.index > records.length) return null
  records[delta.index] = delta.record
  return {
    ...current,
    version: delta.version,
    updatedAt: delta.updatedAt,
    expiresAt: delta.expiresAt,
    status: delta.status,
    match: { ...current.match, records },
  }
}

export function useRoom(roomId: Ref<string>) {
  const snapshot = shallowRef<RoomSnapshot | null>(null)
  const connection = ref<Connection>('loading')
  const errorMessage = ref('')
  let timer: ReturnType<typeof setTimeout> | undefined
  let shown = false
  let generation = 0
  let failures = 0
  let unchangedPolls = 0
  let pending: { generation: number; promise: Promise<void> } | undefined

  function apply(incoming: RoomSnapshot) {
    if (incoming.roomId !== roomId.value) return
    snapshot.value = acceptRoomSnapshot(roomId.value, snapshot.value, incoming)
    unchangedPolls = 0
    connection.value = 'current'
    errorMessage.value = ''
  }

  async function fetchCurrent(id: string, requestGeneration: number) {
    const isCurrent = () => shown && generation === requestGeneration && roomId.value === id
    try {
      const known = snapshot.value?.roomId === id ? snapshot.value.version : undefined
      const reply = await callRoom('get', { roomId: id, knownVersion: known })
      if (!isCurrent()) return
      failures = 0
      if (reply.snapshot) apply(reply.snapshot)
      else if (reply.delta) {
        const merged = applyRoomScoreDelta(snapshot.value, reply.delta)
        if (merged) {
          snapshot.value = merged
          unchangedPolls = 0
          connection.value = 'current'
          errorMessage.value = ''
        } else {
          const full = await callRoom('get', { roomId: id })
          if (!isCurrent()) return
          if (full.snapshot) apply(full.snapshot)
          else throw new RoomError('OFFLINE', '房间增量无法合并，请重试。')
        }
      } else {
        unchangedPolls++
        connection.value = 'current'
        errorMessage.value = ''
      }
    } catch (error) {
      if (!isCurrent()) return
      if (error instanceof RoomError && inaccessibleCodes.has(error.code)) {
        connection.value = 'unavailable'
        snapshot.value = null
      } else {
        failures += 1
        connection.value = 'offline'
      }
      errorMessage.value = getRoomMessage(error)
    } finally {
      if (pending?.generation === requestGeneration) pending = undefined
      if (isCurrent() && connection.value !== 'unavailable' && snapshot.value?.status !== 'finished') {
        const delay = roomPollDelay(snapshot.value?.status, unchangedPolls, failures)
        timer = setTimeout(() => { void refresh() }, delay)
      }
    }
  }

  function refresh(): Promise<void> {
    if (!shown || !roomId.value) return Promise.resolve()
    if (pending?.generation === generation) return pending.promise
    clearTimeout(timer)
    const promise = fetchCurrent(roomId.value, generation)
    pending = { generation, promise }
    return promise
  }

  function pause() {
    shown = false
    generation += 1
    clearTimeout(timer)
  }

  onShow(() => {
    shown = true
    failures = 0
    unchangedPolls = 0
    void refresh()
  })
  onHide(pause)
  onUnload(pause)

  return { snapshot, connection, errorMessage, refresh, apply }
}
