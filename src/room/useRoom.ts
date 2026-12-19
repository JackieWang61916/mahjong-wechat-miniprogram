import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { ref, shallowRef, type Ref } from 'vue'
import { callRoom, getRoomMessage, RoomError } from './client'
import type { RoomSnapshot } from './types'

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
      else {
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
