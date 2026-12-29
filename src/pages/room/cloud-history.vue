<script setup lang="ts">
import { computed, ref, shallowRef, triggerRef, watch, type ShallowRef } from 'vue'
import { onHide, onPageScroll, onReachBottom, onShow, onUnload } from '@dcloudio/uni-app'
import { showMessage } from '../../adapters/feedback'
import { emptyMatch, loadMatches, updateMatch } from '../../adapters/storage'
import { clearPenaltyDraft, formatTimestamp, roundLabels, scoreSummary, WINDS, type MatchRecord } from '../../core/matches'
import { callRoom, getRoomMessage, RoomError } from '../../room/client'
import type { ArchiveSummary, PersonalMatchBackup, RoomActions } from '../../room/types'
import { roomPagePath } from './page-path'
import { adjustHistoryScrollAfterRemoval, projectHistoryWindow } from './history-window'
import { penaltyLabel, signedPoints } from '../../components/penalty-labels'
import { shareScorecard } from '../../scorecard/share'
import { hasScorecard } from '../../scorecard/report'

type HistoryPage = RoomActions['historyPage']['output']
type MatchInfo = Omit<ArchiveSummary['match'], 'roundCount'>
const active = ref<HistoryPage['kind']>('personal')
const localMatches = shallowRef<MatchRecord[]>([])
const selectingLocal = ref(false)
const personal = shallowRef<PersonalMatchBackup[]>([])
const archives = shallowRef<ArchiveSummary[]>([])
const sharingRoom = ref('')
const expanded = ref('')
const selectingBackups = ref(false)
const selectedBackups = shallowRef<PersonalMatchBackup[]>([])
const selectedIds = computed(() => selectedBackups.value.map((item) => item.match.id))
const renamingBackup = shallowRef<PersonalMatchBackup>()
const renamingId = computed(() => renamingBackup.value?.match.id)
const renameDraft = ref('')
const renameError = ref('')
const searchDate = ref('')
const searchPlayer = ref('')
const filter = ref({ date: '', player: '' })
const loading = ref(false)
const historyError = ref('')
const localError = ref('')
const saving = ref(false)
const personalCursor = ref<string>()
const archiveCursor = ref<string>()
const legacyPageSize = 20
const deleteLimit = 20
const displayBatch = 20
const displayLimit = ref(displayBatch)
const windowEstimate = 150
const windowSlots = 8
const windowOverscan = 2
const windowThreshold = windowSlots
const personalScrollTop = ref(0)
const archiveScrollTop = ref(0)
const personalHeights = ref(new Map<number, number>())
const archiveHeights = ref(new Map<number, number>())
const listRevision = ref(0)
const filtering = computed(() => Boolean(filter.value.date || filter.value.player))
const searching = computed(() => filtering.value && loading.value)
let legacyHistory = false
let historyRequest = 0
let viewGeneration = 0
let visible = false

const personalCardsAll = computed(() => personal.value.map((backup) => ({
  id: backup.match.id, version: backup.version, backedUpAt: backup.backedUpAt,
  ...card(backup.match), time: dateLabel(backup.backedUpAt),
})))
const archiveCardsAll = computed(() => archives.value.map((room) => ({
  roomId: room.roomId, path: roomPagePath(room), ...card(room.match), time: dateLabel(room.match.endTime),
})))
const personalWindowActive = computed(() => personalCardsAll.value.length > windowThreshold)
const archiveWindowActive = computed(() => archiveCardsAll.value.length > windowThreshold)
const personalWindow = computed(() => projectHistoryWindow(personalCardsAll.value, personalScrollTop.value, personalHeights.value,
  { estimate: windowEstimate, slotCount: windowSlots, overscan: windowOverscan }))
const archiveWindow = computed(() => projectHistoryWindow(archiveCardsAll.value, archiveScrollTop.value, archiveHeights.value,
  { estimate: windowEstimate, slotCount: windowSlots, overscan: windowOverscan }))
const personalRenderRows = computed(() => personalWindowActive.value
  ? personalWindow.value.rows.map(({ row, index, slot }) => ({ row, index, slot }))
  : personalCardsAll.value.slice(0, displayLimit.value).map((row, index) => ({ row, index, slot: index })))
const archiveRenderRows = computed(() => archiveWindowActive.value
  ? archiveWindow.value.rows.map(({ row, index, slot }) => ({ row, index, slot }))
  : archiveCardsAll.value.slice(0, displayLimit.value).map((row, index) => ({ row, index, slot: index })))

let windowMeasureTimer: ReturnType<typeof setTimeout> | undefined
function measureWindowRows() {
  if (typeof uni.createSelectorQuery !== 'function') return
  clearTimeout(windowMeasureTimer)
  windowMeasureTimer = setTimeout(() => {
    try {
      uni.createSelectorQuery().selectAll('.history-window-card').boundingClientRect((rects) => {
        const rows = active.value === 'personal' ? personalRenderRows.value : archiveRenderRows.value
        const target = active.value === 'personal' ? personalHeights : archiveHeights
        if (!Array.isArray(rects)) return
        let next: Map<number, number> | undefined
        rects.forEach((rect, index) => {
          const row = rows[index]
          if (row && rect?.height && target.value.get(row.index) !== rect.height) {
            next ??= new Map(target.value)
            next.set(row.index, rect.height)
          }
        })
        if (next) target.value = next
      }).exec()
    } catch {}
  }, 0)
}

function restoreWindowScroll(scrollTop: number) {
  if (typeof uni.pageScrollTo !== 'function') return
  setTimeout(() => {
    try { uni.pageScrollTo({ scrollTop, duration: 0 }) } catch {}
  }, 0)
}

onPageScroll(({ scrollTop }) => {
  const current = Math.max(0, scrollTop || 0)
  if (active.value === 'personal' && personalWindowActive.value) personalScrollTop.value = current
  if (active.value === 'archive' && archiveWindowActive.value) archiveScrollTop.value = current
  measureWindowRows()
})
watch([personalRenderRows, archiveRenderRows, expanded], measureWindowRows)

onReachBottom(() => {
  const items = active.value === 'personal' ? personal.value : archives.value
  if (items.length >= displayLimit.value) displayLimit.value += displayBatch
})

const detail = computed(() => {
  if (!expanded.value) return
  const match = personal.value.find((item) => item.match.id === expanded.value)?.match
  if (!match) return
  const penalties = match.records.flatMap((record, index) =>
    (record.penalties ?? []).map(p => ({
      title: roundLabels[index] + ' · ' + match.names[p.seat] + ' · ' + penaltyLabel(p.kind),
      changes: p.changes.map(signedPoints),
    })))
  return { match, scores: scoreSummary(match.records), penalties }
})

onShow(() => {
  visible = true
  viewGeneration++
  listRevision.value++
  void loadHistory()
  if (selectingLocal.value) readLocalMatches()
  measureWindowRows()
})

function invalidateView() {
  viewGeneration++
  if (visible) listRevision.value++
  historyRequest++
  loading.value = false
}

function leaveView() {
  visible = false
  clearTimeout(windowMeasureTimer)
  invalidateView()
  cancelRename()
}

onHide(leaveView)
onUnload(leaveView)

function selectTab(tab: typeof active.value) {
  if (tab === active.value) return
  invalidateView()
  endSelection()
  cancelRename()
  active.value = tab
  refreshFromHeader()
}

function matchDate(match: MatchInfo) {
  const timestamp = match.createdAt || match.startTime || match.endTime
  return timestamp > 0 ? formatTimestamp(timestamp).slice(0, 10) : ''
}

function matchesFilter(match: MatchRecord, current: typeof filter.value) {
  return (!current.date || matchDate(match) === current.date)
    && (!current.player || match.names.some((name) => name.toLowerCase().includes(current.player)))
}

function setSearchDate(event: { detail: { value: string | string[] } }) {
  if (typeof event.detail.value === 'string') searchDate.value = event.detail.value
}

function applySearch() {
  if (saving.value) return
  invalidateView()
  endSelection()
  cancelRename()
  expanded.value = ''
  filter.value = { date: searchDate.value, player: searchPlayer.value.trim() }
  personal.value = []
  archives.value = []
  personalCursor.value = undefined
  archiveCursor.value = undefined
  refreshFromHeader()
}

function clearSearch() {
  searchDate.value = ''
  searchPlayer.value = ''
  applySearch()
}

function refreshFromHeader() {
  displayLimit.value = displayBatch
  personalScrollTop.value = 0
  archiveScrollTop.value = 0
  personalHeights.value = new Map()
  archiveHeights.value = new Map()
  void loadHistory()
}

// 旧函数只支持个人游标和归档偏移量，筛选仍按原规则在本机执行。
async function legacyPage(kind: HistoryPage['kind'], cursor: string | undefined, query: typeof filter.value): Promise<HistoryPage> {
  const current = { ...query, player: query.player.toLowerCase() }
  if (kind === 'personal') {
    const page = await callRoom('listPersonal', cursor ? { cursor } : {})
    return { kind, items: page.items.filter((item) => matchesFilter(item.match, current)), nextCursor: page.nextCursor }
  }
  const offset = Number(cursor || 0)
  const rooms = await callRoom('archiveList', { offset })
  const items: ArchiveSummary[] = []
  for (const { roomId, match } of rooms) {
    if (!match || !matchesFilter(match, current)) continue
    const { name, names, createdAt, startTime, endTime, records } = match
    items.push({ roomId, status: 'finished', match: { name, names, createdAt, startTime, endTime, roundCount: records.length } })
  }
  return { kind, items, nextCursor: rooms.length === legacyPageSize ? String(offset + rooms.length) : undefined }
}

function pageBuffer<T>(list: ShallowRef<T[]>, key: (item: T) => string, more: boolean) {
  const rows = more ? list.value.slice() : []
  const positions = new Map(rows.map((item, index) => [key(item), index]))
  // 刷新时保留旧结果直至成功，断网仍可查看和恢复。新搜索可逐页显示。
  const stream = !list.value.length
  return (items: T[], done: boolean) => {
    let changed = false
    let replaced = false
    for (const item of items) {
      const id = key(item)
      const index = positions.get(id) ?? rows.length
      if (more && index < list.value.length) continue
      if (index < rows.length) replaced = true
      positions.set(id, index)
      rows[index] = item
      if (index < displayLimit.value) changed = true
    }
    if (done || (stream && changed)) {
      // 追加不会改变已有行的含义。替换同 ID 的版本时，丢弃旧视图排队中的点击。
      if (!more && (!stream || replaced)) listRevision.value++
      if (more) {
        displayLimit.value = Math.max(displayLimit.value, rows.length)
      } else if (!stream && displayLimit.value > displayBatch &&
          (list.value.length !== rows.length || rows.some((item, i) => key(item) !== key(list.value[i])))) {
        displayLimit.value = displayBatch
      }
      if (list.value === rows) triggerRef(list)
      else list.value = rows
    }
    return positions
  }
}

async function loadHistory(more = false): Promise<void> {
  const kind = active.value
  const isPersonal = kind === 'personal'
  const next = isPersonal ? personalCursor : archiveCursor
  if (more && (loading.value || !next.value)) return
  const request = ++historyRequest
  const current = filter.value
  const scanAll = filtering.value
  const appendPersonal = pageBuffer(personal, (item) => item.match.id, more && isPersonal)
  const appendArchives = pageBuffer(archives, (room) => room.roomId, more && !isPersonal)
  let cursor = more ? next.value : undefined
  loading.value = true
  historyError.value = ''
  try {
    while (request === historyRequest) {
      const page = legacyHistory
        ? await legacyPage(kind, cursor, current)
        : await callRoom('historyPage', { kind, ...current, ...(cursor ? { cursor } : {}) })
      if (request !== historyRequest) return
      if (page.kind !== kind || (page.nextCursor && page.nextCursor === cursor)) throw new Error('Invalid history page')
      const done = !scanAll || !page.nextCursor
      if (page.kind === 'personal') {
        const ids = appendPersonal(page.items, done)
        if (done) {
          selectedBackups.value = selectedBackups.value.filter((item) => ids.has(item.match.id))
          if (renamingId.value && !ids.has(renamingId.value)) cancelRename()
        }
      } else {
        appendArchives(page.items, done)
      }
      if (done) {
        next.value = page.nextCursor
        return
      }
      cursor = page.nextCursor
    }
  } catch (error) {
    if (request !== historyRequest) return
    if (!legacyHistory && error instanceof RoomError && error.code === 'INVALID' && error.message === '房间操作无效') {
      legacyHistory = true
      // 云函数回退后旧归档接口只接受偏移量，不能沿用排序键。
      archiveCursor.value = undefined
      return loadHistory()
    }
    historyError.value = getRoomMessage(error)
  } finally {
    if (request === historyRequest) loading.value = false
  }
}

function readLocalMatches() {
  listRevision.value++
  localError.value = ''
  try {
    localMatches.value = loadMatches()
  } catch {
    localMatches.value = []
    localError.value = '读取本机对局失败，请重试。'
  }
}

function toggleLocalSelection() {
  selectingLocal.value = !selectingLocal.value
  if (selectingLocal.value) readLocalMatches()
}

function confirmAction(title: string, content: string, confirmText: string): Promise<boolean> {
  return new Promise((resolve) => {
    uni.showModal({ title, content, confirmText, success: (result) => resolve(result.confirm), fail: () => resolve(false) })
  })
}

function dateLabel(timestamp: number) {
  return timestamp > 0 ? formatTimestamp(timestamp) : '未记录时间'
}

function playerNames(match: MatchInfo) {
  return WINDS.map((wind, seat) => displayText(match.names[seat] || wind, 20)).join(' · ')
}

function displayText(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function card(match: MatchRecord | ArchiveSummary['match']) {
  return {
    title: displayText(match.name || dateLabel(match.createdAt), 32),
    players: playerNames(match),
    rounds: 'roundCount' in match ? match.roundCount : match.records.length,
    date: matchDate(match),
  }
}

async function backupToCloud(match: MatchRecord, generation: number) {
  match = clearPenaltyDraft(match)
  try {
    return await callRoom('backupPersonal', { match })
  } catch (error) {
    if (!(error instanceof RoomError) || error.code !== 'CONFLICT') throw error
    if (generation !== viewGeneration) return
    const remote = await callRoom('getPersonal', { matchId: match.id })
    if (generation !== viewGeneration) return
    if (!remote) throw error
    const confirmed = await confirmAction(
      '更新云端备份？',
      '云端版本备份于 ' + dateLabel(remote.backedUpAt) + '，共 ' + remote.match.records.length
        + ' 盘。本机版本有 ' + match.records.length + ' 盘。更新会替换当前云端备份。',
      '更新备份',
    )
    if (confirmed && generation === viewGeneration) {
      return callRoom('backupPersonal', { match, expectedVersion: remote.version })
    }
  }
}

async function backupMatch(match: MatchRecord) {
  if (saving.value) return
  const generation = viewGeneration
  saving.value = true
  try {
    const confirmed = await confirmAction(
      '备份这局对局？',
      (match.name || dateLabel(match.createdAt)) + ' · ' + match.records.length + ' 盘。选手称呼和比分将保存到你的个人云备份。',
      '备份',
    )
    if (!confirmed || generation !== viewGeneration) return
    const saved = await backupToCloud(match, generation)
    if (!saved) return
    if (visible && active.value === 'personal') void loadHistory()
    if (generation === viewGeneration) showMessage('已备份到云端')
  } catch (error) {
    if (generation === viewGeneration) {
      showMessage(error instanceof RoomError && error.code === 'CONFLICT'
        ? '云端版本已变化，请重新核对后再备份。'
        : getRoomMessage(error))
    }
  } finally {
    saving.value = false
  }
}

function backupRevision(backup: PersonalMatchBackup) {
  return { matchId: backup.match.id, expectedVersion: backup.version, backedUpAt: backup.backedUpAt }
}

function endSelection() {
  selectingBackups.value = false
  selectedBackups.value = []
}

function toggleSelectionMode() {
  listRevision.value++
  // 页首切换批量管理会改动每张卡片的操作区。后续卡片仍从缓存触底显示。
  displayLimit.value = displayBatch
  if (selectingBackups.value) endSelection()
  else {
    cancelRename()
    expanded.value = ''
    selectingBackups.value = true
  }
}

function toggleSelected(backup: PersonalMatchBackup) {
  if (saving.value) return
  if (selectedIds.value.includes(backup.match.id)) {
    selectedBackups.value = selectedBackups.value.filter((item) => item.match.id !== backup.match.id)
  } else if (selectedIds.value.length >= deleteLimit) {
    showMessage(`每次最多选择 ${deleteLimit} 局`)
  } else {
    selectedBackups.value = [...selectedBackups.value, backup]
  }
}

function startRename(backup: PersonalMatchBackup) {
  listRevision.value++
  renamingBackup.value = backup
  renameDraft.value = backup.match.name
  renameError.value = ''
}

function cancelRename() {
  if (renamingBackup.value) listRevision.value++
  renamingBackup.value = undefined
  renameDraft.value = ''
  renameError.value = ''
}

// 固定面板监听器，避免 uni-app 将行序号与 ID 拼入每个事件名。
type HistoryTap = {
  target: { dataset?: { action?: string; id?: string; index?: number | string } }
  currentTarget: { dataset: { revision: number | string } }
  mark?: { id: string; version: number | string; time: number | string }
}

function tapHistory({ target, currentTarget, mark }: HistoryTap) {
  const { action, id: targetId, index } = target.dataset || {}
  if (!action || !visible || saving.value || Number(currentTarget.dataset.revision) !== listRevision.value) return
  if (active.value === 'archive') {
    if (!targetId || !archiveCardsAll.value.some(room => room.roomId === targetId)) return
    if (action === 'hide') void hideArchive(targetId)
    else if (action === 'room-report') void shareArchive(targetId)
    return
  }
  const position = Number(index)
  if (!Number.isInteger(position)) return
  if (action === 'backup') {
    const match = localMatches.value[position]
    if (selectingLocal.value && match && match.id === targetId) void backupMatch(match)
    return
  }
  // 索引只用于定位本代卡片。微信的 mark 在整个卡片上共享，长 ID 和版本只需传一次。
  const row = personalCardsAll.value[position]
  if (!row) return
  const { id } = row
  const backup = personal.value.find((item) => item.match.id === id)
  if (!backup) return
  if (mark && (mark.id !== id || Number(mark.version) !== row.version || Number(mark.time) !== row.backedUpAt)) return
  if (selectingBackups.value) {
    if (action === 'select') toggleSelected(backup)
  } else if (renamingId.value === id) {
    if (action === 'save') void renameBackup()
    if (action === 'cancel') cancelRename()
  } else if (action === 'detail') expanded.value = expanded.value === id ? '' : id
  else if (action === 'report' && expanded.value === id) {
    const generation = viewGeneration
    void shareScorecard(backup.match, () => visible && generation === viewGeneration && expanded.value === id)
  }
  else if (action === 'restore') void restoreMatch(backup.match)
  else if (action === 'rename') startRename(backup)
  else if (action === 'delete') void deleteBackups([backup])
}

function editRename(event: Event) {
  const { id, revision } = (event.currentTarget as HTMLElement).dataset
  if (!visible || saving.value || id !== renamingId.value || Number(revision) !== listRevision.value) return
  const value = (event as CustomEvent<{ value: string }>).detail?.value
  if (typeof value === 'string') renameDraft.value = value
  if (event.type === 'confirm') void renameBackup()
}

async function renameBackup() {
  const backup = renamingBackup.value
  if (saving.value || !backup) return
  const name = renameDraft.value.trim()
  if (!name) {
    renameError.value = '请输入对局名称。'
    return
  }
  const generation = viewGeneration
  saving.value = true
  renameError.value = ''
  try {
    const saved = await callRoom('renamePersonal', { ...backupRevision(backup), name })
    if (generation === viewGeneration) {
      personal.value = personal.value.map((item) => item.match.id === saved.match.id ? saved : item)
      cancelRename()
      showMessage('已重命名')
    }
    if (visible && active.value === 'personal') void loadHistory()
  } catch (error) {
    if (generation !== viewGeneration) return
    if (error instanceof RoomError && error.code === 'CONFLICT') {
      cancelRename()
      showMessage('云端备份已变化，请核对后重试。')
      void loadHistory()
    } else if (error instanceof RoomError && error.code === 'NOT_FOUND') {
      cancelRename()
      showMessage(getRoomMessage(error))
      void loadHistory()
    } else {
      renameError.value = getRoomMessage(error)
    }
  } finally {
    saving.value = false
  }
}

async function deleteBackups(rows: PersonalMatchBackup[]) {
  if (saving.value || !rows.length) return
  const generation = viewGeneration
  saving.value = true
  try {
    const title = rows.length === 1 ? '删除云端备份？' : `删除选中的 ${rows.length} 份云端备份？`
    const confirmed = await confirmAction(title, '删除后无法用这些备份恢复。本机历史对局会保留。', '删除')
    if (!confirmed || generation !== viewGeneration) return
    await callRoom('deletePersonal', { items: rows.map(backupRevision) })
    if (generation === viewGeneration) {
      listRevision.value++
      const removed = new Set(rows.map((item) => item.match.id))
      const before = personalCardsAll.value
      const removedIndices = before.flatMap((item, index) => removed.has(item.id) ? [index] : [])
      const nextScrollTop = adjustHistoryScrollAfterRemoval(
        personalScrollTop.value,
        personalWindowActive.value ? personalWindow.value.start : 0,
        removedIndices,
        personalHeights.value,
        windowEstimate,
      )
      displayLimit.value = displayBatch
      personal.value = personal.value.filter((item) => !removed.has(item.match.id))
      // 删除会让后续记录的索引前移，丢弃旧测量，避免把展开高度套到错误记录。
      personalHeights.value = new Map()
      personalScrollTop.value = nextScrollTop
      restoreWindowScroll(nextScrollTop)
      if (removed.has(expanded.value)) expanded.value = ''
      endSelection()
      showMessage('已删除云端备份')
    }
    if (visible && active.value === 'personal') void loadHistory()
  } catch (error) {
    if (generation !== viewGeneration) return
    if (error instanceof RoomError && error.code === 'CONFLICT') {
      selectedBackups.value = []
      showMessage('云端备份已变化，请核对后重试。')
      void loadHistory()
    } else {
      showMessage(getRoomMessage(error))
    }
  } finally {
    saving.value = false
  }
}

function deleteSelection() {
  void deleteBackups(selectedBackups.value)
}

// 归档列表只有摘要。点击时沿用房间成员的查分权限，切页或移除后丢弃迟到的结果。
async function shareArchive(roomId: string) {
  if (sharingRoom.value) return
  const generation = viewGeneration
  const current = () => visible && generation === viewGeneration && archives.value.some(row => row.roomId === roomId)
  sharingRoom.value = roomId
  try {
    const { snapshot } = await callRoom('get', { roomId })
    if (!current()) return
    if (snapshot?.roomId !== roomId || snapshot.status !== 'finished' || !hasScorecard(snapshot.match)) {
      showMessage('未能读取已完局的比分，请刷新后重试')
      return
    }
    await shareScorecard(snapshot.match, current)
  } catch (error) {
    if (current()) showMessage(getRoomMessage(error))
  } finally {
    sharingRoom.value = ''
  }
}

async function hideArchive(roomId: string) {
  if (saving.value) return
  const generation = viewGeneration
  saving.value = true
  try {
    const confirmed = await confirmAction(
      '移出我的房间归档？',
      '此对局将从你的归档列表移除。同局其他参赛者仍可回看。',
      '移除',
    )
    if (!confirmed || generation !== viewGeneration) return
    await callRoom('hideArchive', { roomId })
    if (generation === viewGeneration) {
      const before = archiveCardsAll.value
      const removedIndex = before.findIndex((item) => item.roomId === roomId)
      const nextScrollTop = adjustHistoryScrollAfterRemoval(
        archiveScrollTop.value,
        archiveWindowActive.value ? archiveWindow.value.start : 0,
        removedIndex < 0 ? [] : [removedIndex],
        archiveHeights.value,
        windowEstimate,
      )
      displayLimit.value = displayBatch
      archives.value = archives.value.filter((item) => item.roomId !== roomId)
      archiveHeights.value = new Map()
      archiveScrollTop.value = nextScrollTop
      restoreWindowScroll(nextScrollTop)
      showMessage('已移出我的归档')
    }
    if (visible && active.value === 'archive') void loadHistory()
  } catch (error) {
    if (generation === viewGeneration) showMessage(getRoomMessage(error))
  } finally {
    saving.value = false
  }
}

function matchContent(match: MatchRecord) {
  return JSON.stringify([
    match.name, match.createdAt, match.startTime, match.endTime, match.names,
    match.records.map((row) => [row.adjustments, row.fan, row.winner, row.discarder, row.draw, row.fanIds,
      (row.penalties ?? []).map(p => [p.seat, p.kind, p.changes])]),
  ])
}

async function restoreMatch(match: MatchRecord) {
  if (saving.value) return
  const generation = viewGeneration
  saving.value = true
  try {
    const content = matchContent(match)
    const identical = (item: MatchRecord) => item.name === match.name
      && item.createdAt === match.createdAt && item.startTime === match.startTime && item.endTime === match.endTime
      && item.records.length === match.records.length && matchContent(item) === content
    const local = loadMatches()
    const sameId = local.find((item) => item.id === match.id)
    if (local.some(identical)) {
      showMessage('这份对局已在本机')
      return
    }
    const confirmed = await confirmAction(
      sameId ? '另存这份云备份？' : '恢复到本机？',
      sameId ? '本机有同一对局的不同记录。恢复后会在「历史对局」中新增一份副本。'
        : '将在「历史对局」中新增这份对局。',
      sameId ? '另存副本' : '恢复',
    )
    if (!confirmed || generation !== viewGeneration) return
    const latest = loadMatches()
    const current = latest.find((item) => item.id === match.id)
    if (latest.some(identical)) {
      showMessage('这份对局已在本机')
      return
    }
    if (current && !sameId) {
      showMessage('本机记录已变化，请重新选择恢复。')
      return
    }
    updateMatch(sameId ? { ...match, id: emptyMatch().id } : match)
    if (selectingLocal.value) readLocalMatches()
    showMessage(sameId ? '已另存到历史对局' : '已恢复到历史对局')
  } catch {
    showMessage('恢复到本机失败，请重试。')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <view class="room-entry-page" :data-revision="listRevision" @tap="tapHistory">
    <view class="history-tabs">
      <button class="room-button" :class="{ primary: active === 'personal' }" :disabled="saving" @tap="selectTab('personal')">个人备份</button>
      <button class="room-button" :class="{ primary: active === 'archive' }" :disabled="saving" @tap="selectTab('archive')">房间归档</button>
    </view>

    <view class="room-entry-panel">
      <view class="history-filter-fields">
        <picker mode="date" :value="searchDate" :disabled="saving" @change="setSearchDate">
          <view class="room-name-input history-date-input" :class="{ 'history-date-placeholder': !searchDate }">
            {{ searchDate || '选择对局日期' }}
          </view>
        </picker>
        <input v-model="searchPlayer" class="room-name-input" :disabled="saving" :maxlength="200"
          placeholder="按选手姓名搜索" confirm-type="search" @confirm="applySearch" />
      </view>
      <view class="history-actions">
        <button class="room-button compact" :disabled="saving || searching" @tap="applySearch">搜索</button>
        <button class="room-button compact" :disabled="saving || (!filtering && !searchDate && !searchPlayer)"
          @tap="clearSearch">重置</button>
      </view>
    </view>

    <template v-if="active === 'personal'">
      <view class="room-entry-panel">
        <button class="room-button primary" :disabled="saving" @tap="toggleLocalSelection">
          {{ selectingLocal ? '收起本机对局' : '备份本机对局' }}
        </button>
        <template v-if="selectingLocal">
          <text v-if="localError" class="room-error" aria-live="polite">{{ localError }}</text>
          <text v-else-if="!localMatches.length" class="room-meta room-empty">本机还没有对局。</text>
          <view v-for="(match, index) in localMatches" :key="match.id" class="history-card">
            <text class="history-name">{{ match.name || dateLabel(match.createdAt) }}</text>
            <text class="room-meta">{{ playerNames(match) }} · {{ match.records.length }} 盘</text>
            <button class="room-button compact" :disabled="saving" data-action="backup" :data-id="match.id" :data-index="index">备份</button>
          </view>
        </template>
      </view>

      <view class="room-entry-panel">
        <view class="room-section-header">
          <text class="room-section-title">我的云备份</text>
          <view class="history-tools">
            <button class="room-button compact" :disabled="saving || loading || (!selectingBackups && !personal.length)"
              @tap="toggleSelectionMode">{{ selectingBackups ? '取消选择' : '批量管理' }}</button>
            <button class="room-button compact" :disabled="saving || loading" @tap="refreshFromHeader">刷新</button>
          </view>
        </view>
        <view v-if="selectingBackups" class="room-section-header history-selection">
          <text class="room-meta">已选择 {{ selectedIds.length }}/{{ deleteLimit }}</text>
          <button class="room-button compact danger" :disabled="saving || loading || !selectedIds.length"
            @tap="deleteSelection">删除所选</button>
        </view>
        <text v-if="historyError" class="room-error" aria-live="polite">{{ historyError }}</text>
        <text v-else-if="searching || (loading && !personal.length)" class="room-meta room-empty" aria-live="polite">
          {{ searching ? '正在搜索…' : '正在读取备份…' }}
        </text>
        <text v-else-if="!personal.length" class="room-meta room-empty">
          {{ filtering ? '未找到符合条件的对局。' : '还没有个人云备份。' }}
        </text>
        <view class="history-window-anchor"></view>
        <view class="history-window-spacer" :style="{ height: (personalWindowActive ? personalWindow.topHeight : 0) + 'px' }"></view>
        <template v-for="entry in personalRenderRows" :key="entry.slot">
        <view class="history-card history-window-card" :data-window-index="entry.index"
          :mark:id="entry.row.id" :mark:version="entry.row.version" :mark:time="entry.row.backedUpAt">
          <text class="history-name">{{ entry.row.title }}</text>
          <text class="room-meta">{{ entry.row.players }} · {{ entry.row.rounds }} 盘</text>
          <text v-if="!!entry.row.date" class="room-meta">对局日期 {{ entry.row.date }}</text>
          <text class="room-meta">备份于 {{ entry.row.time }}</text>
          <button v-if="selectingBackups" class="room-button compact" :class="{ primary: selectedIds.includes(entry.row.id) }"
            :aria-pressed="selectedIds.includes(entry.row.id)" :disabled="saving" data-action="select" :data-index="entry.index">
            {{ selectedIds.includes(entry.row.id) ? '已选' : '选择' }}
          </button>
          <view v-else-if="renamingId === entry.row.id" class="history-rename">
            <input key="rename" :value="renameDraft" class="room-name-input" placeholder="对局名称" :maxlength="200" :disabled="saving"
              confirm-type="done" :data-id="entry.row.id" :data-revision="listRevision" @input="editRename" @confirm="editRename" />
            <text v-if="renameError" class="room-error" aria-live="polite">{{ renameError }}</text>
            <view class="history-actions">
              <button class="room-button compact primary" :disabled="saving" data-action="save" :data-index="entry.index">保存名称</button>
              <button class="room-button compact" :disabled="saving" data-action="cancel" :data-index="entry.index">取消</button>
            </view>
          </view>
          <view v-else class="history-actions">
            <button class="room-button compact" :disabled="saving" data-action="detail" :data-index="entry.index">
              {{ expanded === entry.row.id ? '收起' : '查看' }}
            </button>
            <button class="room-button compact" :disabled="saving" data-action="restore" :data-index="entry.index">恢复到本机</button>
            <button class="room-button compact" :disabled="saving" data-action="rename" :data-index="entry.index">重命名</button>
            <button class="room-button compact danger" :disabled="saving" data-action="delete" :data-index="entry.index">删除</button>
          </view>
          <view v-if="detail && (detail.match.id === entry.row.id || undefined)" class="history-scores">
            <view class="history-score-row history-score-head">
              <text>盘次</text>
              <text v-for="(wind, seat) in WINDS" :key="wind">{{ detail.match.names[seat] || wind }}</text>
            </view>
            <view v-for="(round, index) in detail.scores.roundScores" :key="index" class="history-score-row">
              <text>{{ roundLabels[index] }}</text>
              <text v-for="(score, seat) in round" :key="seat">{{ score }}</text>
            </view>
            <view class="history-score-row history-score-head">
              <text>合计</text>
              <text v-for="(score, seat) in detail.scores.totals" :key="seat">{{ score }}</text>
            </view>
            <view v-for="(penalty, itemIndex) in detail.penalties" :key="itemIndex" class="history-penalty">
              <text>{{ penalty.title }} · 已计入盘分</text>
              <view class="history-score-row">
                <text>处罚</text><text v-for="(n, seat) in penalty.changes" :key="seat">{{ n }}</text>
              </view>
            </view>
            <button v-if="hasScorecard(detail.match) && !selectingBackups && !renamingId" class="room-button compact scorecard-button"
              :disabled="saving" data-action="report" :data-index="entry.index">成绩单</button>
          </view>
        </view>
        </template>
        <view class="history-window-spacer" :style="{ height: (personalWindowActive ? personalWindow.bottomHeight : 0) + 'px' }"></view>
        <button v-if="!!personalCursor && personal.length <= displayLimit" class="room-button compact full" :loading="loading"
          :disabled="saving || loading" @tap="loadHistory(true)">加载更多</button>
      </view>
    </template>

    <view v-else class="room-entry-panel">
      <view class="room-section-header">
        <text class="room-section-title">房间归档</text>
        <button class="room-button compact" :disabled="saving || loading" @tap="refreshFromHeader">刷新</button>
      </view>
      <text v-if="historyError" class="room-error" aria-live="polite">{{ historyError }}</text>
      <text v-else-if="searching || (loading && !archives.length)" class="room-meta room-empty" aria-live="polite">
        {{ searching ? '正在搜索…' : '正在读取房间归档…' }}
      </text>
      <text v-else-if="!archives.length" class="room-meta room-empty">
        {{ filtering ? '未找到符合条件的对局。' : '还没有已保存的房间对局。' }}
      </text>
      <view class="history-window-anchor"></view>
      <view class="history-window-spacer" :style="{ height: (archiveWindowActive ? archiveWindow.topHeight : 0) + 'px' }"></view>
      <template v-for="entry in archiveRenderRows" :key="entry.slot">
      <view class="history-card history-window-card" :data-window-index="entry.index">
        <navigator class="archive-link" :url="entry.row.path">
          <text class="history-name">{{ entry.row.title }}</text>
          <text class="room-meta">{{ entry.row.players }} · {{ entry.row.rounds }} 盘</text>
          <text v-if="!!entry.row.date" class="room-meta">对局日期 {{ entry.row.date }}</text>
          <text class="room-meta">结束于 {{ entry.row.time }}</text>
        </navigator>
        <view class="history-actions">
          <button v-if="entry.row.rounds > 0" class="room-button compact scorecard-button"
            :disabled="saving || !!sharingRoom" :loading="sharingRoom === entry.row.roomId"
            data-action="room-report" :data-id="entry.row.roomId">成绩单</button>
          <button class="room-button compact danger" :disabled="saving" data-action="hide" :data-id="entry.row.roomId">移出我的归档</button>
        </view>
      </view>
      </template>
      <view class="history-window-spacer" :style="{ height: (archiveWindowActive ? archiveWindow.bottomHeight : 0) + 'px' }"></view>
      <button v-if="!!archiveCursor && archives.length <= displayLimit" class="room-button compact full" :loading="loading"
        :disabled="saving || loading" @tap="loadHistory(true)">加载更多</button>
    </view>
  </view>
</template>

<style scoped src="./entry.css"></style>
<style scoped>
.history-tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12rpx; }
.history-filter-fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: 10rpx; }
.history-date-input { display: flex; align-items: center; }
.history-date-placeholder { color: var(--ui-muted); }
.history-tools { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10rpx; }
.history-selection, .history-rename { margin-top: 12rpx; }
.history-card { display: grid; gap: 6rpx; margin-top: 18rpx; padding: 18rpx; border: 1px solid var(--ui-line); border-radius: 12rpx; background: var(--ui-bg); }
.history-window-spacer { display: block; width: 100%; pointer-events: none; }
.history-name { color: var(--ui-ink); font-size: 28rpx; font-weight: 700; overflow-wrap: anywhere; }
.history-actions { display: flex; flex-wrap: wrap; gap: 10rpx; margin-top: 6rpx; }
.history-actions .scorecard-button, .history-scores .scorecard-button { background: var(--ui-accent-soft); color: var(--ui-accent); }
.history-scores .scorecard-button { width: 100%; border-radius: 0; }
.history-card > .room-button { justify-self: start; margin-top: 6rpx; }
.archive-link { display: grid; gap: 6rpx; }
.archive-link:active { background: var(--ui-accent-soft); }
.history-scores { margin-top: 8rpx; border: 1px solid var(--ui-line); border-radius: 8rpx; overflow: hidden; }
.history-score-row { display: grid; grid-template-columns: minmax(64rpx, 1.25fr) repeat(4, minmax(0, 1fr)); text-align: center; border-bottom: 1px solid var(--ui-line); font-size: 22rpx; font-variant-numeric: tabular-nums; }
.history-score-row:last-child { border-bottom: 0; }
.history-score-row > text { min-width: 0; padding: 10rpx 2rpx; overflow-wrap: anywhere; }
.history-score-head { background: var(--ui-surface); font-weight: 700; }
.history-penalty { background: #fdf5f3; color: #a63830; font-size: 22rpx; padding-top: 10rpx; text-align: center; overflow-wrap: anywhere; }
</style>
