import { showMessage } from './feedback'
import { tr } from './language'
import { createMatch, loadMatches } from './storage'

const routes = {
  home: 'pages/index/index',
  score: 'pages/scoreboard/index',
  history: 'pages/history/index',
} as const

export type Section = keyof typeof routes

export function getAppShareMessage() {
  return {
    title: tr('国标麻将计分', 'MCR Mahjong Scorekeeper'),
    path: `/${routes.home}`,
    imageUrl: '/static/share-cover.png',
  }
}

let activeNavigation: (() => void) | undefined

function navigate(destination: { url: string } | { delta: number }) {
  if (activeNavigation) return
  const initialDepth = getCurrentPages().length
  // Ignore late callbacks from a previous transition, including after a timeout.
  const finish = () => {
    if (activeNavigation !== finish) return
    clearTimeout(timeout)
    activeNavigation = undefined
  }
  const fail = () => {
    if (activeNavigation !== finish) return
    finish()
    showMessage(tr('页面打开失败，请重试', 'Could not open the page. Try again.'))
  }
  activeNavigation = finish
  const timeout = setTimeout(() => {
    if (getCurrentPages().length === initialDepth) fail()
    else finish()
  }, 2000)
  const callbacks = { success: finish, fail, complete: finish }
  try {
    if ('url' in destination) uni.navigateTo({ ...destination, ...callbacks })
    else uni.navigateBack({ ...destination, ...callbacks })
  } catch {
    fail()
  }
}

export function openMatch(id: string) {
  navigate({ url: `/${routes.score}?id=${encodeURIComponent(id)}` })
}

export function openNewMatch() {
  if (activeNavigation) return
  try {
    openMatch(createMatch().id)
  } catch {
    showMessage(tr('新建对局失败，请重试', 'Could not create a match. Try again.'))
  }
}

export function setPageTitle(title: string) {
  uni.setNavigationBarTitle({ title })
}

export function goHome() {
  uni.reLaunch({ url: `/${routes.home}` })
}

export function openSection(section: Section) {
  if (activeNavigation) return
  const route = routes[section]
  const stack = getCurrentPages()
  const index = stack.map((page) => page.route).lastIndexOf(route)
  if (index >= 0) {
    const delta = stack.length - index - 1
    if (delta > 0) navigate({ delta })
    return
  }
  if (section === 'score') {
    try {
      const matches = loadMatches()
      const match = matches.find((item) => item.startTime > 0 && !item.endTime)
        ?? matches.find((item) => !item.endTime)
        ?? matches[0]
        ?? createMatch()
      openMatch(match.id)
    } catch {
      showMessage(tr('无法打开对局，请重试', 'Could not open the match. Try again.'))
    }
    return
  }
  navigate({ url: `/${route}` })
}
