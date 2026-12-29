export function showMessage(message: string): void {
  uni.showToast({ title: message, icon: 'none', duration: 1800 })
}

let fanPromptPending = false

export function confirmFanSelection(): Promise<boolean> {
  if (fanPromptPending) return Promise.resolve(false)
  fanPromptPending = true
  return new Promise((resolve) => {
    uni.showModal({
      title: '番种提示',
      content: '当前番种与已选番种存在重复计分关系。继续选择会保留标签，自动算番时不重复加番。',
      confirmText: '继续选择',
      cancelText: '取消',
      success: ({ confirm }) => resolve(confirm),
      fail: () => resolve(false),
      complete: () => { fanPromptPending = false },
    })
  })
}

export function hideKeyboard(): void {
  uni.hideKeyboard()
}

type ViewportInsets = { top: number; bottom: number }

export function observeInputViewport(onChange: (insets: ViewportInsets) => void): () => void {
  // #ifdef H5
  const viewport = window.visualViewport
  if (viewport) {
    const update = () => onChange({
      top: viewport.offsetTop,
      bottom: Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop),
    })
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }
  // #endif
  onChange({ top: 0, bottom: 0 })
  return () => {}
}
