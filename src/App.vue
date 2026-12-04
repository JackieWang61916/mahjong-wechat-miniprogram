<script setup lang="ts">
import { onLaunch } from '@dcloudio/uni-app'

onLaunch(() => {
  // 规则版本固定在页面状态中，后续可从设置页切换规则集。
})
</script>

<template>
  <slot />
</template>
