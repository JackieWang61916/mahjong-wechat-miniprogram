# 微信小程序开发说明

[返回项目介绍](../README.md) · [查看小程序源码](../src/)

以下路径与命令均针对 `feat/wechat-room-scoring` 分支。小程序使用 uni-app、Vue 3 和 TypeScript，Android 工程单独维护。

## 本地运行

```sh
git clone --branch feat/wechat-room-scoring https://github.com/JackieWang61916/mahjong-wechat-miniprogram.git
cd mahjong-wechat-miniprogram
npm ci
npm run build:mp-weixin
```

在微信开发者工具中导入 `dist/build/mp-weixin`，使用自己的小程序 AppID。需要同时管理云函数时，导入仓库根目录，在本机 `project.config.json` 设置以下字段，并填写自己的 `appid`。

```json
{
  "compileType": "miniprogram",
  "miniprogramRoot": "dist/build/mp-weixin/",
  "cloudfunctionRoot": "cloudfunctions/"
}
```

开发时可用 `npm run dev:mp-weixin` 监听源码变化。模拟器中的本机对局只在当前运行会话内保存，重启后清空。开发版和体验版真机使用测试存档，正式版使用独立的本机存档。

## 计分约定

- 一局最多 16 盘。房主录分后，其他人看到的是已确认的记录。房主的未提交草稿只保存在当前设备。
- 82 个番种按标签判断明确的不计关系。参考[番种列表固定版本](https://zh.wikipedia.org/w/index.php?title=国标麻将番种列表&oldid=96157720)和《国标麻将（MCR）规则补充细则（试行，2025）》附件 1。[独立核对用例](https://github.com/JackieWang61916/mahjong-wechat-miniprogram/blob/e6df24f810f3fb48dc0e3e33e801b501d8ea3e35/test/mcr-reference.mjs)列出 73 条有方向的关系和额外排除项。
- 全大不再加计大于五，全小不再加计小于五。一色三同顺和一色三节高择一计分，先比较计入附加番后的总分，同分时保留先选项。被排除的标签不会继续排除其他标签。
- 选择一花表示在起和分外加 1 番，更多花可手填总番。是否补花成和、九莲宝灯的和牌张和独立幺九刻由录分者判断。未标记主顺子番时，一般高、喜相逢、老少副、连六合计最多计 3 番。实际只有三副顺子时，请只勾选可以计分的两项。
- 在「本盘处罚」点选错和、和错牌或诈和，指定受罚人并填写四家变动。四家合计可以不为零。全填零可只记录停和。每人每盘保留一笔处罚，可修改或撤销。荒庄仍计入手调和处罚，点盘序上的白点可查看明细。
- 成绩单用已确认的实际番数和分差，包含处罚与手调。和牌次数包含自摸，处罚列显示受罚次数。并列按同名次展示。点击时才在本机生成 1080 × 1440 的临时 PNG，房间归档按需读取明细。

## 成绩导出

已完局的普通计分表、房间计分表、本机历史、个人备份详情和房间归档共用「成绩单」菜单，可分享图片、导出 Excel 或导出 JSON。本机历史有两局以上已完局记录时，可点「批量导出」逐局选择或全选。全选包含尚未滚动到的完局，跳过未完局，按历史列表顺序生成一个文件。

- Excel 采用安卓 v0.1.8 战绩报表的灰白样式。前三行固定，第三行可以筛选。按局号和盘序关联「对局总览」「逐盘计分」「分数明细」「处罚记录」。单场表头显示选手称呼。每盘的牌分、调整和处罚相加得到本盘得分，仅负处罚标红。
- 「个人战绩」在本次导出内按选手称呼汇总，同桌重名或缺名按本局座位单列。编号只在本文件内有效。不同场次的同名选手可能合并，改名后分开统计。连冠按完局时间计算，并列第一也计入。「赛事汇总」每场一行。「番种统计」按微信端现行规则拆分标签，每个有效番种每盘最多统计一次，保留原本确认的番数和得分。
- 仅导出完局，不生成草稿表。Excel 使用项目已锁定的 pako 1.0.11 的 DEFLATE 模块分块压缩，文件在本机生成。
- JSON 的 `schemaVersion` 为 1，`matches` 始终是数组。局序和盘序从 1 开始，`seat`、`winner`、`discarder` 从 0 开始对应 `seatOrder`，四家分数数组也按此顺序排列。`players` 按名次排列，`peak.index` 从 0 开始。时间采用北京时间。标记番种与最终确认的番数分开保留。
- 文件在设备上生成，包含对局名称、选手称呼和比分，不含账号、房间标识或草稿。手机可发送给文件传输助手，桌面微信支持时可另存。发送受限时可预览 Excel，或确认后复制 JSON。取消发送不会改动对局。

## 配置云环境

仅使用本地记分时可跳过本节。需要多人房间或云备份时，先[关联小程序云环境](https://docs.cloudbase.net/quick-start/create-env)，将 `.env.example` 复制为 `.env.local`，配置完成后重新构建。

| 运行版本 | 环境变量 | 云函数 | 数据范围 |
| --- | --- | --- | --- |
| 开发版、体验版 | `VITE_ROOM_CLOUD_TEST` | `mahjongRoom` | 无前缀集合 |
| 正式版 | `VITE_ROOM_CLOUD_RELEASE` | `mahjongRoomProd` | `prod_` 前缀集合 |

两个变量可以指向同一个环境，函数代码分别固定集合前缀。客户端不能指定前缀。不要把真实 AppID、环境配置或访问令牌提交到仓库。

### 集合与索引

使用传统文档数据库，各集合仅允许服务端读写。以下列出测试集合与主要查询字段，正式集合使用相同结构并加 `prod_` 前缀。参见[数据库权限](https://docs.cloudbase.net/database/data-permission)。

| 集合 | 用途 | 主要索引 |
| --- | --- | --- |
| `rooms` | 房间、席位、当前比分 | `appId + memberIds + updatedAt ↓`、`appId + qrInvite.digest`、`expiresAt ↑` |
| `room_operations` | 防止同一笔录分重复入账 | `expiresAt ↑` |
| `room_profiles` | 个人称呼和选填头像 | 按文档主键读取 |
| `personal_matches` | 个人备份 | `appId + ownerOpenId + sortKey ↓` |
| `room_archives` | 已结束房间归档 | `appId + memberIds + sortKey ↓` |

身份由云函数取得的 AppID 和 OpenID 确定。创建和加入房间时可以使用已保存的称呼与头像，改名不会改变座位归属。归档按参赛成员授权，移出自己的归档只影响本人的列表。

### 构建测试函数

```sh
npm run build:room-cloud
npm ci --prefix cloudfunctions/mahjongRoom --omit=dev --ignore-scripts
npm run build:mp-weixin
```

在微信开发者工具中核对 AppID、环境和函数名。测试函数部署时使用锁文件对应的本地依赖。当前项目在 Node.js 16.13 下验证过 `wx-server-sdk@3.0.1` 和 `sax@1.6.1`。如遇 `145 code exit unexpected`，可在函数目录用对应版本的 Node.js 执行 `node -e "require('./index.js')"` 核对启动。参见[云函数部署](https://docs.cloudbase.net/recipes/add-cloud-function-wechat-miniprogram)和[依赖兼容性说明](https://docs.cloudbase.net/changelog/announcement/sax-2-nodejs16-function-deploy-issue)。

房间码需要 [wxacode.getUnlimited](https://developers.weixin.qq.com/miniprogram/dev/server/API/qrcode-link/qr-code/api_getunlimitedqrcode.html) 权限。房间和操作记录默认在最后一次有效写入后保留 7 天，请核对 `purgeExpiredRooms` 定时触发器。已完局记录单独归档，房间到期后参赛者仍可回看。

`npm run build:room-cloud:prod` 只在本地生成独立的正式部署目录，`npm run verify:room-cloud:prod` 校验源码指纹和提交号。规则变化时，先在测试环境验证云函数与客户端口径一致，避免客户端按新规则计分、服务端仍按旧规则拒绝提交。

## 本机存档与回归

旧数组首次修改时按局迁移，索引提交后再移除旧数组。索引缺失或损坏时从同一环境内仍在设备上的单局记录重建。本机存储使用率达到 90% 时，首页会提醒备份。个人备份恢复时，遇到同编号不同内容可另存副本。

```sh
npm run test:all
npm run probe:cloud-history
```

发布前可在装有微信开发者工具、配置好本机项目的环境执行 `npm run release:gate`。脚本会运行自动化测试、构建、历史列表压力测试、云函数源码指纹校验和模拟器首页检查。

真机建议用 4 个微信账号走一遍建房、聊天或扫码邀请、入座、录分和断线重连。房主选「全大＋大于五」，东家和牌、南家点炮时，四家应分别为 **+48、−32、−8、−8**。完局后，再从计分表和历史记录核对同一张成绩单，检查发送与保存。
