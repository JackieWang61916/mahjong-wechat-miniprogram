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

const fields = { winner: 1, discarder: 3, fan: 12, fanIds: [35], adjustments: [0, -2, 2, 0] }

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

test('drafts for the same room cannot share a storage key across accounts or environments', () => {
  assert.notEqual(roomRoundDraftKey('trial', 'alice', 'room'), roomRoundDraftKey('trial', 'bob', 'room'))
  assert.notEqual(roomRoundDraftKey('trial', 'alice', 'room'), roomRoundDraftKey('release', 'alice', 'room'))
})
