<script setup lang="ts">
import { shallowRef, watch } from 'vue'
import { onHide, onReachBottom, onShareAppMessage, onShow, onUnload } from '@dcloudio/uni-app'
import BottomNav from '../../components/BottomNav.vue'
import { getAppShareMessage, openMatch } from '../../adapters/navigation'
import { loadMatches } from '../../adapters/storage'
import { confirmHistoryDeletion } from './delete-match'
import { showMessage } from '../../adapters/feedback'
import { useLanguage } from '../../adapters/language'
import { formatMatchName, formatTimestamp, rankedPlayers, type MatchRecord } from '../../core/matches'
// #ifdef MP-WEIXIN
import { hasScorecard } from '../../scorecard/report'
import { exportSelected, shareScorecard } from '../../scorecard/share'
// #endif

const { tr, language } = useLanguage()
// #ifdef MP-WEIXIN
onShareAppMessage(getAppShareMessage)
// #endif
const englishSeats = ['East', 'South', 'West', 'North']
const englishRanks: Record<string, string> = { 一: '1st', 二: '2nd', 三: '3rd', 四: '4th' }

function historyTime(match: MatchRecord) {
  if (!match.createdAt) return match.name || tr('未记录', 'Not recorded')
  const time = formatMatchName(match.createdAt)
  if (!match.name || match.name === time) return time
  if (match.name === formatTimestamp(match.createdAt)) return match.name
  return `${time} · ${match.name}`
}

function card(match: MatchRecord) {
  return {
    id: match.id,
    finished: Boolean(match.endTime),
    // #ifdef MP-WEIXIN
    shareable: hasScorecard(match),
    // #endif
    time: historyTime(match),
    players: rankedPlayers(match).map(player => ({
      score: player.score,
      name: match.names[player.seat] || tr(player.name, englishSeats[player.seat]),
      rank: tr(`第${player.rank}名`, englishRanks[player.rank] ?? '—'),
    })),
  }
}

const firstBatch = 20
const maxBatch = 1000
const batches = shallowRef<ReturnType<typeof card>[][]>([])
const selection = shallowRef<Set<string> | null>(null)
// #ifdef MP-WEIXIN
const completed = shallowRef<MatchRecord[]>([])
// #endif
let saved: MatchRecord[] = []
let shown = 0
let visible = false
let revision = 0

// 按 UTF-16 长度估算传输量，预留四席分数、标签和路径开销。ID 用于键和最多三个按钮。
function batchLength(start: number, limit = maxBatch) {
  let budget = 512 * 1024
  const end = Math.min(start + limit, saved.length)
  for (let i = start; i < end; i++) {
    const { id, name, names } = saved[i]
    const length = 4 * id.length + name.length + names.reduce((n, s) => n + s.length, 0)
    budget -= 280 + length * 3
    if (budget < 0) return Math.max(1, i - start)
  }
  return end - start
}

function take(size: number) {
  const rows = saved.slice(shown, shown + size)
  shown += rows.length
  return rows.map(card)
}

function project(deletedId?: string) {
  // #ifdef MP-WEIXIN
  // uni-app 会重传缩短的数组。大列表保留已展开的批次，删除时只缩短所在批次。
  const first = batchLength(0)
  if (saved.length > first) {
    const sizes = batches.value.map(rows => deletedId ? rows.filter(row => row.id !== deletedId).length : rows.length)
    let count = 0
    for (const size of sizes) {
      if (batchLength(count, size) < size) {
        count = 0
        break
      }
      count += size
    }
    shown = 0
    batches.value = count < firstBatch ? [take(Math.min(firstBatch, first))] : sizes.map(take)
    return
  }
  // #endif
  // 常规列表一次展示。H5 由 #app 容器滚动，不能依赖页面触底事件。
  shown = saved.length
  batches.value = shown ? [saved.map(card)] : []
}

function refresh(deletedId?: string) {
  saved = loadMatches()
  // #ifdef MP-WEIXIN
  selection.value = null
  completed.value = saved.filter(hasScorecard)
  // #endif
  revision++
  project(deletedId)
}
function hide() { visible = false }
onHide(hide)
onUnload(hide)
onShow(() => {
  visible = true
  refresh()
})
watch(language, () => { if (visible) project() })
// #ifdef MP-WEIXIN
function changeMode(enabled: boolean) {
  revision++
  selection.value = enabled ? new Set() : null
}

function toggleAll() {
  if (!selection.value) return
  selection.value = selection.value.size === completed.value.length
    ? new Set() : new Set(completed.value.map(match => match.id))
}

function exportBatch() {
  const chosen = selection.value
  if (!visible || !chosen?.size) return
  const rows = completed.value.filter(match => chosen.has(match.id))
  if (rows.length !== chosen.size) return
  void exportSelected(rows, () => visible && selection.value === chosen)
}

onReachBottom(() => {
  if (!visible || shown >= saved.length) return
  batches.value = batches.value.concat([take(batchLength(shown))])
})
// #endif

// 只在列表注册一次事件，避免重排后旧行的闭包留在页面上。
type MatchTap = {
  target?: { dataset?: { open?: string, remove?: string, report?: string, select?: string } }
  currentTarget?: { dataset?: { revision?: string | number } }
}
async function onMatchTap(event: MatchTap) {
  if (!visible || Number(event.currentTarget?.dataset?.revision) !== revision) return
  const { open, remove, report, select } = event.target?.dataset ?? {}
  const id = open || remove || report || select
  if (!id || !batches.value.some(rows => rows.some(row => row.id === id))) return
  // #ifdef MP-WEIXIN
  if (selection.value) {
    if (!select || !completed.value.some(match => match.id === select)) return
    const next = new Set(selection.value)
    if (next.has(select)) next.delete(select)
    else next.add(select)
    selection.value = next
    return
  }
  // #endif
  if (open) return openMatch(id)
  const target = saved.find(row => row.id === id)
  if (!target) return
  const atTap = revision
  // #ifdef MP-WEIXIN
  if (report) return shareScorecard(target, () => visible && revision === atTap)
  // #endif
  if (!remove) return
  try {
    if (await confirmHistoryDeletion(target, () => visible && revision === atTap)) refresh(id)
  } catch {
    showMessage(tr('删除失败，请重试', 'Could not delete the match. Try again.'))
  }
}
</script>

<template>
  <view class="history-page">
    <!-- #ifdef MP-WEIXIN -->
    <view v-if="completed.length >= 2" class="batch-tools">
      <template v-if="selection !== null">
        <button class="delete-button batch-cancel" @tap="changeMode(false)">{{ tr('取消', 'Cancel') }}</button>
        <button class="delete-button batch-all" @tap="toggleAll">
          {{ selection.size === completed.length ? tr('取消全选', 'Clear') : tr('全选完局', 'Select all') }}
        </button>
        <button class="small-button batch-export" :disabled="!selection.size" @tap="exportBatch">
          {{ tr('导出', 'Export') }} ({{ selection.size }})
        </button>
      </template>
      <template v-else>
        <text>{{ tr(`已完局 ${completed.length} 局`, `${completed.length} completed`) }}</text>
        <button class="delete-button batch-start" @tap="changeMode(true)">{{ tr('批量导出', 'Batch export') }}</button>
      </template>
    </view>
    <!-- #endif -->
    <view v-if="batches.length" class="match-list" :data-revision="revision" @tap="onMatchTap">
      <template v-for="(rows, index) in batches" :key="index">
        <view v-for="match in rows" :key="match.id" class="match-card">
          <view class="match-head">
            <view class="match-time">
              <text class="row-label">{{ tr('时间', 'Time') }}</text>
              <text class="match-name">{{ match.time }}</text>
            </view>
            <!-- #ifdef MP-WEIXIN -->
            <view v-if="selection !== null" class="match-actions">
              <button v-if="match.shareable" class="delete-button batch-select" :class="{ chosen: selection.has(match.id) }"
                :aria-pressed="selection.has(match.id)" :data-select="match.id">
                {{ selection.has(match.id) ? tr('已选', 'Selected') : tr('选择', 'Select') }}
              </button>
              <text v-else class="row-label">{{ tr('未完局', 'In progress') }}</text>
            </view>
            <!-- #endif -->
            <view v-if="!selection" class="match-actions">
              <button class="small-button" hover-class="open-pressed" :data-open="match.id">{{ match.finished ? tr('查看', 'View') : tr('继续', 'Continue') }}</button>
              <!-- #ifdef MP-WEIXIN -->
              <button v-if="match.shareable" class="small-button scorecard-button" :data-report="match.id">{{ tr('成绩单', 'Results') }}</button>
              <!-- #endif -->
              <button class="delete-button" hover-class="delete-pressed" :data-remove="match.id">{{ tr('删除', 'Delete') }}</button>
            </view>
          </view>
          <!-- 固定四席直接绑定文本，省去每局三次数组循环和十二个重复的座次键。 -->
          <view class="match-row">
            <text class="row-label">{{ tr('选手姓名', 'Player') }}</text>
            <text class="player-name">{{ match.players[0].name }}</text>
            <text class="player-name">{{ match.players[1].name }}</text>
            <text class="player-name">{{ match.players[2].name }}</text>
            <text class="player-name">{{ match.players[3].name }}</text>
          </view>
          <view class="match-row">
            <text class="row-label">{{ tr('分数', 'Score') }}</text>
            <text class="player-score">{{ match.players[0].score }}</text>
            <text class="player-score">{{ match.players[1].score }}</text>
            <text class="player-score">{{ match.players[2].score }}</text>
            <text class="player-score">{{ match.players[3].score }}</text>
          </view>
          <view class="match-row">
            <text class="row-label">{{ tr('名次', 'Rank') }}</text>
            <text>{{ match.players[0].rank }}</text>
            <text>{{ match.players[1].rank }}</text>
            <text>{{ match.players[2].rank }}</text>
            <text>{{ match.players[3].rank }}</text>
          </view>
        </view>
      </template>
    </view>
    <view v-else class="empty-card">
      <text class="empty-icon">○</text>
      <text class="empty-title">{{ tr('还没有历史对局', 'No saved matches') }}</text>
      <text class="empty-text">{{ tr('回到首页，点击“新建对局”开始记录。', 'Go to Home and tap “New match” to start.') }}</text>
    </view>
    <BottomNav active="history" />
  </view>
</template>

<style scoped>
.history-page { box-sizing: border-box; min-height: 100vh; padding: 24rpx 32rpx calc(100px + env(safe-area-inset-bottom)); background: var(--ui-bg); }
.match-list { display: flex; flex-direction: column; gap: 12rpx; }
.match-card {
  padding: 18rpx; border: 1px solid var(--ui-line); border-radius: 10rpx;
  color: var(--ui-ink); background: var(--ui-surface); font-size: 23rpx; line-height: 1.4;
}
.match-head, .match-time, .match-actions { display: flex; align-items: center; }
.match-head { justify-content: space-between; gap: 12rpx; padding-bottom: 12rpx; border-bottom: 1px solid var(--ui-line); }
.match-time { flex: 1; min-width: 0; gap: 8rpx; }
.match-name { min-width: 0; font-weight: 700; overflow-wrap: anywhere; }
.match-actions { flex: 0 0 auto; gap: 8rpx; }
.row-label { color: var(--ui-muted); font-size: 21rpx; font-weight: 500; text-align: left; white-space: nowrap; }
.match-row {
  display: grid; grid-template-columns: 4.5em repeat(4, minmax(0, 1fr)); align-items: center;
  gap: 6rpx; padding-top: 8rpx; text-align: center; font-variant-numeric: tabular-nums;
}
.player-name { min-width: 0; font-weight: 700; overflow-wrap: anywhere; }
.player-score { font-weight: 650; overflow-wrap: anywhere; }
.small-button, .delete-button { display: flex; align-items: center; justify-content: center; box-sizing: border-box; min-height: 54rpx; min-width: 92rpx; margin: 0; padding: 9rpx 18rpx; border-radius: 8rpx; font-size: 19rpx; font-weight: 600; line-height: 1.3; }
.small-button { color: #fff; background: #30343a; border: 1px solid #30343a; }
/* #ifdef MP-WEIXIN */
.scorecard-button { color: #30343a; background: #fff; border-color: #c8ccd1; }
.batch-tools { position: sticky; top: 0; z-index: 2; display: flex; gap: 12rpx; align-items: center; padding: 10rpx 0 18rpx; background: var(--ui-bg); color: var(--ui-muted); font-size: 24rpx; }
.batch-tools button, .batch-select { min-height: 66rpx; font-size: 23rpx; }
.batch-tools .batch-start, .batch-tools .batch-export { margin-left: auto; }
.batch-select.chosen { color: #fff; background: #30343a; border-color: #30343a; }
.batch-export[disabled] { color: var(--ui-muted); background: #e5e9eb; border-color: transparent; }
/* #endif */
.delete-button { color: #51565d; background: #fff; border: 1px solid #c8ccd1; }
.open-pressed { background: #111418; border-color: #111418; }
.delete-pressed { background: #eef0f2; border-color: #93989f; }
.empty-card { display: grid; justify-items: center; gap: 14rpx; padding: 60rpx 20rpx; border: 1px dashed #d1d5db; border-radius: 12rpx; background: var(--ui-surface); }
.empty-icon { color: #9ca3af; font-size: 58rpx; }
.empty-title { font-size: 24rpx; font-weight: 900; }
.empty-text { color: var(--ui-muted); font-size: 19rpx; }
</style>
