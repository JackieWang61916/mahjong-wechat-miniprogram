import { showMessage } from '../adapters/feedback'
import { tr, useLanguage } from '../adapters/language'
import type { MatchRecord } from '../core/matches'
import { createScorecard, hasScorecard, type Scorecard } from './report'
import { CARD_HEIGHT, CARD_WIDTH, drawScorecard } from './poster'
import { sendResults, type ResultFormat } from './file'

// 微信 2D 画布直接传实例，不需要旧版 canvasId。
declare const wx: Pick<typeof uni, 'createOffscreenCanvas' | 'showShareImageMenu' | 'previewImage'> & {
  canvasToTempFilePath(options: Omit<UniNamespace.CanvasToTempFilePathOptions, 'canvasId' | 'canvas'>
    & { canvas: UniNamespace.OffscreenCanvas }): void
}

function exportImage(report: Scorecard) {
  const size = { width: CARD_WIDTH, height: CARD_HEIGHT }
  const canvas = wx.createOffscreenCanvas({ type: '2d', ...size })
  const context = canvas.getContext('2d') as CanvasRenderingContext2D
  drawScorecard(context, report, useLanguage().language.value)
  return new Promise<string>((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas, ...size, destWidth: CARD_WIDTH, destHeight: CARD_HEIGHT, fileType: 'png',
      success: ({ tempFilePath }) => tempFilePath ? resolve(tempFilePath) : reject(new Error('No image')),
      fail: reject,
    })
  })
}

function openMenu(path: string, active: () => boolean) {
  function preview() {
    if (!active()) return
    wx.previewImage({
      urls: [path], showmenu: true,
      fail: () => showMessage(tr('无法预览成绩单，请重试', 'Could not open scorecard. Please retry.')),
    })
  }
  if (typeof wx.showShareImageMenu !== 'function') return preview()
  try {
    wx.showShareImageMenu({
      path, needShowEntrance: false,
      fail: error => { if (!/cancel|取消/i.test(error.errMsg)) preview() },
    })
  } catch {
    preview()
  }
}

async function shareImage(match: MatchRecord, active: () => boolean) {
  const report = createScorecard(match)
  if (!report) throw new Error('Invalid scorecard')
  if (typeof wx.createOffscreenCanvas !== 'function') {
    showMessage(tr('请更新微信后生成成绩单', 'Please update WeChat to create a scorecard.'))
    return
  }
  const path = await exportImage(report)
  if (active()) openMenu(path, active)
}

let preparing = false

async function chooseFormat(matches: readonly MatchRecord[], batch: boolean, current: () => boolean) {
  if (preparing || !current()) return
  if (!matches.length || !matches.every(hasScorecard)) {
    showMessage(tr('仅支持已完局的成绩', 'Only finished matches can be exported.'))
    return
  }
  const top = () => getCurrentPages().slice(-1)[0]
  const page = top()
  const active = () => page === top() && current()
  const formats: ('image' | ResultFormat)[] = batch ? ['xlsx', 'json'] : ['image', 'xlsx', 'json']
  const labels = {
    image: tr('分享成绩单图片', 'Share scorecard image'),
    xlsx: tr('导出 Excel（.xlsx）', 'Export Excel (.xlsx)'),
    json: tr('导出 JSON（.json）', 'Export JSON (.json)'),
  }
  preparing = true
  try {
    await new Promise<void>((resolve, reject) => {
      uni.showActionSheet({
        itemList: formats.map(format => labels[format]),
        success: ({ tapIndex }) => {
          const format = formats[tapIndex]
          if (!format || !active()) return resolve()
          try {
            resolve(format === 'image' ? shareImage(matches[0], active) : sendResults(matches, format, active))
          } catch (error) {
            reject(error)
          }
        },
        fail: error => /cancel|取消/i.test(error.errMsg) ? resolve() : reject(error),
      })
    })
  } catch {
    if (active()) showMessage(tr('成绩单生成失败，请检查存储空间后重试', 'Export failed. Check storage and retry.'))
  } finally {
    preparing = false
  }
}

export function shareScorecard(match: MatchRecord, current: () => boolean = () => true) {
  return chooseFormat([match], false, current)
}

export function exportSelected(matches: readonly MatchRecord[], current: () => boolean = () => true) {
  return chooseFormat(matches, true, current)
}
