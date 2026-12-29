import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const wechatide = process.env.WECHATIDE_COMMAND
  || (process.platform === 'win32' && existsSync('F:\\微信web开发者工具\\wechatide.cmd')
    ? 'F:\\微信web开发者工具\\wechatide.cmd' : 'wechatide')
const originalScoreboard = 'src/pages/scoreboard/index.vue'
// 1.2.7 按 ID 读档，微信端仅在已完局的状态格显示成绩单入口。按 Git 的 LF 文本校验。
const frozenScoreboardSha256 = '20F3BA0B4DE4FF23F7B59462F823FF97060F25605058E06CDEB3DE50D3772AEC'

function run(label, command, args) {
  process.stdout.write(`\n[release-gate] ${label}\n`)
  execFileSync(command, args, { cwd: root, stdio: 'inherit', windowsHide: true, shell: process.platform === 'win32' })
}

function hash(file) {
  return createHash('sha256').update(readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n')).digest('hex').toUpperCase()
}

const steps = [
  ['typecheck', npm, ['run', 'typecheck']],
  ['local storage tests', npm, ['run', 'test:matches']],
  ['fan and room scoring tests', npm, ['run', 'test:fan']],
  ['room and cloud tests', npm, ['run', 'test:rooms']],
  ['history window tests', npm, ['run', 'test:history-window']],
  ['wechat update tests', npm, ['run', 'test:updates']],
  ['match scorecard tests', npm, ['run', 'test:scorecard']],
  ['wechat build', npm, ['run', 'build:mp-weixin']],
  ['cloud history pressure normal', 'node', ['scripts/cloud-history-pressure.cjs', 'dist/build/mp-weixin', 'normal', '2000']],
  ['cloud history pressure long fields', 'node', ['scripts/cloud-history-pressure.cjs', 'dist/build/mp-weixin', 'long', '500']],
  ['production cloud build', npm, ['run', 'build:room-cloud:prod']],
  ['production cloud fingerprint', npm, ['run', 'verify:room-cloud:prod']],
]

for (const [label, command, args] of steps) run(label, command, args)

const actualScoreboardSha256 = hash(originalScoreboard)
if (actualScoreboardSha256 !== frozenScoreboardSha256) {
  throw new Error(`原计分页边界校验失败，期望 ${frozenScoreboardSha256}，实际 ${actualScoreboardSha256}`)
}
console.log(`[release-gate] frozen scoreboard verified ${actualScoreboardSha256}`)

const project = root
run('simulator open project', wechatide, ['-c', 'Codex', 'open_project_window', '--project', project, '--window-mode', 'fullMode'])
run('simulator refresh', wechatide, ['-c', 'Codex', 'simulator_refresh', '--project', project])
const page = execFileSync(wechatide, [
  '-c', 'Codex', 'simulator_open_page', '--project', project, '--page', 'pages/index/index',
], { cwd: root, encoding: 'utf8', windowsHide: true, shell: process.platform === 'win32' })
if (!page.includes('pages/index/index')) throw new Error('模拟器首页冒烟失败')
console.log('[release-gate] simulator home smoke passed')

console.log('\n[release-gate] all checks passed')
