import { roundLabels, WINDS } from '../core/matches'
import { fanLabel } from '../core/fan-labels'
import type { AppLanguage } from '../adapters/language'
import type { Scorecard } from './report'

export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1440
const ink = '#142231'
const muted = '#596b79'
const green = '#08796e'
const colors = ['#ca761d', '#148768', '#3674ca', '#8857b9']
const signed = (n: number) => n > 0 ? '+' + n : String(n)

// 统一使用 720 × 960 逻辑坐标，导出大小不随手机像素密度变化。
export function drawScorecard(c: CanvasRenderingContext2D, report: Scorecard, language: AppLanguage) {
  const en = language === 'en'
  const seats = en ? ['E', 'S', 'W', 'N'] : WINDS
  const { players, trend, peak, draws, start, end, duration } = report
  const hands = trend.length
  c.scale(CARD_WIDTH / 720, CARD_HEIGHT / 960)
  c.textBaseline = 'middle'
  c.lineCap = 'round'
  c.lineJoin = 'round'

  function text(value: string | number, x: number, y: number, size: number, color = ink,
    bold = false, align: CanvasTextAlign = 'left', width = 640) {
    let label = String(value).replace(/[\r\n\t]+/g, ' ')
    c.fillStyle = color
    c.font = (bold ? 'bold ' : '') + size + 'px sans-serif'
    c.textAlign = align
    if (typeof value === 'string' && c.measureText(label).width > width && !/^[+\-\d.]+$/.test(label)) {
      const letters = Array.from(label).slice(0, 90)
      while (letters.length && c.measureText(letters.join('') + '…').width > width) letters.pop()
      label = letters.join('') + '…'
    }
    c.fillText(label, x, y, width)
  }
  function box(x: number, y: number, w: number, h: number, radius: number, color: string) {
    c.fillStyle = color
    c.beginPath()
    c.moveTo(x + radius, y)
    c.arcTo(x + w, y, x + w, y + h, radius)
    c.arcTo(x + w, y + h, x, y + h, radius)
    c.arcTo(x, y + h, x, y, radius)
    c.arcTo(x, y, x + w, y, radius)
    c.closePath()
    c.fill()
  }
  function rule(x: number, y: number, w: number, color = '#e5eaee') {
    c.fillStyle = color
    c.fillRect(x, y, w, 1.5)
  }

  c.fillStyle = '#eff3f5'
  c.fillRect(0, 0, 720, 960)
  c.fillStyle = ink
  c.fillRect(0, 0, 720, 212)
  text(en ? 'MCR  /  SCOREKEEPER' : '国标麻将计分   /   MCR', 40, 42, 20, '#83dfce', true)
  text(en ? 'Match results' : '对局成绩单', 38, 96, 46, '#ffffff', true)
  const date = (start || end).slice(0, 10).replace(/-/g, '.')
  const period = start ? start.slice(11, 16) + ' – ' + (start.slice(0, 10) === end.slice(0, 10) ? '' : end.slice(5, 10) + ' ') + end.slice(11, 16) : end.slice(11, 16)
  text(date + '   ' + period, 40, 150, 20, '#d8e4eb', false, 'left', 432)
  if (duration) text((en ? 'Duration  ' : '用时  ') + duration, 678, 150, 20, '#d8e4eb', false, 'right', 192)
  // 直接绘制三张牌，不依赖字体图标或外部图片。
  for (let i = 0; i < 3; i++) {
    c.save()
    c.translate(547 + i * 50, i === 1 ? 73 : 83)
    c.rotate((i - 1) * 0.2)
    box(-24, -32, 49, 68, 7, '#2f9889')
    box(-24, -36, 49, 66, 7, '#f9faf5')
    if (i !== 2) text(i ? '發' : '中', 0, -2, 32, i ? '#13775d' : '#be4639', true, 'center')
    else {
      box(-15, -25, 31, 44, 3, '#3f6594')
      box(-11, -21, 23, 36, 1, '#f9faf5')
    }
    c.restore()
  }

  box(24, 184, 672, 324, 18, '#ffffff')
  const headers = en ? ['Rank', 'Player', 'Wins', 'Self', 'Deal-in', 'Pen.', 'Score']
    : ['名次', '选手', '和牌', '自摸', '点炮', '处罚', '总分']
  const columns = [66, 110, 313, 381, 453, 525, 669]
  headers.forEach((label, i) => text(label, columns[i], 218, 19, muted, false,
    i === 1 ? 'left' : i === 6 ? 'right' : 'center'))
  players.forEach((p, i) => {
    const y = 278 + i * 62
    if (p.rank === 1) box(36, y - 29, 648, 58, 10, '#eaf7f4')
    else rule(48, y - 31, 622)
    text(p.rank, 66, y, 25, p.rank === 1 ? green : muted, true, 'center')
    box(109, y - 16, 32, 32, 7, colors[p.seat])
    text(seats[p.seat], 125, y + 1, 20, '#ffffff', true, 'center')
    text(p.name, 151, y, 23, ink, true, 'left', 128)
    const stats = [p.wins, p.selfDraws, p.discards, p.penalties]
    stats.forEach((n, j) => {
      text(n, columns[j + 2], y, 23, n ? ink : '#8c9ba6', false, 'center')
    })
    text(signed(p.score), 669, y, 29, p.score > 0 ? green : p.score < 0 ? '#ac493d' : ink, true, 'right', 106)
  })

  box(24, 526, 672, 248, 18, '#ffffff')
  text(en ? 'Score trend' : '累计走势', 48, 562, 25, ink, true)
  seats.forEach((seat, i) => {
    box(403 + 70 * i, 554, 16, 16, 5, colors[i])
    text(seat, 426 + 70 * i, 563, 19, muted)
  })
  const points = [[0, 0, 0, 0], ...trend]
  const all = points.flat()
  const low = Math.min(...all), high = Math.max(...all)
  const x = (i: number) => 114 + 541 * i / hands
  const y = (v: number) => high === low ? 655 : 715 - (v - low) * 118 / (high - low)
  for (const tick of new Set([high, 0, low])) {
    rule(114, y(tick), 541, tick === 0 ? '#b8c9ce' : '#e0e7eb')
    if (tick === 0 || Math.abs(y(tick) - y(0)) > 20) {
      text(signed(tick), 102, y(tick), 17, muted, false, 'right', 68)
    }
  }
  const step = Math.ceil(hands / 4)
  for (let i = 0; i <= hands; i++) {
    if (i === 0 || i === hands || (i % step === 0 && hands - i >= step / 2)) {
      text(i || (en ? 'Start' : '开局'), x(i), 745, 17, muted, false, 'center')
    }
  }
  if (high === low) text(en ? 'All scores stayed level' : '四家全程同分', 385, 624, 20, muted, false, 'center')
  else colors.forEach((color, seat) => {
    c.strokeStyle = color
    c.lineWidth = 4
    c.beginPath()
    points.forEach((scores, i) => {
      if (i === 0) c.moveTo(x(i), y(0))
      else c.lineTo(x(i), y(scores[seat]))
    })
    c.stroke()
    c.fillStyle = color
    c.beginPath()
    c.arc(x(hands), y(trend[hands - 1][seat]), 6, 0, 2 * Math.PI)
    c.fill()
  })

  box(24, 792, 672, 144, 18, '#ffffff')
  text(en ? 'Highest hand' : '单盘最高', 48, 826, 24, ink, true)
  text(en ? `${hands} hands  ·  ${draws} draws` : `${hands} 盘  ·  荒庄 ${draws} 盘`, 669, 826, 19, muted, false, 'right')
  if (!peak) {
    text(en ? 'No winning hand' : '本局全部荒庄', 48, 885, 25, muted)
    return
  }
  const winner = players.find(p => p.seat === peak.seat)!
  const hand = en ? 'Hand ' + (peak.index + 1) : roundLabels[peak.index]
  const ties = peak.ties > 1 ? (en ? `  ·  ${peak.ties} tied` : `  ·  共 ${peak.ties} 盘并列`) : ''
  text(hand + '  ·  ' + winner.name + ties, 48, 868, 23, ink, true, 'left', 440)
  text(fanLabel(peak.patterns, language), 48, 906, 20, muted, false, 'left', 446)
  text(peak.fan, 619, 885, 42, green, true, 'right', 110)
  text(en ? 'fan' : '番', 669, 891, 22, green, true, 'right')
}
