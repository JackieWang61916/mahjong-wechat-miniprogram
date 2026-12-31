import { showMessage } from '../adapters/feedback'
import { tr, useLanguage } from '../adapters/language'
import type { MatchRecord } from '../core/matches'
import { createResults } from './results'
import { resultsXlsx } from './workbook'

declare const wx: Pick<typeof uni, 'getFileSystemManager' | 'getDeviceInfo' | 'openDocument'
  | 'saveFileToDisk' | 'shareFileMessage'> & { env: { USER_DATA_PATH: string } }

export type ResultFormat = 'xlsx' | 'json'

function offerCopy(text: string, current: () => boolean) {
  uni.showModal({
    title: tr('无法发送 JSON 文件', 'Cannot send a JSON file'),
    content: tr('是否将本次成绩复制到剪贴板？', 'Copy these results to the clipboard?'),
    confirmText: tr('复制', 'Copy'),
    success: ({ confirm }) => {
      if (confirm && current()) uni.setClipboardData({
        data: text,
        fail: () => showMessage(tr('复制失败，请减少选择后重试', 'Could not copy. Try fewer matches.')),
      })
    },
  })
}

// 由用户选择格式后直接调用微信文件接口，文件名不使用昵称或内部编号。
export function sendResults(matches: readonly MatchRecord[], format: ResultFormat, current: () => boolean) {
  const results = createResults(matches)
  const data = format === 'json' ? JSON.stringify(results, null, 2)
    : resultsXlsx(results, useLanguage().language.value, matches)
  const stamp = results.matches[0].end.replace(/\D/g, '')
  const fileName = `MCR-${stamp}-${matches.length}.${format}`
  const platform = wx.getDeviceInfo?.().platform
  const saveToDisk = (platform === 'windows' || platform === 'mac') && typeof wx.saveFileToDisk === 'function'
  // 手机预览期间微信仍需读取源文件，复用固定路径，转发时另传带日期的文件名。
  const localName = saveToDisk ? fileName : `MCR-results.${format}`
  const filePath = `${wx.env.USER_DATA_PATH}/${localName}`
  const fs = wx.getFileSystemManager()
  const clean = () => {
    try { fs.unlinkSync(filePath) } catch { /* 系统可能已回收临时文件 */ }
  }
  try {
    if (typeof data === 'string') fs.writeFileSync(filePath, data, 'utf8')
    else fs.writeFileSync(filePath, data)
  } catch (error) {
    clean()
    throw error
  }

  return new Promise<void>(resolve => {
    function finish() {
      clean()
      resolve()
    }
    function fallback(error?: { errMsg?: string }) {
      if (!current() || /cancel|取消/i.test(error?.errMsg ?? '')) return finish()
      if (typeof data === 'string') {
        finish()
        offerCopy(data, current)
        return
      }
      const failed = (reason?: { errMsg?: string }) => {
        finish()
        if (current() && !/cancel|取消/i.test(reason?.errMsg ?? '')) {
          showMessage(tr('无法打开 Excel，请更新微信后重试', 'Cannot open Excel. Please update WeChat.'))
        }
      }
      try {
        wx.openDocument({ filePath, fileType: 'xlsx', showMenu: true, success: () => resolve(), fail: failed })
      } catch {
        failed()
      }
    }
    try {
      if (saveToDisk) {
        wx.saveFileToDisk({ filePath, success: finish, fail: fallback })
      } else if (typeof wx.shareFileMessage === 'function') {
        wx.shareFileMessage({ filePath, fileName, success: finish, fail: fallback })
      } else fallback()
    } catch {
      fallback()
    }
  })
}
