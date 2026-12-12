<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { onShareAppMessage, onShow } from '@dcloudio/uni-app'
import BottomNav from '../../components/BottomNav.vue'
import { getAppShareMessage, openMatch } from '../../adapters/navigation'
import { loadMatches, deleteMatch } from '../../adapters/storage'
import { showMessage } from '../../adapters/feedback'
import { useLanguage } from '../../adapters/language'
import { formatMatchName, formatTimestamp, rankedPlayers, type MatchRecord } from '../../core/matches'

const { tr } = useLanguage()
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

const savedMatches = shallowRef<readonly MatchRecord[]>([])
const matches = computed(() => savedMatches.value.map(match => ({
  id: match.id,
  finished: Boolean(match.endTime),
  time: historyTime(match),
  players: rankedPlayers(match).map(player => ({
    ...player,
    name: match.names[player.seat] || tr(player.name, englishSeats[player.seat]),
    rank: tr(`第${player.rank}名`, englishRanks[player.rank] ?? '—'),
  })),
})))
function refresh() { savedMatches.value = loadMatches() }
onShow(refresh)
function removeMatch(id: string) {
  try {
    deleteMatch(id)
    refresh()
  } catch {
    showMessage(tr('删除失败，请重试', 'Could not delete the match. Try again.'))
  }
}
</script>

<template>
  <view class="history-page">
    <view v-if="matches.length" class="match-list">
      <view v-for="match in matches" :key="match.id" class="match-card">
        <view class="match-head">
          <view class="match-time">
            <text class="row-label">{{ tr('时间', 'Time') }}</text>
            <text class="match-name">{{ match.time }}</text>
          </view>
          <view class="match-actions">
            <button class="small-button" hover-class="open-pressed" @tap="openMatch(match.id)">{{ match.finished ? tr('查看', 'View') : tr('继续', 'Continue') }}</button>
            <button class="delete-button" hover-class="delete-pressed" @tap="removeMatch(match.id)">{{ tr('删除', 'Delete') }}</button>
          </view>
        </view>
        <view class="match-row">
          <text class="row-label">{{ tr('选手姓名', 'Player') }}</text>
          <text v-for="player in match.players" :key="player.seat" class="player-name">{{ player.name }}</text>
        </view>
        <view class="match-row">
          <text class="row-label">{{ tr('分数', 'Score') }}</text>
          <text v-for="player in match.players" :key="player.seat" class="player-score">{{ player.score }}</text>
        </view>
        <view class="match-row">
          <text class="row-label">{{ tr('名次', 'Rank') }}</text>
          <text v-for="player in match.players" :key="player.seat">{{ player.rank }}</text>
        </view>
      </view>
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
.delete-button { color: #51565d; background: #fff; border: 1px solid #c8ccd1; }
.open-pressed { background: #111418; border-color: #111418; }
.delete-pressed { background: #eef0f2; border-color: #93989f; }
.empty-card { display: grid; justify-items: center; gap: 14rpx; padding: 60rpx 20rpx; border: 1px dashed #d1d5db; border-radius: 12rpx; background: var(--ui-surface); }
.empty-icon { color: #9ca3af; font-size: 58rpx; }
.empty-title { font-size: 24rpx; font-weight: 900; }
.empty-text { color: var(--ui-muted); font-size: 19rpx; }
</style>
