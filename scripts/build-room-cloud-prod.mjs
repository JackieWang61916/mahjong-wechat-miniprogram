import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = join(root, 'cloudfunctions', 'mahjongRoom')
const output = join(root, 'cloudfunctions', 'mahjongRoomProd')
const projectConfig = JSON.parse(readFileSync(join(root, 'project.config.json'), 'utf8').replace(/^\uFEFF/, ''))
const appId = projectConfig.appid

if (typeof appId !== 'string' || !/^wx[\da-f]{16}$/.test(appId)) {
  throw new Error('请在 project.config.json 中配置正式小程序的 AppID')
}

const functionFiles = [
  'config.json', 'index.js', 'package.json', 'package-lock.json', 'compat.cjs',
  'history.cjs', 'personal-backup.cjs', 'repository.cjs', 'room-avatar.cjs', 'room-code.cjs', 'service.cjs',
]
const scoringFiles = ['fans.js', 'matches.js', 'penalties.js', 'fan-validation.js']

function verifyGeneratedDirectory(directory, allowedFiles, allowedDirectory) {
  if (!existsSync(directory)) return
  if (!lstatSync(directory).isDirectory()) throw new Error(`输出路径必须是普通目录 ${directory}`)
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isFile() && allowedFiles.includes(entry.name)) continue
    if (entry.isDirectory() && entry.name === allowedDirectory) continue
    throw new Error(`正式云函数输出目录有未预期的文件 ${join(directory, entry.name)}`)
  }
}

const sources = [...functionFiles, ...scoringFiles.map((file) => join('scoring', file))]
  .map((file) => [file, readFileSync(join(source, file))])
const deployment = { collectionPrefix: 'prod_', appId, roomCodeVersion: 'release' }
const manifestFiles = sources.map(([file]) => file.replaceAll('\\', '/'))

const sourceDigest = createHash('sha256')
  .update(sources.map(([file, contents], index) => `${manifestFiles[index]}\0${contents.toString('base64')}`).join('\0'))
  .digest('hex')
let gitCommit = 'unknown'
try {
  gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() || gitCommit
} catch {}

// 生成目录是部署输入。先清空旧产物，避免源文件删除或版本回退后残留旧代码。
if (existsSync(output)) {
  if (!lstatSync(output).isDirectory()) throw new Error(`输出路径必须是普通目录 ${output}`)
  rmSync(output, { recursive: true, force: true })
}

mkdirSync(join(output, 'scoring'), { recursive: true })
for (const [file, contents] of sources) writeFileSync(join(output, file), contents)
writeFileSync(join(output, 'deployment.cjs'), `module.exports = Object.freeze(${JSON.stringify({ ...deployment, sourceDigest, gitCommit }, null, 2)})\n`)
writeFileSync(join(output, 'build-manifest.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), sourceDigest, gitCommit, appId, roomCodeVersion: 'release', files: manifestFiles }, null, 2)}\n`)
verifyGeneratedDirectory(output, [...functionFiles, 'deployment.cjs', 'build-manifest.json'], 'scoring')
verifyGeneratedDirectory(join(output, 'scoring'), scoringFiles)
console.log(`正式云函数构建成功 ${output}\n版本 ${gitCommit}\n源码指纹 ${sourceDigest}`)
