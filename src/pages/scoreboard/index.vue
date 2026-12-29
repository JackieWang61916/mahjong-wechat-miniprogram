<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onLoad, onShareAppMessage, onShow, onUnload } from '@dcloudio/uni-app'
import BottomNav from '../../components/BottomNav.vue'
import PenaltyEditor from '../../components/PenaltyEditor.vue'
import PenaltyDetails from '../../components/PenaltyDetails.vue'
import { signedPoints } from '../../components/penalty-labels'
import { applyPenalty, isStopped, type RoundPenalty } from '../../core/penalties'
import {
  FAN_GROUPS, MIN_FAN, ROUND_COUNT, WINDS, chaseTable, cloneRecord, emptyRound, fanName, formatTimestamp,
  clearPenaltyDraft, newMatchRecord, playerIndexes, recordRound, resetMatchScores, roundChanges, roundLabels,
  scoreSummary, stagePenaltyDraft, startMatchRecord, toggleRoundFan, validateNames,
  type MatchRecord, type RoundRecord,
} from '../../core/matches'
import { confirmFanSelection, hideKeyboard, observeInputViewport, showMessage } from '../../adapters/feedback'
import { getAppShareMessage, goHome, setPageTitle } from '../../adapters/navigation'
import { loadMatchById, updateMatch } from '../../adapters/storage'
import { useLanguage } from '../../adapters/language'
import { fanLabel } from '../../core/fan-labels'
import { fanSelectionConflict } from '../../core/fan-validation'
// #ifdef MP-WEIXIN
import { hasScorecard } from '../../scorecard/report'
import { shareScorecard } from '../../scorecard/share'
// #endif

const { language, tr } = useLanguage()
// #ifdef MP-WEIXIN
onShareAppMessage(getAppShareMessage)
// #endif

const state = ref<MatchRecord>(newMatchRecord('', 0))
let matchId = ''
const nameDraft = ref(['', '', '', ''])
const nameError = ref('')
const showNameModal = ref(false)
const lockedScoreStyle = ref<{ height: string; '--score-vh': string }>()
const nameModalStyle = ref<{ top: string; bottom: string }>()
let releaseNameLayout: ReturnType<typeof setTimeout> | undefined
let nameEditorGeneration = 0

watch(showNameModal, (isOpen, _previous, onCleanup) => {
  if (!isOpen) return
  onCleanup(observeInputViewport(({ top, bottom }) => {
    nameModalStyle.value = { top: `${top}px`, bottom: `${bottom}px` }
  }))
})
onUnload(() => {
  nameEditorGeneration++
  clearTimeout(releaseNameLayout)
})
const showScoreModal = ref(false)
const showChaseModal = ref(false)
const showResetModal = ref(false)
const draft = ref<RoundRecord>(emptyRound())
const roundIndex = ref(0)
const penaltySeat = ref<number | null>(null)
const detailIndex = ref<number | null>(null)
const detailRecord = computed(() => detailIndex.value === null ? undefined : state.value.records[detailIndex.value])
const penaltyPreview = computed(() => {
  const hand = draft.value
  if (!hand.penalties?.length || (!hand.draw && (hand.winner < 0 || hand.discarder < 0))) return []
  return roundChanges({ ...hand, fan: hand.draw ? 0 : Math.max(MIN_FAN, Number(hand.fan) || MIN_FAN) })
})

const windClasses = ['wind-east', 'wind-south', 'wind-west', 'wind-north']
const windLabels = computed(() => language.value === 'en' ? ['E', 'S', 'W', 'N'] : WINDS)
const seatOrder = computed(() => language.value === 'en'
  ? ['E-S-N-W', 'S-E-W-N', 'W-N-E-S', 'N-W-S-E']
  : ['东-南-北-西', '南-东-西-北', '西-北-东-南', '北-西-南-东'])
const displayRounds = computed(() => language.value === 'en'
  ? roundLabels.map((_, index) => `${windLabels.value[Math.floor(index / 4)]}${index % 4 + 1}`)
  : roundLabels)
const isStarted = computed(() => state.value.startTime > 0)
const isFinished = computed(() => state.value.endTime > 0)
const namesReady = computed(() => !validateNames(state.value.names))
const startTimeLabel = computed(() => isStarted.value ? formatTimestamp(state.value.startTime) : tr('未开始', 'Not started'))
const endTimeLabel = computed(() => isFinished.value ? formatTimestamp(state.value.endTime) : tr('未结束', 'Not ended'))
const scores = computed(() => scoreSummary(state.value.records))
const rankLabels = computed(() => scores.value.rankings.map((rank) =>
  tr(rank, String(['一', '二', '三', '四'].indexOf(rank) + 1))))
const remarkLines = computed(() => state.value.records.map((record) =>
  fanName(record).split('/').map((label) => fanLabel(label, language.value))))
const chaseRows = computed(() => chaseTable(state.value.names.map((name, index) => name || windLabels.value[index]), scores.value.totals))

const errorLabels: Record<string, string> = {
  '请输入四名参赛选手姓名': 'Enter all four player names.',
  '参赛选手姓名不能相同': 'Player names must be different.',
  '请在进行中的对局里计分': 'Start the match before entering scores.',
  '请按盘序计分': 'Enter the hands in order.',
  '请选择和牌者与点炮者，或勾选荒庄': 'Choose a winner and discarder, or mark a draw.',
}

function translateError(message: string, fallback: string) {
  return tr(message, errorLabels[message] || fallback)
}

onLoad((options) => { matchId = options?.id ? decodeURIComponent(options.id) : '' })
onShow(() => {
  const saved = loadMatchById(matchId)
  if (!saved) return goHome()
  state.value = saved
  const title = tr('赛事计分', 'Match Score')
  setPageTitle(saved.name ? `${title} · ${saved.name}` : title)
})

function persist(next: MatchRecord, errorMessage: string) {
  try {
    updateMatch(next)
    state.value = next
    return true
  } catch {
    showMessage(errorMessage)
    return false
  }
}

function saveCurrentMatch() {
  if (persist(state.value, tr('对局保存失败，请重试', 'Could not save match. Try again.'))) {
    showMessage(tr('对局已保存', 'Match saved'))
  }
}

function confirmScoreReset() {
  if (persist(resetMatchScores(state.value), tr('重置失败，请重试', 'Could not reset scores. Try again.'))) {
    showResetModal.value = false
    showMessage(tr('本局分数已重置', 'Scores reset'))
  }
}

function openNameEditor() {
  if (showNameModal.value) return
  const generation = ++nameEditorGeneration
  let settled = false
  const open = (rect?: { height?: number } | { height?: number }[] | null) => {
    if (settled || generation !== nameEditorGeneration || showNameModal.value) return
    settled = true
    clearTimeout(releaseNameLayout)
    if (rect && !Array.isArray(rect) && rect.height) {
      try {
        const { windowHeight, windowTop = 0, windowBottom = 0 } = uni.getWindowInfo()
        lockedScoreStyle.value = {
          height: `${rect.height}px`,
          '--score-vh': `${(windowHeight + windowTop + windowBottom) / 100}px`,
        }
      } catch {
        lockedScoreStyle.value = undefined
      }
    }
    nameDraft.value = [...state.value.names]
    nameError.value = ''
    showNameModal.value = true
  }
  // 布局查询在部分安卓真机上可能不回调。保留测量结果，同时用短超时保证编辑入口有响应。
  const fallback = setTimeout(() => open(), 180)
  try {
    uni.createSelectorQuery().select('.score-card').boundingClientRect((rect) => {
      clearTimeout(fallback)
      open(rect)
    }).exec()
  } catch {
    clearTimeout(fallback)
    open()
  }
}

function closeNameEditor() {
  nameEditorGeneration++
  hideKeyboard()
  showNameModal.value = false
  // Keep the table pinned while the keyboard dismissal animation finishes.
  releaseNameLayout = setTimeout(() => { lockedScoreStyle.value = undefined }, 350)
}

function confirmNames() {
  const names = nameDraft.value.map((name) => name.trim())
  const error = validateNames(names)
  nameError.value = error ? translateError(error, 'Check the player names.') : ''
  if (!nameError.value && persist({ ...state.value, names }, tr('姓名保存失败，请重试', 'Could not save names. Try again.'))) {
    closeNameEditor()
  }
}

function startMatch() {
  const fallback = 'Could not start match. Try again.'
  const message = '未能开始对局，请重试'
  try {
    persist(startMatchRecord(state.value, Date.now()), tr(message, fallback))
  } catch (error) {
    showMessage(translateError(error instanceof Error ? error.message : message, fallback))
  }
}

function roundScoreClass(row: number, player: number) {
  const score = scores.value.roundScores[row]?.[player]
  if (!score) return ''
  if (score > 0) return 'positive'

  const record = state.value.records[row]
  if (!record || record.draw || record.fan <= 0 || record.winner === player) return 'negative'
  if (record.winner === record.discarder && playerIndexes.includes(record.winner)) return 'self-draw-loss'
  if (record.discarder === player) return 'discard-loss'
  return 'negative'
}

function canEditRow(index: number) {
  return isStarted.value && !isFinished.value && index <= state.value.records.length
}

function openScoreEditor(index: number) {
  if (!canEditRow(index)) return
  const pending = state.value.penaltyDraft
  if (pending && pending.index !== index) {
    showMessage(tr('请先处理已暂存的盘分', 'Finish or discard the saved draft first'))
    index = pending.index
  }
  const record = pending?.round ?? state.value.records[index]
  draft.value = record ? cloneRecord(record) : { ...emptyRound(), fan: MIN_FAN }
  roundIndex.value = index
  penaltySeat.value = null
  showScoreModal.value = true
}

function showPenaltyDetail(index: number) {
  if (state.value.records[index]?.penalties?.length) detailIndex.value = index
}

function stagePenalty(round: RoundRecord) {
  const next = stagePenaltyDraft(state.value, roundIndex.value, round)
  return persist(next, tr('处罚暂存失败，请重试', 'Could not save penalty draft'))
}

function changePenalty(entry?: RoundPenalty, previous = penaltySeat.value ?? -1) {
  const next = applyPenalty(draft.value, previous, entry)
  if (!stagePenalty(next)) return
  draft.value = next
  penaltySeat.value = null
}

function discardPenaltyDraft() {
  if (persist(clearPenaltyDraft(state.value), tr('丢弃草稿失败', 'Could not discard draft'))) closeScoreEditor()
}

function closeScoreEditor() {
  if (state.value.penaltyDraft && !stagePenalty(draft.value)) return
  showScoreModal.value = false
  hideKeyboard()
}

function adjustFan(delta: number) {
  draft.value.fan = Math.max(MIN_FAN, (Number(draft.value.fan) || MIN_FAN) + delta)
}

function selectWinner(index: number) {
  const record = draft.value
  if (record.winner === index || isStopped(record.penalties, index)) return
  if (record.discarder === record.winner || record.discarder === index) record.discarder = -1
  record.winner = index
}

function changeDraw(event: { detail: { value: string[] } }) {
  draft.value.draw = event.detail.value.includes('draw')
}

async function toggleFan(id: number) {
  if (fanSelectionConflict(draft.value.fanIds, id) && !(await confirmFanSelection())) return
  draft.value = toggleRoundFan(draft.value, id)
}

function saveScoreRecord() {
  const fallback = 'Could not save this hand. Try again.'
  const message = '本盘计分保存失败，请重试'
  try {
    const next = recordRound(state.value, roundIndex.value, draft.value, Date.now())
    if (persist(next, tr(message, fallback))) closeScoreEditor()
  } catch (error) {
    showMessage(translateError(error instanceof Error ? error.message : message, fallback))
  }
}
</script>

<template>
  <view class="page-shell score-page" :class="{ 'is-english': language === 'en' }">
    <view class="score-card" :style="lockedScoreStyle">
      <view class="score-table">
        <view class="info-row info-dark">
          <view class="info-label fit-cell"><text class="fit-text">{{ tr('选手姓名', 'Players') }}</text></view>
          <view v-for="(wind, index) in windLabels" :key="wind">{{ state.names[index] || tr('未设置', 'Not set') }}</view>
          <button class="info-action" @tap="openNameEditor">{{ tr('编辑', 'Edit') }}</button>
        </view>
        <view class="info-row">
          <view class="info-label fit-cell"><text class="fit-text">{{ tr('开局座位', 'Seats') }}</text></view>
          <view v-for="wind in windLabels" :key="wind" class="seat-cell fit-cell">
            <text class="fit-text">{{ wind }}</text>
          </view>
          <text></text>
        </view>
        <view class="info-row">
          <view class="info-label fit-cell"><text class="fit-text">{{ tr('每圈座位', 'Rotation') }}</text></view>
          <view v-for="order in seatOrder" :key="order">{{ order }}</view>
          <button v-if="!isStarted && !isFinished" class="info-action start-action" :disabled="!namesReady" @tap="startMatch">{{ tr('开始', 'Start') }}</button>
          <!-- #ifdef MP-WEIXIN -->
          <button v-else-if="hasScorecard(state)" class="info-action start-action scorecard-button" @tap="shareScorecard(state)">{{ tr('成绩单', 'Results') }}</button>
          <!-- #endif -->
          <text v-else class="info-status">{{ isFinished ? tr('已结束', 'Finished') : tr('进行中', 'In play') }}</text>
        </view>

        <view class="score-header">
          <text class="round-cell">{{ tr('盘序', 'Hand') }}</text>
          <template v-for="player in playerIndexes" :key="player"><text class="header-sub">{{ tr('得分', 'Pts') }}</text><text class="header-sub">{{ tr('累计', 'Total') }}</text></template>
          <view class="remark-cell fit-cell"><text class="fit-text">{{ tr('番种备注', 'Fan notes') }}</text></view>
        </view>
        <view class="score-row total-row">
          <text class="round-cell">{{ tr('合计', 'Total') }}</text>
          <template v-for="player in playerIndexes" :key="player"><text></text><text class="total-value">{{ scores.totals[player] }}</text></template>
          <button class="row-button chase-button fit-cell" @tap="showChaseModal = true"><text class="fit-text">{{ tr('追分策略', 'Chase') }}</text></button>
        </view>
        <view class="score-row rank-row">
          <text class="round-cell">{{ tr('名次', 'Rank') }}</text>
          <template v-for="player in playerIndexes" :key="player"><text></text><text class="rank-value">{{ rankLabels[player] }}</text></template>
          <button class="row-button reset-button" :disabled="!state.records.length" @tap="showResetModal = true">{{ tr('重置', 'Reset') }}</button>
        </view>

        <view v-for="(label, row) in displayRounds" :key="label" class="score-row">
          <text class="round-cell" :class="[windClasses[Math.floor(row / 4)], { 'has-penalty': state.records[row]?.penalties?.length }]"
            @tap="showPenaltyDetail(row)">{{ label }}</text>
          <template v-for="player in playerIndexes" :key="player">
            <text class="score-value" :class="roundScoreClass(row, player)">{{ scores.roundScores[row]?.[player] ?? '' }}</text>
            <text class="cumulative">{{ scores.cumulativeScores[row]?.[player] ?? '' }}</text>
          </template>
          <view
            class="remark-cell fit-cell"
            :class="{ 'short-remark': remarkLines[row]?.[0].length === 2 || remarkLines[row]?.[0].length === 3 }"
            :style="{ '--fit-chars': remarkLines[row]?.[0].length || 0 }"
          >
            <scroll-view v-if="remarkLines[row] && (language === 'en' || remarkLines[row].length > 1)" class="remark-scroll" scroll-y>
              <button v-if="canEditRow(row)" class="multi-remark" @tap="openScoreEditor(row)">
                <text v-for="(label, index) in remarkLines[row]" :key="index" class="remark-line">{{ label }}{{ index < remarkLines[row].length - 1 ? '/' : '' }}</text>
              </button>
              <view v-else class="multi-remark">
                <text v-for="(label, index) in remarkLines[row]" :key="index" class="remark-line">{{ label }}{{ index < remarkLines[row].length - 1 ? '/' : '' }}</text>
              </view>
            </scroll-view>
            <button v-else-if="canEditRow(row)" class="row-button" @tap="openScoreEditor(row)">
              <text v-if="state.penaltyDraft?.index === row" class="penalty-pending">{{ tr('暂存', 'Draft') }}</text>
              <text v-else-if="remarkLines[row]" class="fit-text">{{ remarkLines[row][0] }}</text>
              <text v-else class="score-entry-label">{{ tr('计分', 'Score') }}</text>
            </button>
            <button v-else-if="state.records[row]?.penalties?.length" class="row-button" @tap="showPenaltyDetail(row)">
              <text class="fit-text">{{ remarkLines[row]?.[0] }}</text>
            </button>
            <text v-else-if="remarkLines[row]" class="fit-text">{{ remarkLines[row][0] }}</text>
          </view>
        </view>
      </view>

      <view class="match-footer">
        <button class="save-match" hover-class="save-pressed" @tap="saveCurrentMatch">{{ tr('保存对局', 'Save match') }}</button>
        <view class="match-times">
          <view class="time-line"><text>{{ tr('开始时间', 'Started') }}</text><text class="time-value">{{ startTimeLabel }}</text></view>
          <view class="time-line"><text>{{ tr('结束时间', 'Ended') }}</text><text class="time-value">{{ endTimeLabel }}</text></view>
        </view>
        <text class="round-progress">{{ state.records.length }}/{{ ROUND_COUNT }}{{ tr('盘已记录', ' hands') }}</text>
      </view>
    </view>

    <BottomNav active="score" />

    <view v-if="showNameModal" class="modal-mask name-modal-mask" :style="nameModalStyle">
      <view class="modal-card small-modal">
        <view class="modal-title">{{ tr('编辑选手姓名', 'Edit player names') }}</view>
        <view v-for="(wind, index) in windLabels" :key="wind" class="name-input-row">
          <text class="name-wind">{{ wind }}</text>
          <input :id="'player-name-' + index" v-model="nameDraft[index]" class="name-input" maxlength="12" :placeholder="tr('输入姓名', 'Enter name')" />
        </view>
        <view v-if="nameError" class="name-error">{{ nameError }}</view>
        <view class="modal-actions">
          <button class="ghost-button" @tap.stop="closeNameEditor">{{ tr('取消', 'Cancel') }}</button>
          <button class="primary-button" @tap.stop="confirmNames">{{ tr('保存', 'Save') }}</button>
        </view>
      </view>
    </view>

    <view v-if="showScoreModal" class="modal-mask">
      <view v-if="penaltySeat !== null" class="penalty-dialog">
        <PenaltyEditor :title="displayRounds[roundIndex]" :names="state.names" :fields="draft"
          :draw="draft.draw" :previous-seat="penaltySeat" @save="changePenalty($event)" @cancel="penaltySeat = null" />
      </view>
      <view v-else class="modal-card score-modal" :class="{ 'with-penalty': draft.penalties?.length }">
        <view class="modal-title penalty-header">
          <text>{{ displayRounds[roundIndex] }} · {{ tr('计分', 'Score') }}</text>
          <button class="penalty-open" :disabled="draft.penalties?.length === 4" @tap="penaltySeat = -1">
            {{ draft.penalties?.length ? tr('＋ 添加处罚', '+ Penalty') : tr('本盘处罚', 'Penalty') }}
          </button>
        </view>
        <view class="fan-control">
          <button v-for="delta in [-10, -5, -1]" :key="delta" class="step-button" :disabled="draft.draw" @tap="adjustFan(delta)">{{ delta }}</button>
          <input v-model.number="draft.fan" class="fan-input" type="number" :disabled="draft.draw" />
          <text>{{ tr('番', 'fan') }}</text>
          <button v-for="delta in [1, 5, 10]" :key="delta" class="step-button" :disabled="draft.draw" @tap="adjustFan(delta)">+{{ delta }}</button>
          <checkbox-group @change="changeDraw"><label class="draw-label"><checkbox value="draw" :checked="draft.draw" color="#303030" />{{ tr('荒庄', 'Draw') }}</label></checkbox-group>
        </view>

        <view class="player-grid">
          <view v-for="(name, index) in state.names" :key="index" class="form-player">
            <text class="player-name">{{ name || windLabels[index] }}</text>
            <button v-if="!draft.draw && isStopped(draft.penalties, index)" class="player-choice stopped" @tap="penaltySeat = index">{{ tr('停和', 'Stopped') }}</button>
            <button v-else-if="!draft.draw" :id="'winner-' + index" class="player-choice" :class="{ selected: draft.winner === index }" @tap="selectWinner(index)">
              <text class="choice-mark">{{ draft.winner === index ? '✓' : '' }}</text>{{ tr('和牌', 'Win') }}
            </button>
            <button v-if="!draft.draw" :id="'from-' + index" class="player-choice" :class="{ selected: draft.discarder === index }" @tap="draft.discarder = index">
              <text class="choice-mark">{{ draft.discarder === index ? '✓' : '' }}</text>{{ draft.winner === index && draft.discarder === index ? tr('自摸', 'Self-draw') : tr('点炮', 'Deal-in') }}
            </button>
            <label class="adjust-label">{{ tr('调整', 'Adj.') }}<input v-model.number="draft.adjustments[index]" class="adjust-input" type="number" /></label>
          </view>
        </view>
        <view v-if="draft.draw" class="draw-hint">{{ tr('荒庄不产生和牌分，调整分和处罚仍计入本盘。', 'Draws still include adjustments and penalties.') }}</view>
        <PenaltyDetails v-if="draft.penalties?.length" :names="state.names" :entries="draft.penalties" editable
          @edit="penaltySeat = $event" @remove="changePenalty(undefined, $event)" />

        <view v-if="!draft.draw" class="fan-heading"><text>{{ tr('标记番种', 'Fan patterns') }}</text><text>{{ tr(`已选 ${draft.fanIds.length} 项`, `${draft.fanIds.length} selected`) }}</text></view>
        <scroll-view v-if="!draft.draw" class="fan-table" scroll-y>
          <view v-for="group in FAN_GROUPS" :key="group.fan" class="fan-group">
            <text class="fan-group-label">{{ group.fan }}{{ tr('番', ' fan') }}</text>
            <view class="fan-group-grid">
              <button v-for="fan in group.items" :key="fan.id" class="fan-option"
                :class="['fan-length-' + fan.name.length, { selected: draft.fanIds.includes(fan.id) }]"
                :disabled="draft.draw" @tap="toggleFan(fan.id)">
                {{ fanLabel(fan.name, language) }}
              </button>
            </view>
          </view>
        </scroll-view>
        <view v-if="penaltyPreview.length" class="net-preview">
          <text v-for="(n, i) in penaltyPreview" :key="i">{{ windLabels[i] }} {{ signedPoints(n) }}</text>
        </view>
        <view class="modal-actions">
          <button class="ghost-button" @tap.stop="closeScoreEditor">{{ tr('关闭', 'Close') }}</button>
          <button v-if="state.penaltyDraft && true" class="ghost-button" @tap.stop="discardPenaltyDraft">{{ tr('丢弃草稿', 'Discard') }}</button>
          <button class="primary-button" @tap.stop="saveScoreRecord">{{ tr('确定', 'OK') }}</button>
        </view>
      </view>
    </view>

    <view v-if="detailIndex !== null && detailRecord?.penalties?.length" class="modal-mask">
      <view class="modal-card score-modal">
        <view class="modal-title">{{ displayRounds[detailIndex] }} · {{ tr('本盘明细', 'Hand details') }}</view>
        <PenaltyDetails :names="state.names" :entries="detailRecord.penalties" :record="detailRecord" />
        <view class="modal-actions"><button class="primary-button" @tap="detailIndex = null">{{ tr('关闭', 'Close') }}</button></view>
      </view>
    </view>

    <view v-if="showResetModal" class="modal-mask">
      <view class="modal-card small-modal">
        <view class="modal-title">{{ tr('重置本局分数？', 'Reset match scores?') }}</view>
        <text class="reset-message">{{ tr(`将清空本局已记录的 ${state.records.length} 盘计分和番种备注，保留四位选手姓名。`, 'This clears all scores and fan notes for this match. Player names are kept.') }}</text>
        <view class="modal-actions">
          <button class="ghost-button" @tap.stop="showResetModal = false">{{ tr('取消', 'Cancel') }}</button>
          <button class="primary-button" @tap.stop="confirmScoreReset">{{ tr('确认重置', 'Reset') }}</button>
        </view>
      </view>
    </view>

    <view v-if="showChaseModal" class="modal-mask">
      <view class="modal-card chase-modal">
        <view class="modal-title">{{ tr('追分策略', 'Chase strategy') }}</view>
        <view v-if="chaseRows.length" class="chase-table">
          <view class="chase-header"><text>{{ tr('追者', 'Behind') }}</text><text>{{ tr('被追', 'Ahead') }}</text><text>{{ tr('分差', 'Gap') }}</text><text>{{ tr('自摸', 'Self') }}</text><text>{{ tr('对点', 'Direct') }}</text><text>{{ tr('旁点', 'Other') }}</text></view>
          <view v-for="row in chaseRows" :key="`${row.chaser}-${row.target}`" class="chase-row">
            <text>{{ row.chaser }}</text><text>{{ row.target }}</text><text>{{ row.diff }}</text><text>{{ row.selfDraw }}</text><text>{{ row.against }}</text><text>{{ row.outside }}</text>
          </view>
        </view>
        <view v-else class="empty-state">{{ tr('至少完成一盘并产生累计分后显示追分策略。', 'Record a hand to see the chase strategy.') }}</view>
        <view class="modal-actions"><button class="primary-button" @tap="showChaseModal = false">{{ tr('确定', 'OK') }}</button></view>
      </view>
    </view>
  </view>
</template>

<style scoped src="./fan-remarks.css"></style>
<style scoped src="./penalty-layout.css"></style>
<style scoped>
.score-page {
  box-sizing: border-box;
  padding: 6px 8px 0;
  background: var(--ui-bg, #f7f8fa);
  color: #171a1e;
}
.score-page::after {
  /* Keep the footer scrollable above the fixed navigation on short screens. */
  content: '';
  display: block;
  height: var(--bottom-nav-space);
}
.score-card {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: 6px;
  min-height: 540px;
  height: calc(100vh - 6px - var(--bottom-nav-space));
}
.score-table {
  --score-columns: minmax(40px, 1.25fr) repeat(8, minmax(0, 1fr)) minmax(56px, 1.45fr);
  --label-size: clamp(9px, calc(var(--score-vh, 1vh) * 1.55), 12px);
  --score-size: clamp(10px, calc(var(--score-vh, 1vh) * 2.2 - 1px), 16px);
  display: grid;
  grid-template-rows: repeat(3, minmax(0, .8fr)) repeat(19, minmax(0, 1fr));
  box-sizing: border-box;
  min-width: 0;
  overflow: hidden;
  border: 1px solid #d9dde1;
  border-radius: 6px;
  background: #fff;
  font-size: var(--label-size);
  text-align: center;
  line-height: 1.15;
}
.info-row, .score-row, .score-header { display: grid; grid-template-columns: var(--score-columns); min-height: 0; }
.info-row > text, .info-row > view, .info-row > button, .score-row > text, .score-row > view, .score-row > button,
.score-header > text, .score-header > view {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-right: 1px solid #e2e5e8;
  border-bottom: 1px solid #e2e5e8;
}
.info-row > view { grid-column: span 2; }
.info-row > .info-label { grid-column: 1; --fit-width: max(39px, 11vw); --fit-height: calc(var(--score-vh, 1vh) * 2); }
.seat-cell { --fit-chars: 1; --fit-width: 16vw; --fit-height: calc(var(--score-vh, 1vh) * 2); --fit-max: 14px; }
.fit-cell { container-type: size; }
.fit-text {
  line-height: 1.1;
  white-space: nowrap;
  font-size: min(var(--fit-max, 22px), var(--fit-height), calc((var(--fit-width) - 3px) / var(--fit-chars, 4)));
}
@supports (container-type: size) and (font-size: 1cqh) {
  .fit-text {
    font-size: min(var(--fit-max, 22px), 68cqh, calc((100cqw - 3px) / var(--fit-chars, 4)));
  }
}
.info-dark, .total-row, .rank-row { color: #fff; background: #6b7280; }
.info-label, .info-dark, .info-status, .score-header, .round-cell, .total-row, .rank-row { font-weight: 700; }
.info-status { color: #0f766e; }
.info-action, .row-button { box-sizing: border-box; width: 100%; height: 100%; margin: 0; padding: 0 1px; border-radius: 0; background: transparent; color: inherit; font-size: inherit; line-height: 1.1; }
.info-action { font-weight: 700; text-decoration: underline; }
.start-action { color: #0f766e; }
.start-action[disabled] { background: #f8f8f8; color: #808080; }
.score-header { background: #f9fafb; }
.header-sub { color: #606773; }
.score-value { font-size: var(--score-size); }
.cumulative { background: #fafafa; color: #646b75; font-size: calc(var(--label-size) + 1px); font-weight: 700; }
.positive { color: #13785f; }
.negative { color: #646b75; }
.discard-loss { color: #a63830; }
.self-draw-loss { color: #6539a6; }
.wind-east { color: #fff; background: #eaaa40; }
.wind-south { color: #fff; background: #56b879; }
.wind-west { color: #fff; background: #6393ed; }
.wind-north { color: #fff; background: #9a78e8; }
.remark-cell, .chase-button { --fit-width: max(55px, 13vw); --fit-height: calc(var(--score-vh, 1vh) * 2.5); }
.remark-cell { color: #0f766e; font-weight: 700; }
.short-remark { --fit-max: 13px; }
.row-button { display: flex; align-items: center; justify-content: center; font-weight: 700; }
.score-entry-label, .reset-button { font-size: 14px; }
.reset-button[disabled] { color: #dadee3; background: transparent; }
.reset-message { color: #444; font-size: 14px; line-height: 1.5; }
.match-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 40px; }
.save-match { box-sizing: border-box; flex: 0 0 auto; height: 32px; margin: 0; padding: 0 10px; border: 1px solid #c9c9c9; border-radius: 7px; background: rgba(255,255,255,.72); color: #121212; font-size: 13px; font-weight: 700; line-height: 30px; }
.save-pressed { background: #ededed; }
.match-times, .round-progress { font-size: clamp(10px, 2.6vw, 12px); font-variant-numeric: tabular-nums; }
.match-times { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 3px; color: #5d626a; }
.time-line { display: flex; flex-wrap: wrap; gap: 0 5px; }
.time-value, .round-progress { color: #35393e; }
.round-progress { flex: 0 0 auto; font-weight: 700; }

.modal-mask { position: fixed; z-index: 20; inset: 0; display: flex; align-items: center; justify-content: center; box-sizing: border-box; padding: 12px; background: rgba(0,0,0,.42); }
.modal-card { box-sizing: border-box; width: 100%; max-height: 90vh; overflow-y: auto; padding: 14px; border: 1px solid #d6d6d6; border-radius: 14px; background: #fff; color: #202020; box-shadow: 0 8px 26px rgba(0,0,0,.18); }
.modal-title { margin-bottom: 10px; color: #171717; font-size: 18px; line-height: 1.25; font-weight: 750; }
.small-modal { max-width: 304px; }
.name-modal-mask .small-modal { max-height: 100%; }
.score-modal, .chase-modal { max-width: 440px; }
.name-input-row { display: flex; align-items: center; gap: 8px; margin: 8px 0; }
.name-wind { display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 6px; color: #343434; background: #ededed; font-size: 14px; font-weight: 700; }
.name-input, .fan-input, .adjust-input { box-sizing: border-box; min-width: 0; border: 1px solid #ccc; border-radius: 5px; background: #fff; color: #202020; text-align: center; }
.name-input { flex: 1; height: 40px; padding: 5px 8px; font-size: 15px; font-weight: 700; }
.name-error, .draw-hint { padding: 6px 8px; border-left: 2px solid #555; color: #363636; background: #f3f3f3; font-size: 12px; }
.modal-actions { display: flex; gap: 8px; margin-top: 12px; }
.primary-button, .ghost-button { display: flex; align-items: center; justify-content: center; flex: 1; min-height: 44px; margin: 0; padding: 5px 10px; border: 1px solid #292929; border-radius: 6px; color: #fff; background: #292929; font-size: 15px; font-weight: 650; line-height: 1.2; }
.ghost-button { border-color: #bdbdbd; color: #363636; background: #fff; }
.fan-control { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; padding-bottom: 8px; border-bottom: 1px solid #ddd; font-size: 12px; }
.step-button, .fan-option, .player-choice { display: flex; align-items: center; justify-content: center; box-sizing: border-box; min-width: 0; margin: 0; padding: 0 3px; border-radius: 5px; color: #2c2c2c; font-size: 12px; line-height: 1.15; }
.step-button { min-width: 28px; min-height: 32px; border: 1px solid #ccc; background: #f7f7f7; }
.fan-input { width: 38px; height: 32px; font-size: 14px; }
.draw-label { display: flex; align-items: center; min-height: 32px; white-space: nowrap; }
.player-grid, .fan-group-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
.player-grid { margin-top: 8px; }
.form-player { display: flex; min-width: 0; flex-direction: column; gap: 3px; padding: 5px 2px; border: 1px solid #dedede; border-radius: 7px; background: #fafafa; }
.player-name { overflow: hidden; color: #222; font-size: 12px; font-weight: 700; text-align: center; text-overflow: ellipsis; white-space: nowrap; }
.player-choice { gap: 4px; min-height: 30px; background: transparent; }
.player-choice.selected { color: #161616; background: #e2e2e2; font-weight: 700; }
.choice-mark { display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 15px; height: 15px; border: 1px solid #8a8a8a; border-radius: 50%; font-size: 11px; }
.selected .choice-mark { border-color: #303030; color: #fff; background: #303030; }
.adjust-label { display: flex; align-items: center; justify-content: center; gap: 3px; color: #555; font-size: 11px; }
.adjust-input { width: 50%; height: 26px; font-size: 12px; }
.draw-hint { margin-top: 8px; }
.fan-heading { display: flex; justify-content: space-between; margin: 10px 0 6px; color: #555; font-size: 12px; }
.fan-table { height: 38vh; max-height: 400px; }
.fan-group { margin-bottom: 7px; }
.fan-group-label { display: block; margin-bottom: 4px; padding: 4px 7px; border-radius: 5px; color: #393939; background: #eee; font-size: 12px; font-weight: 700; }
.fan-option {
  min-height: 34px;
  border: 1px solid #d5d5d5;
  background: #fff;
  font-weight: 700;
}
.fan-option.fan-length-2 { font-size: 14px; }
.fan-option.fan-length-3 { font-size: 13px; }
.fan-option.fan-length-4 { font-size: 12px; }
.fan-option.selected { border-color: #303030; color: #fff; background: #303030; }
.fan-option[disabled], .step-button[disabled] { border-color: #ddd; color: #888; background: #f5f5f5; }
.chase-table { border: 1px solid #ddd; text-align: center; }
.chase-header, .chase-row { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); }
.chase-header { background: #f4f4f4; font-weight: 700; }
.chase-header > text, .chase-row > text { padding: 6px 1px; border-bottom: 1px solid #ddd; font-size: 12px; }
.empty-state { padding: 12px; color: #636363; font-size: 13px; }
.is-english .info-label, .is-english .score-header .remark-cell { --fit-max: 10px; }
.is-english .header-sub { font-size: 9px; }
.is-english .player-choice { gap: 2px; font-size: 10px; }
.is-english .fan-option { font-size: 10px; white-space: normal; overflow-wrap: anywhere; }
@media (max-height: 580px) { .fan-table { height: 25vh; } }
</style>
