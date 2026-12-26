<script setup lang="ts">
import { computed, ref } from 'vue'
import { useLanguage } from '../adapters/language'
import { roundBreakdown, type RoundRecord } from '../core/matches'
import { penaltyTotals, type RoundPenalty } from '../core/penalties'
import { penaltyLabel, signedPoints } from './penalty-labels'

const props = defineProps<{
  names: string[]
  entries: RoundPenalty[]
  record?: RoundRecord
  editable?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ edit: [seat: number]; remove: [seat: number] }>()
const { tr } = useLanguage()
const expanded = ref(false)
const compact = computed(() => props.editable && props.entries.length > 1)
const stackNames = computed(() => props.names.some(name => name.length > 3)
  || props.entries.some(entry => entry.changes.some(n => Math.abs(n) >= 1000)))
const net = computed(() => penaltyTotals(props.entries).reduce((a, b) => a + b, 0))
const rows = computed(() => {
  if (!props.record) return []
  const parts = roundBreakdown(props.record)
  return [
    { label: tr('牌分', 'Hand'), values: parts.base },
    { label: tr('调整', 'Adj.'), values: parts.adjustments },
    { label: tr('处罚', 'Penalty'), values: parts.penalties },
    { label: tr('本盘', 'Net'), values: parts.net },
  ]
})
</script>

<template>
  <view class="penalty-details">
    <view v-if="record && true" class="breakdown">
      <view class="line heading"><text>{{ tr('选手', 'Player') }}</text><text v-for="(name, i) in names" :key="i" class="name">{{ name }}</text></view>
      <view v-for="(row, r) in rows" :key="row.label" class="line" :class="{ heading: r === 3 }">
        <text>{{ row.label }}</text>
        <text v-for="(n, i) in row.values" :key="i" class="points" :class="{ loss: r === 2 && n < 0, gain: n > 0 }">{{ signedPoints(n) }}</text>
      </view>
    </view>
    <button v-if="compact" class="summary" @tap="expanded = !expanded">
      <text>{{ entries.length }} {{ tr('人停和 · 净变动', 'stopped · Net') }} {{ signedPoints(net) }}</text>
      <text>{{ expanded ? tr('收起', 'Hide') : tr('展开', 'Show') }}</text>
    </button>
    <template v-if="!compact || expanded">
      <view v-for="entry in entries" :key="entry.seat" class="penalty-item">
        <view class="item-head">
          <text class="name">{{ names[entry.seat] }} · {{ penaltyLabel(entry.kind) }} · {{ tr('停和', 'Stopped') }}</text>
          <button v-if="editable" class="penalty-edit" :disabled="disabled" @tap="emit('edit', entry.seat)">{{ tr('修改', 'Edit') }}</button>
          <button v-if="editable" class="penalty-remove" :disabled="disabled" @tap="emit('remove', entry.seat)">{{ tr('撤销', 'Undo') }}</button>
        </view>
        <view class="changes" :class="{ stacked: stackNames }">
          <view v-for="(n, i) in entry.changes" :key="i" class="change">
            <text class="name">{{ names[i] }}</text>
            <text class="points" :class="{ loss: n < 0, gain: n > 0 }">{{ signedPoints(n) }}</text>
          </view>
        </view>
      </view>
    </template>
  </view>
</template>

<style scoped>
.penalty-details { font-size: 12px; color: #333; margin-top: 7px; }
.breakdown { border: 1px solid #ddd; border-radius: 7px; overflow: hidden; text-align: center; }
.line { display: grid; grid-template-columns: 1.2fr repeat(4,minmax(0,1fr)); align-items: center; padding: 7px 2px; border-bottom: 1px solid #e5e7eb; }
.line:last-child { border: none; }
.heading { background: #f8f8f8; font-weight: 700; }
.name { min-width: 0; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.points { font-size: 15px; line-height: 1.25; font-weight: 700; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.loss { color: #a63830; }
.gain { color: #13785f; }
.penalty-item, .summary { margin-top: 6px; border-left: 3px solid #a63830; border-radius: 4px; background: #fdf5f3; color: #a63830; padding: 5px 7px; }
.item-head, .summary { display: flex; justify-content: space-between; align-items: center; font-weight: 650; font-size: 13px; line-height: 1.4; }
.item-head .name { flex: 1; }
.summary { min-height: 36px; }
.penalty-edit, .penalty-remove { min-width: 42px; min-height: 32px; padding: 3px; margin: 0; background: transparent; color: #555; text-decoration: underline; font-size: 12px; line-height: 1.4; }
.changes { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 5px; margin-top: 2px; color: #444; }
.change { display: flex; flex-wrap: wrap; min-width: 0; align-items: center; gap: 0 4px; }
.stacked .change { display: grid; grid-template-columns: minmax(0, 1fr); text-align: center; }
</style>
