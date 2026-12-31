import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import AdmZip from 'adm-zip'

const vite = await createServer({
  configFile: false, appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => vite.close())
const { emptyRound, newMatchRecord } = await vite.ssrLoadModule('/src/core/matches.ts')
const { createResults } = await vite.ssrLoadModule('/src/scorecard/results.ts')

const startTime = Date.UTC(2026, 11, 28, 15, 55)
function completed(id = 'hidden-id') {
  return {
    ...newMatchRecord(id, startTime), name: '友谊赛', startTime, endTime: startTime + 750000,
    names: ['甲', '乙', '丙', '丁'],
    records: [
      { ...emptyRound(), winner: 0, discarder: 1, fan: 30, fanIds: [25, 36], adjustments: [2, -2, 0, 0] },
      { ...emptyRound(), draw: true, penalties: [
        { seat: 3, kind: 'wrongTile', changes: [10, 10, 10, -30], openId: 'hidden-actor' },
        { seat: 1, kind: 'underMin', changes: [0, 0, 0, 0] },
      ] },
    ],
    ownerOpenId: 'hidden-owner', roomId: 'hidden-room', penaltyDraft: { round: emptyRound() },
  }
}

test('按选择的对局导出实际成绩，同名局有独立局序，分数数组始终按原座次排列', () => {
  const first = completed()
  const original = structuredClone(first)
  const next = completed('hidden-next')
  next.records = [{ ...emptyRound(), winner: 2, discarder: 2, fan: 8 }]
  const json = JSON.stringify(createResults([first, next]))
  const result = JSON.parse(json)
  assert.equal(result.schemaVersion, 1)
  assert.deepEqual(result.seatOrder, ['东', '南', '西', '北'])
  assert.equal(result.timeZone, 'Asia/Shanghai')
  const [a, b] = result.matches
  assert.deepEqual(result.matches.map(m => [m.number, m.name]), [[1, '友谊赛'], [2, '友谊赛']])
  assert.equal(a.durationSeconds, 750)
  assert.equal(a.start, '2026-12-28 23:55:00')
  assert.equal(a.end, '2026-12-29 00:07:30')
  assert.deepEqual(a.players.map(p => [p.name, p.rank, p.score]), [['甲', 1, 66], ['丙', 2, 2], ['乙', 3, -30], ['丁', 4, -38]])
  assert.deepEqual(a.rounds[0].fanIds, [25, 36])
  assert.deepEqual(a.rounds[0].fanNames, ['全大', '大于五'])
  assert.equal(a.rounds[0].fan, 30)
  assert.deepEqual(a.rounds[0].base, [54, -38, -8, -8])
  assert.deepEqual(a.rounds[0].adjustments, [2, -2, 0, 0])
  assert.deepEqual(a.rounds[0].scores, [56, -40, -8, -8])
  assert.equal(a.rounds[1].result, 'draw')
  assert.equal(a.rounds[1].winner, null)
  assert.equal(a.rounds[1].penalties.length, 2)
  assert.deepEqual(a.rounds[1].penalties[0], { seat: 3, kind: 'wrongTile', changes: [10, 10, 10, -30] })
  assert.deepEqual(a.rounds[1].cumulative, [66, -30, 2, -38])
  assert.deepEqual(b.rounds[0].scores, [-16, -16, 48, -16])
  assert.equal(b.rounds[0].result, 'self')
  assert.equal(b.rounds[0].discarder, null)
  assert.deepEqual(b.players.map(p => p.rank), [1, 2, 2, 2])
  assert.doesNotMatch(json, /hidden-|penaltyDraft|roomId|openId|ownerOpenId/)
  assert.deepEqual(first, original)
})

test('空选择、未完局及异常记录拒绝整批导出，不能静默漏掉对局', () => {
  assert.throws(() => createResults([]))
  for (const invalid of [{ endTime: 0 }, { records: [] }, { records: [null] }]) {
    assert.throws(() => createResults([completed(), { ...completed('bad'), ...invalid }]))
  }
})

test('安卓样式的四张计分表冻结前三行，比分按开局座位成对排列，负处罚单独标红', async () => {
  const { resultsXlsx } = await vite.ssrLoadModule('/src/scorecard/workbook.ts')
  const first = completed(), second = completed('hidden-next')
  first.names[0] = '=1+1 & <东>🀄'
  first.name = '周末\u0001局 _x000D_'
  const bytes = resultsXlsx(createResults([first, second]), 'zh')
  assert.ok(bytes instanceof ArrayBuffer)
  const archive = new AdmZip(Buffer.from(bytes))
  const xml = path => archive.readAsText(path)
  const book = xml('xl/workbook.xml')
  const labels = [...book.matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1])
  assert.deepEqual(labels.slice(0, 4), ['对局总览', '逐盘计分', '分数明细', '处罚记录'])
  const sheets = labels.map((_, i) => xml('xl/worksheets/sheet' + (i + 1) + '.xml'))
  for (const sheet of sheets) {
    assert.match(sheet, /国标麻将计分  \/  /)
    assert.match(sheet, /<autoFilter ref="A3:/)
    assert.match(sheet, /<pane ySplit="3" topLeftCell="A4".*?state="frozen"/)
    assert.match(sheet, /showGridLines="0"/)
    assert.match(sheet, /<mergeCells count="2">/)
    assert.match(sheet, /orientation="landscape"/)
    assert.doesNotMatch(sheet, /<f[ >]|hidden-|\u0001|NaN|Infinity|undefined|penaltyDraft|openId|roomId|对局 ID/)
  }
  const styles = xml('xl/styles.xml')
  for (const rgb of ['FFEDEDED', 'FFFAFAFA', 'FFB42318']) assert.ok(styles.includes(rgb))
  assert.ok(styles.includes('+#,##0;-#,##0;0'))
  assert.match(sheets[0], /=1\+1 &amp; &lt;东&gt;🀄/)
  assert.match(sheets[0], /_x005F_x000D_/)
  assert.match(sheets[0], /<c r="E4"[^>]*><v>66<\/v>/)
  assert.deepEqual(sheets.slice(0, 4).map(s => (s.match(/<row /g) || []).length), [11, 7, 19, 7])
  assert.match(sheets[1], /东 得分.*东 累计.*南 得分.*南 累计/)
  assert.match(sheets[1], /全大\/大于五/)
  assert.match(sheets[1], /<c r="C4"[^>]*><v>56<\/v>/)
  assert.match(sheets[1], /<c r="D5"[^>]*><v>66<\/v>/)
  assert.match(sheets[1], /<c r="N4"[^>]*><v>30<\/v>/)
  assert.match(sheets[1], /<c r="P4".*?>全大<.*?<c r="Q4".*?>大于五<.*?<c r="R4".*?<v>24<\/v>/)
  assert.match(sheets[2], /<c r="E4".*?<v>54<\/v>.*?<c r="F4".*?<v>2<\/v>/)
  assert.match(sheets[2], /<c r="G11" s="12"><v>-30<\/v>/)
  assert.match(sheets[2], /<c r="H5" s="11"><v>-40<\/v>/)
  assert.match(sheets[3], /和错牌.*?<c r="I4" s="7"><v>-30<\/v>.*错和/)
  assert.ok(archive.test())
})

function readSheet(archive, index) {
  const xml = archive.readAsText('xl/worksheets/sheet' + index + '.xml')
  return Array.from(xml.matchAll(/<row [^>]+>(.*?)<\/row>/g), row =>
    Array.from(row[1].matchAll(/<c [^>]*?(?:\/>|>(.*?)<\/c>)/g), cell => {
      if (!cell[1]) return null
      const number = cell[1].match(/<v>([^<]+)<\/v>/)
      return number ? Number(number[1]) : cell[1].replace(/<[^>]+>/g, '')
    }))
}

test('批量战绩按结束时间算连冠，区分个人比率的分母，番种统计只计有效标签', async () => {
  const { resultsXlsx } = await vite.ssrLoadModule('/src/scorecard/workbook.ts')
  const a = completed(), b = completed('hidden-2'), c = completed('hidden-3')
  a.endTime += 2000
  b.records = [{ ...emptyRound(), winner: 0, discarder: 0, fan: 24, fanIds: [25, 25, 36] }]
  b.endTime += 1000
  c.records = [{ ...emptyRound(), winner: 1, discarder: 0, fan: 8, fanIds: [39] }]
  const matches = [a, c, b]
  const data = createResults(matches)
  const original = structuredClone(data)
  const zip = new AdmZip(Buffer.from(resultsXlsx(data, 'zh', matches)))
  assert.deepEqual(data, original)
  assert.deepEqual([...zip.readAsText('xl/workbook.xml').matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]),
    ['对局总览', '逐盘计分', '分数明细', '处罚记录', '个人战绩', '赛事汇总', '番种统计'])
  const people = readSheet(zip, 5).slice(3)
  assert.equal(people.length, 4)
  const first = people.find(row => row[0] === '甲')
  assert.deepEqual(first.slice(2), [3, 3, 146, 48.67, 2, 2 / 3, 2, 96, -16, 4, 2, 0.5, 1, 0.5, 1, 0.25, 27, 30, 0, 0, 10])
  assert.equal(first[1], readSheet(zip, 1)[3][12])
  const fourth = people.find(row => row[0] === '丁')
  assert.equal(fourth[15], null)
  assert.deepEqual(fourth.slice(20), [1, -30, -30])
  const games = readSheet(zip, 6).slice(3)
  assert.deepEqual(games[0].slice(0, 18), [1, '友谊赛', '已结束', 2, '甲', 0, 1, 1, 30, 2, '甲', 66, '乙', -30, '丙', 2, '丁', -38])
  assert.deepEqual(games[1].slice(3, 10), [1, '乙', 0, 1, 0, 8, 0])
  const fans = readSheet(zip, 7).slice(3)
  assert.deepEqual(fans.filter(r => r[0] === '甲'), [['甲', first[1], '全大', 2, 2, 1]])
  assert.equal(fans.length, 2)
  assert.doesNotMatch(zip.readAsText('xl/worksheets/sheet7.xml'), /大于五/)
  assert.match(zip.readAsText('xl/styles.xml'), /numFmtId="10"/)
})

test('单场表头带姓名，同桌重名按座位区分，全荒庄没有虚构番数或处罚', async () => {
  const { resultsXlsx } = await vite.ssrLoadModule('/src/scorecard/workbook.ts')
  const game = completed()
  game.names = ['云舒', '云舒', '', '郑宇']
  game.records = [{ ...emptyRound(), draw: true }]
  game.startTime = 0
  const zip = new AdmZip(Buffer.from(resultsXlsx(createResults([game]), 'zh', [game])))
  const table = readSheet(zip, 1)
  assert.deepEqual(table.slice(3).map(r => r[2]), ['东·云舒', '南·云舒', '西', '郑宇'])
  assert.equal(new Set(table.slice(3).map(r => r[12])).size, 4)
  assert.equal(table[3][8], null)
  assert.equal(table[3][11], null)
  assert.ok(table[3][10] > 46000)
  assert.deepEqual(readSheet(zip, 2)[2].slice(2, 6), ['东 · 云舒 得分', '东 · 云舒 累计', '南 · 云舒 得分', '南 · 云舒 累计'])
  assert.equal(readSheet(zip, 4).length, 3)
  assert.match(readSheet(zip, 4)[1][0], /无处罚/)
  assert.deepEqual(readSheet(zip, 6)[3].slice(4, 10), ['东·云舒 / 南·云舒 / 西 / 郑宇', 0, 0, 1, null, 0])
  assert.equal(readSheet(zip, 7).length, 3)
  assert.match(readSheet(zip, 7)[1][0], /无可统计的番种/)
  for (const row of readSheet(zip, 5).slice(3)) {
    assert.deepEqual([row[7], row[8], row[13], row[15], row[18], row[19]], [1, 1, 0, null, null, null])
  }
})

test('大批量分块压缩 Excel 后，明细和最后一盘的累计都能完整读回', async () => {
  const { resultsXlsx } = await vite.ssrLoadModule('/src/scorecard/workbook.ts')
  const games = Array.from({ length: 40 }, (_, i) => {
    const m = completed('hidden-' + i)
    m.records = Array.from({ length: 8 }, () => m.records).flat()
    return m
  })
  const bytes = resultsXlsx(createResults(games), 'zh', games)
  const zip = new AdmZip(Buffer.from(bytes))
  assert.ok(zip.test())
  assert.ok(bytes.byteLength < zip.getEntries().reduce((sum, entry) => sum + entry.header.size, 0) / 3)
  const details = readSheet(zip, 3)
  assert.equal(details.length, 3 + 40 * 16 * 4)
  assert.deepEqual(details.at(-1), [40, '北风北', '北', '丁', 0, 0, -30, -30, -304, '是', '友谊赛'])
  assert.deepEqual(readSheet(zip, 2).at(-1).slice(0, 10), [40, '北风北', 10, 528, 10, -240, 10, 16, -30, -304])
})

function device(t, platform = 'android') {
  const data = new Map()
  const menus = [], transfers = [], notices = [], previews = []
  const page = {}
  globalThis.getCurrentPages = () => [page]
  globalThis.uni = {
    showActionSheet: opts => menus.push(opts),
    showToast: opts => notices.push(opts.title),
    getStorageSync: () => 'zh',
  }
  globalThis.wx = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    getDeviceInfo: () => ({ platform }),
    getFileSystemManager: () => ({
      writeFileSync: (path, bytes) => data.set(path, bytes),
      unlinkSync: path => data.delete(path),
    }),
    shareFileMessage: options => transfers.push({ ...options, mode: 'mobile' }),
    saveFileToDisk: options => transfers.push({ ...options, mode: 'pc' }),
    openDocument: opts => previews.push(opts),
  }
  t.after(() => {
    delete globalThis.wx
    delete globalThis.uni
    delete globalThis.getCurrentPages
  })
  return { data, menus, transfers, notices, previews }
}

test('单场保留原图片分享，选 JSON 才写文件，微信只收到文件路径和显示名，取消后清理', async t => {
  const { shareScorecard } = await vite.ssrLoadModule('/src/scorecard/share.ts')
  const e = device(t)
  const result = shareScorecard(completed())
  assert.match(e.menus[0].itemList[0], /图片/)
  assert.equal(e.data.size, 0)
  e.menus[0].success({ tapIndex: e.menus[0].itemList.findIndex(name => name.includes('JSON')) })
  const transfer = e.transfers[0]
  assert.equal(transfer.mode, 'mobile')
  assert.match(transfer.fileName, /\.json$/)
  assert.equal(JSON.parse(e.data.get(transfer.filePath)).matches[0].rounds[0].fan, 30)
  assert.doesNotMatch(JSON.stringify(transfer), /hidden|友谊赛|openId/)
  transfer.fail({ errMsg: 'shareFileMessage:fail cancel' })
  await result
  assert.equal(e.data.size, 0)
  assert.equal(e.notices.length, 0)
})

test('批量仅显示两种文件格式，PC 一次保存一个 Excel，取消菜单或记录已变化则不写', async t => {
  const { exportSelected } = await vite.ssrLoadModule('/src/scorecard/share.ts')
  const e = device(t, 'windows')
  const rows = [completed(), completed('hidden-next')]
  const cancel = exportSelected(rows)
  assert.equal(e.menus[0].itemList.length, 2)
  e.menus[0].fail({ errMsg: 'showActionSheet:fail cancel' })
  await cancel
  assert.equal(e.data.size, 0)
  let active = true
  const stale = exportSelected(rows, () => active)
  active = false
  e.menus[1].success({ tapIndex: 0 })
  await stale
  assert.equal(e.data.size, 0)
  const start = exportSelected(rows)
  const options = e.menus[2]
  options.success({ tapIndex: options.itemList.findIndex(name => name.includes('Excel')) })
  const transfer = e.transfers[0]
  assert.equal(transfer.mode, 'pc')
  assert.match(transfer.filePath, /\.xlsx$/)
  const zip = new AdmZip(Buffer.from(e.data.get(transfer.filePath)))
  assert.equal((zip.readAsText('xl/worksheets/sheet1.xml').match(/<row /g) || []).length, 11)
  transfer.success({})
  await start
  assert.equal(e.data.size, 0)
  assert.equal(e.transfers.length, 1)
})

test('旧版微信的 Excel 先预览再转发，再次导出不累积预览文件，失败可重试', async t => {
  const { shareScorecard } = await vite.ssrLoadModule('/src/scorecard/share.ts')
  const e = device(t)
  delete wx.shareFileMessage
  const otherFile = 'wxfile://usr/unrelated.xlsx'
  e.data.set(otherFile, 'keep')
  const run = (index, time) => {
    const task = shareScorecard({ ...completed(), endTime: startTime + time })
    e.menus[index].success({ tapIndex: 1 })
    return task
  }
  const first = run(0, 10000)
  assert.equal(e.previews[0].showMenu, true)
  assert.equal(e.previews[0].fileType, 'xlsx')
  e.previews[0].success({})
  await first
  assert.ok(e.data.get(e.previews[0].filePath) instanceof ArrayBuffer)
  const second = run(1, 20000)
  e.previews[1].fail({ errMsg: 'openDocument:fail' })
  await second
  assert.deepEqual([...e.data.entries()], [[otherFile, 'keep']])
  assert.equal(e.notices.length, 1)
  const third = run(2, 30000)
  e.previews[2].fail({ errMsg: 'openDocument:fail cancel' })
  await third
  assert.equal(e.notices.length, 1)
})

test('JSON 发送受限时只有本人在当前页确认才复制，取消、离开时不复制', async t => {
  const { shareScorecard } = await vite.ssrLoadModule('/src/scorecard/share.ts')
  const e = device(t)
  const prompts = [], texts = []
  uni.showModal = opts => prompts.push(opts)
  uni.setClipboardData = opts => texts.push(opts.data)
  for (let i = 0; i < 3; i++) {
    let active = true
    const task = shareScorecard(completed(), () => active)
    e.menus[i].success({ tapIndex: 2 })
    e.transfers[i].fail({ errMsg: 'shareFileMessage:fail unsupported' })
    assert.equal(e.data.size, 0)
    assert.equal(texts.length, 0)
    active = i !== 1
    prompts[i].success({ confirm: i !== 0 })
    await task
  }
  assert.equal(texts.length, 1)
  assert.equal(JSON.parse(texts[0]).matches[0].players[0].score, 66)
  assert.doesNotMatch(texts[0], /hidden-/)
})

test('磁盘写满时清掉本次半成品，连点不重复写，下一次可正常导出', async t => {
  const { shareScorecard } = await vite.ssrLoadModule('/src/scorecard/share.ts')
  const e = device(t)
  const original = wx.getFileSystemManager
  wx.getFileSystemManager = () => ({
    ...original(),
    writeFileSync(path) {
      e.data.set(path, 'partial')
      throw new Error('storage limit')
    },
  })
  const task = shareScorecard(completed())
  await shareScorecard(completed())
  assert.equal(e.menus.length, 1)
  e.menus[0].success({ tapIndex: 1 })
  await task
  assert.equal(e.data.size, 0)
  assert.equal(e.transfers.length, 0)
  assert.equal(e.notices.length, 1)
  wx.getFileSystemManager = original
  const retry = shareScorecard(completed())
  e.menus[1].success({ tapIndex: 1 })
  e.transfers[0].success({})
  await retry
  assert.equal(e.data.size, 0)
})

test('没有 TextEncoder 的微信环境也能生成含中文、英文、表情和特殊字符的工作簿', async t => {
  const { resultsXlsx } = await vite.ssrLoadModule('/src/scorecard/workbook.ts')
  const input = completed()
  input.names[0] = '阿东🀄©<>"'
  const results = createResults([input])
  const reference = resultsXlsx(results, 'en')
  const encoder = globalThis.TextEncoder
  t.after(() => { globalThis.TextEncoder = encoder })
  globalThis.TextEncoder = undefined
  const bytes = resultsXlsx(results, 'en')
  assert.deepEqual(new Uint8Array(bytes), new Uint8Array(reference))
  const archive = new AdmZip(Buffer.from(bytes))
  assert.match(archive.readAsText('xl/worksheets/sheet1.xml'), /阿东🀄©&lt;&gt;/)
  assert.match(archive.readAsText('xl/worksheets/sheet2.xml'), /Upper Tiles \/ Upper Four/)
  assert.match(archive.readAsText('xl/worksheets/sheet4.xml'), /Wrong tile/)
})
