<script setup lang="ts">
import { computed, ref } from 'vue'
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import { showMessage } from '../../adapters/feedback'
import { emptyMatch, loadMatches, updateMatch } from '../../adapters/storage'
import { formatTimestamp, roundLabels, scoreSummary, WINDS, type MatchRecord } from '../../core/matches'
import { callRoom, getRoomMessage, RoomError } from '../../room/client'
import type { PersonalMatchBackup, RoomSnapshot } from '../../room/types'
import { roomPagePath } from './page-path'

const active = ref<'personal' | 'archive'>('personal')
const localMatches = ref<MatchRecord[]>([])
const selectingLocal = ref(false)
const personal = ref<PersonalMatchBackup[]>([])
const archives = ref<RoomSnapshot[]>([])
const expanded = ref('')
const selectingBackups = ref(false)
const selectedBackups = ref<PersonalMatchBackup[]>([])
const selectedIds = computed(() => selectedBackups.value.map((item) => item.match.id))
const renamingBackup = ref<PersonalMatchBackup>()
const renamingId = computed(() => renamingBackup.value?.match.id)
const renameDraft = ref('')
const renameError = ref('')
const searchDate = ref('')
const searchPlayer = ref('')
const filter = ref({ date: '', player: '' })
const personalLoading = ref(false)
const archiveLoading = ref(false)
const personalError = ref('')
const archiveError = ref('')
const localError = ref('')
const saving = ref(false)
const personalCursor = ref<string>()
const archiveOffset = ref(0)
const moreArchives = ref(false)
const archivePageSize = 20
const deleteLimit = 20
const filtering = computed(() => Boolean(filter.value.date || filter.value.player))
const searching = computed(() => filtering.value && (active.value === 'personal' ? personalLoading.value : archiveLoading.value))
let personalRequest = 0
let archiveRequest = 0
let viewGeneration = 0
let visible = false

const detail = computed(() => {
  const match = personal.value.find((item) => item.match.id === expanded.value)?.match
  return match ? { match, scores: scoreSummary(match.records) } : undefined
})

onShow(() => {
  visible = true
  viewGeneration++
  refreshHistory()
  if (selectingLocal.value) readLocalMatches()
})

function invalidateView() {
  viewGeneration++
  personalRequest++
  archiveRequest++
  personalLoading.value = false
  archiveLoading.value = false
}

function leaveView() {
  visible = false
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
  refreshHistory()
}

function refreshHistory() {
  if (active.value === 'personal') void loadPersonal()
  else void loadArchives()
}

function matchDate(match: MatchRecord) {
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
  filter.value = { date: searchDate.value, player: searchPlayer.value.trim().toLowerCase() }
  personal.value = []
  archives.value = []
  personalCursor.value = undefined
  archiveOffset.value = 0
  moreArchives.value = false
  refreshHistory()
}

function clearSearch() {
  searchDate.value = ''
  searchPlayer.value = ''
  applySearch()
}

async function readHistoryPages<Item, Cursor>(
  read: (cursor: Cursor) => Promise<{ items: Item[]; next?: Cursor }>,
  cursor: Cursor,
  accept: (item: Item) => boolean,
  id: (item: Item) => string,
  isCurrent: () => boolean,
  scanAll: boolean,
) {
  const items = new Map<string, Item>()
  while (isCurrent()) {
    const result = await read(cursor)
    if (!isCurrent()) return
    for (const item of result.items) {
      if (accept(item)) items.set(id(item), item)
    }
    if (!scanAll || result.next === undefined) {
      return { items: [...items.values()], next: result.next }
    }
    if (result.next === cursor) throw new Error('History cursor did not advance')
    cursor = result.next
  }
}

async function loadPersonal(more = false) {
  if (more && (personalLoading.value || !personalCursor.value)) return
  const request = ++personalRequest
  const current = filter.value
  personalLoading.value = true
  personalError.value = ''
  try {
    const result = await readHistoryPages(
      async (cursor: string | undefined) => {
        const page = await callRoom('listPersonal', cursor ? { cursor } : {})
        return { items: page.items, next: page.nextCursor }
      },
      more ? personalCursor.value : undefined,
      (item) => matchesFilter(item.match, current),
      (item) => item.match.id,
      () => request === personalRequest,
      Boolean(current.date || current.player),
    )
    if (!result || request !== personalRequest) return
    const loadedIds = new Set(personal.value.map((item) => item.match.id))
    personal.value = more
      ? [...personal.value, ...result.items.filter((item) => !loadedIds.has(item.match.id))]
      : result.items
    personalCursor.value = result.next
    const currentIds = new Set(personal.value.map((item) => item.match.id))
    selectedBackups.value = selectedBackups.value.filter((item) => currentIds.has(item.match.id))
    if (renamingId.value && !currentIds.has(renamingId.value)) cancelRename()
  } catch (error) {
    if (request === personalRequest) personalError.value = getRoomMessage(error)
  } finally {
    if (request === personalRequest) personalLoading.value = false
  }
}

async function loadArchives(more = false) {
  if (more && (archiveLoading.value || !moreArchives.value)) return
  const request = ++archiveRequest
  const current = filter.value
  archiveLoading.value = true
  archiveError.value = ''
  try {
    const result = await readHistoryPages(
      async (offset: number) => {
        const items = await callRoom('archiveList', { offset })
        return { items, next: items.length === archivePageSize ? offset + items.length : undefined }
      },
      more ? archiveOffset.value : 0,
      (room) => Boolean(room.match && matchesFilter(room.match, current)),
      (room) => room.roomId,
      () => request === archiveRequest,
      Boolean(current.date || current.player),
    )
    if (!result || request !== archiveRequest) return
    const loadedIds = new Set(archives.value.map((room) => room.roomId))
    archives.value = more
      ? [...archives.value, ...result.items.filter((room) => !loadedIds.has(room.roomId))]
      : result.items
    archiveOffset.value = result.next ?? 0
    moreArchives.value = result.next !== undefined
  } catch (error) {
    if (request === archiveRequest) archiveError.value = getRoomMessage(error)
  } finally {
    if (request === archiveRequest) archiveLoading.value = false
  }
}

function readLocalMatches() {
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

function playerNames(match: MatchRecord) {
  return WINDS.map((wind, seat) => match.names[seat] || wind).join(' · ')
}

async function backupToCloud(match: MatchRecord, generation: number) {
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
    if (visible && active.value === 'personal') void loadPersonal()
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
  renamingBackup.value = backup
  renameDraft.value = backup.match.name
  renameError.value = ''
}

function cancelRename() {
  renamingBackup.value = undefined
  renameDraft.value = ''
  renameError.value = ''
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
    if (visible && active.value === 'personal') void loadPersonal()
  } catch (error) {
    if (generation !== viewGeneration) return
    if (error instanceof RoomError && error.code === 'CONFLICT') {
      cancelRename()
      showMessage('云端备份已变化，请核对后重试。')
      void loadPersonal()
    } else if (error instanceof RoomError && error.code === 'NOT_FOUND') {
      cancelRename()
      showMessage(getRoomMessage(error))
      void loadPersonal()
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
      const removed = new Set(rows.map((item) => item.match.id))
      personal.value = personal.value.filter((item) => !removed.has(item.match.id))
      if (removed.has(expanded.value)) expanded.value = ''
      endSelection()
      showMessage('已删除云端备份')
    }
    if (visible && active.value === 'personal') void loadPersonal()
  } catch (error) {
    if (generation !== viewGeneration) return
    if (error instanceof RoomError && error.code === 'CONFLICT') {
      selectedBackups.value = []
      showMessage('云端备份已变化，请核对后重试。')
      void loadPersonal()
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

async function hideArchive(room: RoomSnapshot) {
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
    await callRoom('hideArchive', { roomId: room.roomId })
    if (generation === viewGeneration) {
      archives.value = archives.value.filter((item) => item.roomId !== room.roomId)
      showMessage('已移出我的归档')
    }
    if (visible && active.value === 'archive') void loadArchives()
  } catch (error) {
    if (generation === viewGeneration) showMessage(getRoomMessage(error))
  } finally {
    saving.value = false
  }
}

function matchContent(match: MatchRecord) {
  return JSON.stringify([
    match.name, match.createdAt, match.startTime, match.endTime, match.names,
    match.records.map((row) => [row.adjustments, row.fan, row.winner, row.discarder, row.draw, row.fanIds]),
  ])
}

async function restoreMatch(match: MatchRecord) {
  if (saving.value) return
  const generation = viewGeneration
  saving.value = true
  try {
    const content = matchContent(match)
    const local = loadMatches()
    const sameId = local.find((item) => item.id === match.id)
    if (local.some((item) => matchContent(item) === content)) {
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
    if (latest.some((item) => matchContent(item) === content)) {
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
  <view class="room-entry-page">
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
          <view v-for="match in localMatches" :key="match.id" class="history-card">
            <text class="history-name">{{ match.name || dateLabel(match.createdAt) }}</text>
            <text class="room-meta">{{ playerNames(match) }} · {{ match.records.length }} 盘</text>
            <button class="room-button compact" :disabled="saving" @tap="backupMatch(match)">备份</button>
          </view>
        </template>
      </view>

      <view class="room-entry-panel">
        <view class="room-section-header">
          <text class="room-section-title">我的云备份</text>
          <view class="history-tools">
            <button class="room-button compact" :disabled="saving || personalLoading || (!selectingBackups && !personal.length)"
              @tap="toggleSelectionMode">{{ selectingBackups ? '取消选择' : '批量管理' }}</button>
            <button class="room-button compact" :disabled="saving || personalLoading" @tap="loadPersonal()">刷新</button>
          </view>
        </view>
        <view v-if="selectingBackups" class="room-section-header history-selection">
          <text class="room-meta">已选择 {{ selectedIds.length }}/{{ deleteLimit }}</text>
          <button class="room-button compact danger" :disabled="saving || personalLoading || !selectedIds.length"
            @tap="deleteSelection">删除所选</button>
        </view>
        <text v-if="personalError" class="room-error" aria-live="polite">{{ personalError }}</text>
        <text v-else-if="searching || (personalLoading && !personal.length)" class="room-meta room-empty" aria-live="polite">
          {{ searching ? '正在搜索…' : '正在读取备份…' }}
        </text>
        <text v-else-if="!personal.length" class="room-meta room-empty">
          {{ filtering ? '未找到符合条件的对局。' : '还没有个人云备份。' }}
        </text>
        <view v-for="backup in personal" :key="backup.match.id" class="history-card">
          <text class="history-name">{{ backup.match.name || dateLabel(backup.match.createdAt) }}</text>
          <text class="room-meta">{{ playerNames(backup.match) }} · {{ backup.match.records.length }} 盘</text>
          <text v-if="matchDate(backup.match)" class="room-meta">对局日期 {{ matchDate(backup.match) }}</text>
          <text class="room-meta">备份于 {{ dateLabel(backup.backedUpAt) }}</text>
          <button v-if="selectingBackups" class="room-button compact" :class="{ primary: selectedIds.includes(backup.match.id) }"
            :aria-pressed="selectedIds.includes(backup.match.id)" :disabled="saving" @tap="toggleSelected(backup)">
            {{ selectedIds.includes(backup.match.id) ? '已选' : '选择' }}
          </button>
          <view v-else-if="renamingId === backup.match.id" class="history-rename">
            <input v-model="renameDraft" class="room-name-input" placeholder="对局名称" :maxlength="200" :disabled="saving"
              confirm-type="done" @confirm="renameBackup" />
            <text v-if="renameError" class="room-error" aria-live="polite">{{ renameError }}</text>
            <view class="history-actions">
              <button class="room-button compact primary" :disabled="saving" @tap="renameBackup">保存名称</button>
              <button class="room-button compact" :disabled="saving" @tap="cancelRename">取消</button>
            </view>
          </view>
          <view v-else class="history-actions">
            <button class="room-button compact" :disabled="saving" @tap="expanded = expanded === backup.match.id ? '' : backup.match.id">
              {{ expanded === backup.match.id ? '收起' : '查看' }}
            </button>
            <button class="room-button compact" :disabled="saving" @tap="restoreMatch(backup.match)">恢复到本机</button>
            <button class="room-button compact" :disabled="saving" @tap="startRename(backup)">重命名</button>
            <button class="room-button compact danger" :disabled="saving" @tap="deleteBackups([backup])">删除</button>
          </view>
          <view v-if="detail && detail.match.id === backup.match.id" class="history-scores">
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
          </view>
        </view>
        <button v-if="personalCursor" class="room-button compact full" :loading="personalLoading"
          :disabled="saving || personalLoading" @tap="loadPersonal(true)">加载更多</button>
      </view>
    </template>

    <view v-else class="room-entry-panel">
      <view class="room-section-header">
        <text class="room-section-title">房间归档</text>
        <button class="room-button compact" :disabled="saving || archiveLoading" @tap="loadArchives()">刷新</button>
      </view>
      <text v-if="archiveError" class="room-error" aria-live="polite">{{ archiveError }}</text>
      <text v-else-if="searching || (archiveLoading && !archives.length)" class="room-meta room-empty" aria-live="polite">
        {{ searching ? '正在搜索…' : '正在读取房间归档…' }}
      </text>
      <text v-else-if="!archives.length" class="room-meta room-empty">
        {{ filtering ? '未找到符合条件的对局。' : '还没有已保存的房间对局。' }}
      </text>
      <template v-for="room in archives" :key="room.roomId">
        <view v-if="room.match" class="history-card">
          <navigator class="archive-link" :url="roomPagePath(room)">
            <text class="history-name">{{ room.match.name || dateLabel(room.match.createdAt) }}</text>
            <text class="room-meta">{{ playerNames(room.match) }} · {{ room.match.records.length }} 盘</text>
            <text v-if="matchDate(room.match)" class="room-meta">对局日期 {{ matchDate(room.match) }}</text>
            <text class="room-meta">结束于 {{ dateLabel(room.match.endTime) }}</text>
          </navigator>
          <button class="room-button compact danger" :disabled="saving" @tap="hideArchive(room)">移出我的归档</button>
        </view>
      </template>
      <button v-if="moreArchives" class="room-button compact full" :loading="archiveLoading"
        :disabled="saving || archiveLoading" @tap="loadArchives(true)">加载更多</button>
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
.history-name { color: var(--ui-ink); font-size: 28rpx; font-weight: 700; overflow-wrap: anywhere; }
.history-actions { display: flex; flex-wrap: wrap; gap: 10rpx; margin-top: 6rpx; }
.history-card > .room-button { justify-self: start; margin-top: 6rpx; }
.archive-link { display: grid; gap: 6rpx; }
.archive-link:active { background: var(--ui-accent-soft); }
.history-scores { margin-top: 8rpx; border: 1px solid var(--ui-line); border-radius: 8rpx; overflow: hidden; }
.history-score-row { display: grid; grid-template-columns: minmax(64rpx, 1.25fr) repeat(4, minmax(0, 1fr)); text-align: center; border-bottom: 1px solid var(--ui-line); font-size: 22rpx; font-variant-numeric: tabular-nums; }
.history-score-row:last-child { border-bottom: 0; }
.history-score-row > text { min-width: 0; padding: 10rpx 2rpx; overflow-wrap: anywhere; }
.history-score-head { background: var(--ui-surface); font-weight: 700; }
</style>
