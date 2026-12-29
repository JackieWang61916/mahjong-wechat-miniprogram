import { showMessage } from '../adapters/feedback'
import { tr, useLanguage } from '../adapters/language'
import type { MatchRecord } from '../core/matches'
import { createScorecard, type Scorecard } from './report'
import { CARD_HEIGHT, CARD_WIDTH, drawScorecard } from './poster'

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

let preparing = false

// 只在用户点击后生成一张临时图片。是否发送或保存交给微信原生菜单。
export async function shareScorecard(match: MatchRecord, current: () => boolean = () => true) {
  if (preparing) return
  const top = () => getCurrentPages().slice(-1)[0]
  const page = top()
  const active = () => page === top() && current()
  preparing = true
  try {
    const report = createScorecard(match)
    if (!report) {
      showMessage(tr('暂无可分享的完局成绩', 'No finished results to share.'))
      return
    }
    if (typeof wx.createOffscreenCanvas !== 'function') {
      showMessage(tr('请更新微信后生成成绩单', 'Please update WeChat to create a scorecard.'))
      return
    }
    const path = await exportImage(report)
    if (active()) openMenu(path, active)
  } catch {
    if (active()) showMessage(tr('成绩单生成失败，请重试', 'Could not create scorecard. Please retry.'))
  } finally {
    preparing = false
  }
}
