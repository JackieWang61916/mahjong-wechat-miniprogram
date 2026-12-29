import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
after(() => vite.close())
const { prepareRoomRound, roomRoundDraftKey } = await vite.ssrLoadModule('/src/room/scoring.ts')
const { fanName, toggleRoundFan } = await vite.ssrLoadModule('/src/core/matches.ts')

const fields = { winner: 1, discarder: 3, fan: 12, fanIds: [35], adjustments: [0, -2, 2, 0] }

test('普通和房间录分保留不计番标签，自动填入有效番数，也允许手动提高番数', async () => {
  const { emptyRound, newMatchRecord, recordRound, roundChanges } = await vite.ssrLoadModule('/src/core/matches.ts')
  const match = { ...newMatchRecord('test-local', 1), startTime: 2 }
  const initial = { ...emptyRound(), winner: 0, discarder: 1, fan: 8 }
  for (const [ids, expected] of [
    [[22, 76], 24], [[76, 22], 24], [[1, 38, 48], 88], [[19, 59], 24], [[43, 59], 8],
    [[22, 76, 61], 26], [[5, 17], 88], [[14, 69, 70], 48], [[22, 61], 26],
  ]) {
    const draft = ids.reduce(toggleRoundFan, initial)
    assert.equal(draft.fan, expected, fanName(draft))
    assert.deepEqual(draft.fanIds, ids)
    for (const fan of [expected, expected + 6]) {
      const edited = { ...draft, fan }
      const local = recordRound(match, 0, edited, 3).records[0]
      const room = prepareRoomRound('discard', edited)
      assert.deepEqual(local, room)
      assert.equal(local.fan, fan)
      assert.deepEqual(roundChanges(local), [24 + fan, -8 - fan, -8, -8])
    }
  }
  const selected = [22, 76].reduce(toggleRoundFan, initial)
  assert.equal(toggleRoundFan(selected, 22).fan, 8)
  assert.equal(toggleRoundFan(selected, 76).fan, 24)
})

test('四人手填允许正负、零及非零和，只有勾选者停和，可打出点炮牌', async () => {
  const { parsePenaltyChange, applyPenalty, isStopped } = await vite.ssrLoadModule('/src/core/penalties.ts')
  assert.deepEqual(['−30','+10', ' １０ ', '', '－0', '1000000'].map(parsePenaltyChange), [-30,10,10,0,0,1000000])
  for (const x of ['1.2','-','+','1e3','1,000','-1000001','3x']) assert.equal(parsePenaltyChange(x), null)
  const fine = {seat:3,kind:'wrongTile',changes:[-10,15,1,-40]}
  const entry = applyPenalty(fields, undefined, fine)
  assert.equal(isStopped(entry.penalties,0), false)
  assert.equal(isStopped(entry.penalties,3), true)
  assert.deepEqual(prepareRoomRound('discard',entry).penalties,[fine])
  assert.deepEqual(prepareRoomRound('draw',entry).penalties,[fine])
  const next = applyPenalty(entry, 3, {seat:1,kind:'notReady',changes:[0,0,0,0]})
  assert.equal(next.winner,-1)
  assert.equal(next.penalties.length,1)
  assert.throws(()=>prepareRoomRound('self',{...next,winner:1}), /停和/)
  const cleared = applyPenalty(next, 1)
  assert.equal(isStopped(cleared.penalties,1),false)
  assert.deepEqual(cleared.adjustments,fields.adjustments)
  assert.equal(applyPenalty({...fields,discarder:1},undefined,{...fine,seat:1}).discarder,-1)
})

test('room discard win sends two distinct seats', () => {
  assert.deepEqual(prepareRoomRound('discard', fields), { ...fields, draw: false })
  assert.throws(() => prepareRoomRound('discard', { ...fields, discarder: 1 }))
  assert.throws(() => prepareRoomRound('discard', { ...fields, fan: 64, fanIds: [1] }), /至少为 88 番/)
})

test('room self-draw sends the winner as the discarder', () => {
  assert.deepEqual(prepareRoomRound('self', fields), { ...fields, discarder: 1, draw: false })
})

test('room draw sends only the four adjustments', () => {
  assert.deepEqual(prepareRoomRound('draw', fields), {
    winner: -1, discarder: -1, draw: true, fan: 0, fanIds: [], adjustments: [0, -2, 2, 0],
  })
})

test('多人房间可以切换补充番种并显示其名称', () => {
  const record = { ...fields, fan: 8, fanIds: [] }
  const selected = toggleRoundFan(record, 69)
  assert.deepEqual(selected.fanIds, [69])
  assert.equal(fanName(selected), '一般高')
  const next = toggleRoundFan(selected, 69)
  assert.deepEqual(next.fanIds, [])
})

test('drafts for the same room cannot share a storage key across accounts or environments', () => {
  assert.notEqual(roomRoundDraftKey('trial', 'alice', 'room'), roomRoundDraftKey('trial', 'bob', 'room'))
  assert.notEqual(roomRoundDraftKey('trial', 'alice', 'room'), roomRoundDraftKey('release', 'alice', 'room'))
})

test('房主退出后可找回四人处罚草稿和原提交，其他身份、环境不可见', async (t) => {
  const {saveRoomDraft,loadRoomDraft} = await vite.ssrLoadModule('/src/room/scoring-drafts.ts')
  globalThis.uni = { getDeviceInfo: () => ({ platform:'devtools' }) }
  t.after(() => { delete globalThis.uni })
  const key = roomRoundDraftKey('trial','owner','r')
  const penalty = { seat:0,kind:'underMin',changes:[-30,10,10,10] }
  const draft = { index:2, version:4, outcome:'self', fields:{...fields,penalties:[penalty]} }
  const record = prepareRoomRound('self',draft.fields)
  saveRoomDraft(key,draft)
  penalty.changes[0]=-80
  const restored=loadRoomDraft(key)
  assert.equal(restored.fields.penalties[0].changes[0],-30)
  assert.equal(loadRoomDraft(roomRoundDraftKey('release','owner','r')),null)
  assert.equal(loadRoomDraft(roomRoundDraftKey('trial','guest','r')),null)
  const pending = { expectedVersion:4, operationId:'draft-p', draft:record }
  saveRoomDraft(key,{...restored,pending})
  assert.deepEqual(loadRoomDraft(key).pending, pending)
  saveRoomDraft(key,null)
  assert.equal(loadRoomDraft(key),null)
})
