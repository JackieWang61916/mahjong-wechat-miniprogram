<script setup lang="ts">
import { computed, ref } from 'vue'
import { useLanguage } from '../adapters/language'
import { hideKeyboard } from '../adapters/feedback'
import { roundChanges, WINDS } from '../core/matches'
import { applyPenalty, isStopped, parsePenaltyChange, penaltyKinds, type PenaltyKind, type RoundPenalty, type PenaltyTarget } from '../core/penalties'
import { penaltyLabel, signedPoints } from './penalty-labels'

const props = defineProps<{
  title: string
  names: string[]
  fields: PenaltyTarget & { fan: string | number; adjustments: (string | number)[] }
  draw: boolean
  previousSeat: number
  disabled?: boolean
}>()
const emit = defineEmits<{ save: [value: RoundPenalty]; cancel: [] }>()
const { tr, language } = useLanguage()
const existing = props.fields.penalties?.find(item => item.seat === props.previousSeat)
const seat = ref(existing?.seat ?? -1)
const kind = ref<PenaltyKind | null>(existing?.kind ?? null)
const inputs = ref((existing?.changes ?? [0,0,0,0]).map(String))
const changes = computed(() => inputs.value.map(parsePenaltyChange))
const sum = computed(() => changes.value.includes(null) ? null :
  changes.value.reduce<number>((acc, n) => acc + (n ?? 0), 0))
const zero = computed(() => changes.value.every(n => n === 0))
const entry = computed<RoundPenalty | null>(() => {
  if (seat.value < 0 || !kind.value || sum.value === null || blocked(seat.value)) return null
  return { seat: seat.value, kind: kind.value, changes: changes.value.map(n => n ?? 0) }
})
const preview = computed(() => {
  if (!entry.value) return null
  const next = applyPenalty(props.fields, props.previousSeat, entry.value)
  const fan = Number(next.fan)
  if (!props.draw && (next.winner < 0 || next.discarder < 0 || !Number.isSafeInteger(fan) || fan < 8)) return null
  const adjustments = next.adjustments.map(Number)
  if (!adjustments.every(Number.isFinite)) return null
  return roundChanges({ ...next, adjustments, draw: props.draw, fan: props.draw ? 0 : fan, fanIds: [] })
})
const explanation = computed(() => {
  if (kind.value === 'underMin') return tr('牌型成立，起和番不足 8 番。', 'Complete hand below the 8-fan minimum.')
  if (kind.value === 'wrongTile') return tr('已经听牌，但所报的牌不能和。', 'Ready hand, but this tile does not complete it.')
  if (kind.value === 'notReady') return tr('尚未听牌就报和。', 'Declaring a win before the hand is ready.')
  return tr('请选择本次处罚类型。', 'Select the reason for this penalty.')
})
const notice = computed(() => {
  if (sum.value === null) return tr('请填写整数，绝对值最多 100 万。', 'Enter whole numbers from −1,000,000 to 1,000,000.')
  if (seat.value < 0) return tr('请勾选受罚选手。', 'Select the penalized player.')
  if (!props.draw && props.fields.winner === seat.value) return tr('暂存后将取消该选手的和牌选择。', 'Saving clears this player’s win.')
  if (zero.value) return tr('四家均为 0，仅记录本盘停和。', 'All zero. Only the win restriction will be saved.')
  return existing ? tr('保存后替换这笔处罚的四家分数。', 'Replaces all four changes for this penalty.')
    : tr('受罚选手本盘停和，仍可点炮。', 'The penalized player can deal in but cannot win this hand.')
})

function blocked(index: number) {
  return index !== props.previousSeat && isStopped(props.fields.penalties, index)
}
function input(index: number, event: Event) {
  inputs.value[index] = (event as CustomEvent<{ value: string }>).detail.value
}
function flip(index: number) {
  const value = inputs.value[index].trim().normalize('NFKC').replace(/[−–—]/g, '-')
  inputs.value[index] = value.startsWith('-') ? value.slice(1) || '0'
    : value === '0' || !value ? '-' : '-' + value.replace(/^\+/, '')
}
function save() {
  if (!entry.value || props.disabled) return
  hideKeyboard()
  emit('save', entry.value)
}
</script>

<template>
  <view class="penalty-card">
    <view class="head">
      <text class="title">{{ title }} · {{ tr('本盘处罚', 'Penalty') }}</text>
      <text>{{ existing ? tr('修改处罚', 'Edit') : tr('手动录分', 'Manual') }}</text>
    </view>
    <view class="caption">{{ tr('处罚类型', 'Reason') }}</view>
    <view class="kinds">
      <button v-for="item in penaltyKinds" :key="item" :id="'reason-' + item" class="penalty-kind" :class="{ active: kind === item }"
        :aria-pressed="kind === item" @tap="kind = item">{{ penaltyLabel(item) }}</button>
    </view>
    <view class="description">{{ explanation }}</view>
    <view class="caption"><text>{{ tr('四家分数变动', 'Point changes') }}</text><text>{{ tr('正数加分 · 负数扣分', '+ gain · − loss') }}</text></view>
    <view class="four">
      <view v-for="(name, i) in names" :key="i" class="player" :class="{ chosen: seat === i }">
        <view class="name"><text class="wind">{{ language === 'en' ? ['E','S','W','N'][i] : WINDS[i] }}</text><text class="nickname">{{ name }}</text></view>
        <button :id="'penalty-seat-' + i" class="penalty-seat" :class="{ selected: seat === i }" :disabled="blocked(i)"
          :aria-label="name + tr('受罚', ' penalized')" :aria-pressed="seat === i" @tap="seat = i">
          <text v-if="!blocked(i)" class="mark">{{ seat === i ? '✓' : '' }}</text>
          {{ blocked(i) ? tr('已停和', 'Stopped') : tr('受罚', 'Foul') }}
        </button>
        <input :id="'penalty-value-' + i" class="penalty-input" :class="{ loss: (changes[i] ?? 0) < 0, gain: (changes[i] ?? 0) > 0, small: inputs[i].length > 4 }"
          type="text" inputmode="numeric" :value="inputs[i]" :aria-label="name + tr('处罚分数变动', ' penalty change')"
          :maxlength="16" :cursor-spacing="42" :select-all-on-focus="inputs[i] === '0'" placeholder="0" @input="input(i, $event)" />
        <button :id="'penalty-sign-' + i" class="penalty-sign" @tap="flip(i)">{{ tr('切换正负', '± Sign') }}</button>
      </view>
    </view>
    <view class="preview" aria-live="polite">
      <view class="summary"><text>{{ tr('本次净变动', 'Net change') }}</text><text class="num">{{ sum === null ? '—' : signedPoints(sum) }}</text></view>
      <view class="line"><text></text><text v-for="(name, i) in names" :key="i" class="nickname">{{ name }}</text></view>
      <view class="line">
        <text>{{ tr('本次处罚', 'Penalty') }}</text>
        <text v-for="(n, i) in changes" :key="i" class="num" :class="{ loss: (n ?? 0) < 0, gain: (n ?? 0) > 0 }">{{ n === null ? '—' : signedPoints(n) }}</text>
      </view>
      <view class="line">
        <text>{{ tr('本盘预计', 'Hand') }}</text>
        <text v-for="(_, i) in names" :key="i" class="num">{{ preview ? signedPoints(preview[i]) : '—' }}</text>
      </view>
    </view>
    <view class="notice" :class="{ loss: sum === null }" aria-live="polite">{{ notice }}</view>
    <view class="actions">
      <button class="penalty-cancel" @tap.stop="emit('cancel')">{{ tr('取消', 'Cancel') }}</button>
      <button class="penalty-keep active" :disabled="disabled || !entry" @tap.stop="save">
        {{ zero && entry ? tr('仅记停和', 'Block win only') : existing ? tr('保存修改', 'Save edit') : tr('暂存处罚', 'Save draft') }}
      </button>
    </view>
  </view>
</template>

<style scoped>
.penalty-card { box-sizing: border-box; max-height: 90vh; overflow-y: auto; padding: 14px; background: #fff; color: #222; border: 1px solid #d6d6d6; border-radius: 14px; font-size: 12px; line-height: 1.45; }
.head, .caption, .summary { display: flex; justify-content: space-between; align-items: center; gap: 4px; color: #555; }
.title { color: #171717; font-size: 18px; font-weight: 750; }
.caption { margin: 10px 0 6px; }
.kinds, .four, .line, .actions { display: grid; gap: 5px; grid-template-columns: repeat(3,minmax(0,1fr)); }
.penalty-kind, .penalty-seat, .penalty-sign, .penalty-cancel, .penalty-keep { display: flex; align-items: center; justify-content: center; min-width: 0; width: 100%; margin: 0; min-height: 38px; border: 1px solid #ddd; border-radius: 6px; background: #f8f8f8; font-size: 13px; font-weight: 650; line-height: 1.2; padding: 4px 2px; }
.description { margin-top: 6px; padding-bottom: 10px; border-bottom: 1px solid #ddd; color: #555; }
.four { grid-template-columns: repeat(4,minmax(0,1fr)); }
.player { min-width: 0; display: flex; flex-direction: column; gap: 5px; padding: 8px 4px 3px; border-radius: 7px; border: 1px solid #dedede; background: #fafafa; text-align: center; }
.player.chosen { border-color: #282828; }
.name { display: flex; align-items: center; justify-content: center; gap: 4px; min-width: 0; font-weight: 700; font-size: 13px; }
.wind { color: #606773; font-weight: 400; font-size: 11px; }
.nickname { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.penalty-seat, .penalty-sign { background: transparent; font-size: 12px; font-weight: 400; min-height: 34px; border: none; gap: 3px; }
.penalty-sign { color: #555; }
.penalty-seat.selected { background: #e2e2e2; font-weight: 700; }
.mark { display: flex; align-items: center; justify-content: center; width: 14px; height: 14px; font-size: 10px; border: 1px solid #888; border-radius: 50%; }
.selected .mark, .active { color: #fff; background: #292929; border-color: #292929; }
.penalty-input { width: 100%; min-width: 0; box-sizing: border-box; height: 40px; border: 1px solid #ddd; border-radius: 6px; background: #fff; text-align: center; font-weight: 700; font-size: 20px; }
.penalty-input { font-family: inherit; }
.penalty-input.small { font-size: 13px; }
.preview { margin: 12px 0 8px; border: 1px solid #dedede; border-radius: 7px; overflow: hidden; padding-bottom: 6px; }
.summary { padding: 7px 9px; color: #222; background: #f8f8f8; font-weight: 650; }
.line { margin: 5px 5px 0; grid-template-columns: 1.35fr repeat(4,minmax(0,1fr)); gap: 2px; text-align: center; color: #555; }
.num { font-size: 15px; line-height: 1.2; color: #222; font-weight: 700; overflow-wrap: anywhere; }
.notice { color: #555; }
.loss { color: #a63830; }
.gain { color: #13785f; }
.actions { margin-top: 12px; gap: 8px; grid-template-columns: repeat(2,minmax(0,1fr)); }
.penalty-cancel, .penalty-keep { min-height: 44px; font-size: 15px; border-color: #292929; }
.penalty-cancel { background: #fff; }
.penalty-keep[disabled] { background: #999; color: white; border-color: #999; }
@media (max-width: 350px) {
  .penalty-card { padding: 10px; }
  .four { gap: 3px; }
  .player { padding-inline: 2px; }
  .line { font-size: 11px; }
}
</style>
