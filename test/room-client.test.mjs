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

test('体验版选择测试云环境，正式版选择生产云环境', async () => {
  const { selectRoomEnvironment } = await vite.ssrLoadModule('/src/room/client.ts')
  assert.equal(selectRoomEnvironment('trial', 'test-rooms', 'production-rooms'), 'test-rooms')
  assert.equal(selectRoomEnvironment('develop', 'test-rooms', 'production-rooms'), 'test-rooms')
  assert.equal(selectRoomEnvironment('release', 'test-rooms', 'production-rooms'), 'production-rooms')
  assert.throws(() => selectRoomEnvironment('trial', '', 'production-rooms'), { code: 'CONFIG' })
  assert.throws(() => selectRoomEnvironment('trial', 'production-rooms', 'production-rooms'), { code: 'CONFIG' })
  assert.throws(() => selectRoomEnvironment('unknown', 'test-rooms', 'production-rooms'), { code: 'CONFIG' })
})

test('迟到的旧版本及其他房间的响应无法回写当前比分', async () => {
  const { acceptRoomSnapshot } = await vite.ssrLoadModule('/src/room/useRoom.ts')
  const base = {
    roomId: 'a', owner: false, viewerSeat: 1, viewerKey: 'viewer',
    members: [{ seat: 0, name: '东' }, { seat: 1, name: '南' }],
    status: 'waiting', version: 5, match: null, expiresAt: 1000, updatedAt: 100,
  }
  assert.equal(acceptRoomSnapshot('a', base, { ...base, version: 4 }), base)
  assert.equal(acceptRoomSnapshot('a', base, { ...base, roomId: 'b', version: 6 }), base)
  assert.equal(acceptRoomSnapshot('a', base, { ...base, version: 6 }).version, 6)
})
