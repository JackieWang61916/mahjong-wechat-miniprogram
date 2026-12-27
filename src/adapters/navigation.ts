import type { Ref } from 'vue'
import { showMessage } from './feedback'
import { tr } from './language'
import { discardUnopenedMatch, loadMatches, prepareNewMatch, type MatchLaunch } from './storage'

const routes = {
  home: 'pages/index/index',
  score: 'pages/scoreboard/index',
  history: 'pages/history/index',
} as const

export type Section = keyof typeof routes

type TouchEventLike = {
  touches?: ArrayLike<{ clientX: number; clientY: number }>
  changedTouches?: ArrayLike<{ clientX: number; clientY: number }>
}

export function useNavGesture(collapsed: Ref<boolean>, persist?: (value: boolean) => void) {
  let start: { x: number; y: number } | undefined
  let lastSwipeAt = 0

  function setCollapsed(value: boolean) {
    collapsed.value = value
    persist?.(value)
  }

  function toggleNav() {
    if (Date.now() - lastSwipeAt >= 350) setCollapsed(!collapsed.value)
  }

  function beginGesture(event: TouchEventLike) {
    const touch = event.touches?.[0]
    start = touch && { x: touch.clientX, y: touch.clientY }
  }

  function cancelGesture() {
    start = undefined
  }

  function endGesture(event: TouchEventLike) {
    const touch = event.changedTouches?.[0]
    const origin = start
    cancelGesture()
    if (!origin || !touch) return
    const dy = touch.clientY - origin.y
    if (Math.abs(dy) < 24 || Math.abs(dy) <= Math.abs(touch.clientX - origin.x)) return
    lastSwipeAt = Date.now()
    setCollapsed(dy > 0)
  }

  return { toggleNav, beginGesture, endGesture, cancelGesture }
}

export function getAppShareMessage() {
  return {
    title: tr('国标麻将计分', 'MCR Mahjong Scorekeeper'),
    path: `/${routes.home}`,
    imageUrl: '/static/share-cover.png',
  }
}

let activeNavigation: { finish: () => void; launch?: MatchLaunch; accepted: boolean } | undefined
let pendingNew: MatchLaunch | undefined

// 更新只允许在独立首页执行，避免丢掉页面栈中的计分表或尚未完成的跳转。
export function canRestartFromHome(): boolean {
  if (activeNavigation || pendingNew) return false
  try {
    const stack = getCurrentPages()
    return stack.length === 1 && stack[0]?.route === routes.home
  } catch {
    return false
  }
}

function reachedScoreboard(id: string) {
  return getCurrentPages().some((page) =>
    page.route === routes.score && (page as { options?: { id?: string } }).options?.id === id)
}

function navigate(destination: { url: string } | { delta: number }, launch?: MatchLaunch) {
  if (activeNavigation) return
  const initialDepth = getCurrentPages().length
  const retry = launch && pendingNew === launch
  if (launch) pendingNew = launch
  // Ignore late callbacks from a previous transition, including after a timeout.
  const finish = () => {
    if (activeNavigation?.finish !== finish) return
    clearTimeout(timeout)
    activeNavigation = undefined
  }
  const success = () => {
    if (activeNavigation?.finish !== finish) return
    activeNavigation.accepted = true
    // Some clients acknowledge navigateTo before the destination joins the stack.
    if (launch && !reachedScoreboard(launch.match.id)) return
    finish()
    if (launch === pendingNew) pendingNew = undefined
  }
  const fail = () => {
    if (activeNavigation?.finish !== finish || activeNavigation.accepted) return
    if (launch && reachedScoreboard(launch.match.id)) return success()
    finish()
    try {
      // A failed retry says nothing about the first navigation still in flight.
      if (launch && !retry && pendingNew === launch) {
        pendingNew = undefined
        discardUnopenedMatch(launch)
      }
    } catch {
      showMessage(tr('打开失败，请检查历史对局', 'Could not open match. Check your history.'))
      return
    }
    showMessage(tr('页面打开失败，请重试', 'Could not open the page. Try again.'))
  }
  activeNavigation = { finish, launch, accepted: false }
  const timeout = setTimeout(() => {
    if (launch ? reachedScoreboard(launch.match.id) : getCurrentPages().length !== initialDepth) {
      success()
      return
    }
    // A delayed native page may still need the saved ID after we unlock input.
    finish()
    showMessage(tr('页面仍在打开，请稍候或重试', 'Still opening. Please wait or retry.'))
  }, 2000)
  const callbacks = {
    success, fail,
    complete(result?: { errMsg?: string }) {
      if (result?.errMsg?.includes(':fail')) fail()
      else if (!launch || result?.errMsg?.endsWith(':ok')) success()
    },
  }
  try {
    if ('url' in destination) uni.navigateTo({ ...destination, ...callbacks })
    else uni.navigateBack({ ...destination, ...callbacks })
  } catch {
    fail()
  }
}

function scoreUrl(id: string) {
  return `/${routes.score}?id=${encodeURIComponent(id)}`
}

export function openMatch(id: string) {
  navigate({ url: scoreUrl(id) })
}

export function openNewMatch() {
  if (activeNavigation) return
  try {
    const launch = prepareNewMatch(pendingNew)
    navigate({ url: scoreUrl(launch.match.id) }, launch)
  } catch {
    showMessage(tr('新建对局失败，请重试', 'Could not create a match. Try again.'))
  }
}

export function setPageTitle(title: string) {
  // The original scoreboard sets its title after resolving the requested match.
  if (pendingNew && reachedScoreboard(pendingNew.match.id)) {
    if (activeNavigation?.launch === pendingNew) activeNavigation.finish()
    pendingNew = undefined
  }
  uni.setNavigationBarTitle({ title })
}

export function goHome(reason: 'missing' | 'user' = 'missing') {
  uni.reLaunch({
    url: `/${routes.home}`,
    success() {
      if (reason === 'missing') showMessage(tr('未能读取对局，请检查历史对局', 'Could not read match. Check your history.'))
    },
    fail: () => showMessage(tr('返回首页失败，请重试', 'Could not return home. Try again.')),
  })
}

export function openSection(section: Section) {
  const route = routes[section]
  const stack = getCurrentPages()
  // Once WeChat accepts a launch, keep blocking duplicate launches but allow
  // the home screen's other entry while its destination is still pending.
  if (activeNavigation) {
    if (!activeNavigation.accepted || section !== 'history' || stack[stack.length - 1]?.route !== routes.home) return
    activeNavigation.finish()
  }
  const index = stack.map((page) => page.route).lastIndexOf(route)
  if (index >= 0) {
    const delta = stack.length - index - 1
    if (delta > 0) navigate({ delta })
    return
  }
  if (section === 'score') {
    try {
      const matches = loadMatches({ strict: true })
      const match = matches.find((item) => item.startTime > 0 && !item.endTime)
        || matches.find((item) => !item.endTime)
        || matches[0]
      if (match) openMatch(match.id)
      else openNewMatch()
    } catch {
      showMessage(tr('无法打开对局，请重试', 'Could not open the match. Try again.'))
    }
    return
  }
  navigate({ url: `/${route}` })
}
