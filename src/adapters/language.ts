import { readonly, ref } from 'vue'
import { showMessage } from './feedback'

export type AppLanguage = 'zh' | 'en'

const LANGUAGE_KEY = 'mcr-language'
const language = ref<AppLanguage>('zh')
const selectedLanguage = readonly(language)
let loaded = false

export function tr(chinese: string, english: string): string {
  return language.value === 'en' ? english : chinese
}

function toggleLanguage() {
  const next = language.value === 'zh' ? 'en' : 'zh'
  language.value = next
  try {
    uni.setStorageSync(LANGUAGE_KEY, next)
  } catch {
    showMessage(tr('无法保存语言偏好', 'Could not save the language preference'))
  }
}

export function useLanguage() {
  if (!loaded) {
    loaded = true
    try {
      if (uni.getStorageSync(LANGUAGE_KEY) === 'en') language.value = 'en'
    } catch {
      language.value = 'zh'
    }
  }
  return { language: selectedLanguage, tr, toggleLanguage }
}
