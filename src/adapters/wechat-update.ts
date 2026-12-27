import { computed, ref } from 'vue'

export function miniProgramVersion(buildVersion: string): string {
  try {
    const pkg = uni.getAccountInfoSync?.()?.miniProgram
    if (pkg?.envVersion === 'release' && pkg.version?.trim()) return pkg.version.trim()
  } catch {
    // 开发工具、体验版及部分老基础库拿不到线上版本。
  }
  return buildVersion
}

// 微信负责检查和下载。这里仅保存本次运行的提示状态，更新不接触存档。
export function createWechatUpdates() {
  const prompt = ref(false)
  const phase = ref<'idle' | 'downloading' | 'ready' | 'applying'>('idle')
  const ready = computed(() => phase.value === 'ready')
  const pending = ref(0)
  const postponed = ref(false)
  const available = computed(() => postponed.value && !prompt.value && ready.value && pending.value === 0)
  let manager: UniNamespace.UpdateManager | undefined
  let active = false
  let home: (() => boolean) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function safe() {
    return active && ready.value && pending.value === 0 && home?.() === true
  }

  function hide() {
    clearTimeout(timer)
    timer = undefined
    prompt.value = false
  }

  function schedule() {
    if (timer !== undefined || prompt.value || postponed.value || !active || !home || !ready.value || pending.value) return
    // 等页面切换结束，避免刚点完“新建对局”时弹窗。
    timer = setTimeout(() => {
      timer = undefined
      if (safe()) prompt.value = true
    }, 350)
  }

  function install() {
    if (manager) return
    try {
      const update = uni.getUpdateManager?.()
      if (!update || typeof update.applyUpdate !== 'function') return
      manager = update
      update.onUpdateReady(() => {
        if (phase.value === 'applying') return
        phase.value = 'ready'
        schedule()
      })
      update.onUpdateFailed(() => {
        phase.value = 'idle'
        hide()
      })
      update.onCheckForUpdate(result => {
        if (!ready.value && phase.value !== 'applying') phase.value = result?.hasUpdate ? 'downloading' : 'idle'
      })
    } catch {
      // 老版本或接口异常时继续正常启动。
    }
  }

  function foreground(shown: boolean) {
    active = shown
    if (shown) schedule()
    else hide()
  }

  function enterHome(guard: () => boolean) {
    if (home !== guard) hide()
    home = guard
    schedule()
  }

  function leaveHome(guard: () => boolean) {
    if (home !== guard) return
    home = undefined
    hide()
  }

  // 用户可在云请求返回前离开房间。所有在途请求结束后才重新判断首页是否安全。
  function hold() {
    pending.value++
    hide()
    let released = false
    return () => {
      if (released) return
      released = true
      pending.value--
      schedule()
    }
  }

  function later() {
    postponed.value = true
    hide()
  }

  function open() {
    if (available.value && safe()) prompt.value = true
  }

  function confirm() {
    if (!prompt.value || !manager || !safe()) return hide()
    phase.value = 'applying'
    hide()
    try {
      manager.applyUpdate()
      return true
    } catch {
      postponed.value = true
      phase.value = 'ready'
      return false
    }
  }

  return { install, foreground, enterHome, leaveHome, hold, prompt, ready, available, confirm, later, open }
}

export const wechatUpdates = createWechatUpdates()
