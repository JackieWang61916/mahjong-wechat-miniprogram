import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = join(root, 'cloudfunctions', 'mahjongRoom')
const output = join(root, 'cloudfunctions', 'mahjongRoomProd')
const manifestPath = join(output, 'build-manifest.json')
if (!existsSync(manifestPath)) throw new Error('正式云函数未生成版本清单，请先运行 npm run build:room-cloud:prod')

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const files = manifest.files
if (!Array.isArray(files) || !files.length) throw new Error('正式云函数版本清单缺少文件列表')
const digest = createHash('sha256')
  .update(files.map((file) => `${file}\0${readFileSync(join(source, file)).toString('base64')}`).join('\0'))
  .digest('hex')
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
if (manifest.sourceDigest !== digest) throw new Error(`正式云函数源码指纹不匹配，清单 ${manifest.sourceDigest}，当前 ${digest}`)
if (manifest.gitCommit !== commit) throw new Error(`正式云函数 Git 提交不匹配，清单 ${manifest.gitCommit}，当前 ${commit}`)
if (manifest.roomCodeVersion !== 'release') throw new Error('正式云函数未锁定 release 房间码版本')
console.log(JSON.stringify({ ok: true, gitCommit: commit, sourceDigest: digest, appId: manifest.appId, files: files.length }))
