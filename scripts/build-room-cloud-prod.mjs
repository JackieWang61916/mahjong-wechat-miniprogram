import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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
  'config.json', 'index.js', 'package.json', 'package-lock.json',
  'history.cjs', 'personal-backup.cjs', 'repository.cjs', 'room-avatar.cjs', 'room-code.cjs', 'service.cjs',
]
const scoringFiles = ['fans.js', 'matches.js']

function verifyGeneratedDirectory(directory, allowedFiles, allowedDirectory) {
  if (!existsSync(directory)) return
  if (!lstatSync(directory).isDirectory()) throw new Error(`输出路径必须是普通目录 ${directory}`)
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isFile() && allowedFiles.includes(entry.name)) continue
    if (entry.isDirectory() && entry.name === allowedDirectory) continue
    throw new Error(`正式云函数输出目录有未预期的文件 ${join(directory, entry.name)}`)
  }
}

verifyGeneratedDirectory(output, [...functionFiles, 'deployment.cjs'], 'scoring')
verifyGeneratedDirectory(join(output, 'scoring'), scoringFiles)

const sources = [...functionFiles, ...scoringFiles.map((file) => join('scoring', file))]
  .map((file) => [file, readFileSync(join(source, file))])
const deployment = { collectionPrefix: 'prod_', appId, roomCodeVersion: 'release' }

mkdirSync(join(output, 'scoring'), { recursive: true })
for (const [file, contents] of sources) writeFileSync(join(output, file), contents)
writeFileSync(join(output, 'deployment.cjs'), `module.exports = Object.freeze(${JSON.stringify(deployment, null, 2)})\n`)
console.log(`正式云函数构建成功 ${output}`)
