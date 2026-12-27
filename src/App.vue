<script setup lang="ts">
// #ifdef MP-WEIXIN
import { onHide, onLaunch, onShow } from '@dcloudio/uni-app'
import { wechatUpdates } from './adapters/wechat-update'

onLaunch(wechatUpdates.install)
onShow(() => wechatUpdates.foreground(true))
onHide(() => wechatUpdates.foreground(false))
// #endif
</script>

<template>
  <slot />
</template>
