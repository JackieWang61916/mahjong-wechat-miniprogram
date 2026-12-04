# 国标麻将计分器 · 微信小程序

用于线下国标麻将赛事的 16 盘计分。微信小程序在本仓库维护，Android Studio 工程在原仓库维护。

## 本地开发

在本仓库根目录安装锁定的依赖并生成微信小程序。

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run test:matches
npm.cmd run test:rooms
npm.cmd run build:mp-weixin
```

在微信开发者工具导入本仓库根目录。根目录的本机 `project.config.json` 使用现有小程序的 AppID，`miniprogramRoot` 指向 `dist/build/mp-weixin/`。也可直接导入该构建目录，并在工具里选择自己的 AppID。本机配置和构建产物已加入 Git 忽略规则。

## 数据

首页「多人房间」支持四个微信账号入座。房主开局、录分和修正已录盘，其余成员查看已确认的比赛进度。房间计分在「多人房间」中继续和回看。

### 房间云环境

1. 用当前小程序的 AppID 打开微信开发者工具，在顶部点「云开发」创建测试环境。推荐使用传统文档数据库环境。使用已有腾讯云环境时，在 CloudBase 的「环境配置 → 安全配置 → 小程序关联」中绑定 AppID。需要正式验收时，再准备独立的生产环境。 [微信云开发](https://developers.weixin.qq.com/miniprogram/dev/wxcloud/basis/getting-started.html) · [创建和关联环境](https://docs.cloudbase.net/quick-start/create-env)
2. 将本机的 `.env.example` 复制为 `.env.local`。开发版和体验版读取 `VITE_ROOM_CLOUD_TEST`，正式版读取 `VITE_ROOM_CLOUD_RELEASE`。首次只验体验版时填写测试项即可。
3. 在每个目标环境创建文档集合 `rooms` 和 `room_operations`，均设为仅管理端可读写。为 `rooms` 建 `appId`、`memberIds`、`updatedAt`（降序）的复合索引，为两集合各建 `expiresAt` 升序索引。首次部署可在云函数的环境变量中设置 `MAHJONG_MINIPROGRAM_APPID` 为当前 AppID。 [数据库权限](https://docs.cloudbase.net/database/data-permission)
4. 运行 `npm.cmd run build:room-cloud`。根目录的本机 `project.config.json` 用 `"cloudfunctionRoot": "cloudfunctions/"` 定位云函数。切换到目标环境，右击 `cloudfunctions/mahjongRoom`，选「上传并部署：云端安装依赖」。核对 `purgeExpiredRooms` 定时触发器。 [部署及调用微信云函数](https://docs.cloudbase.net/recipes/add-cloud-function-wechat-miniprogram)
5. 运行 `npm.cmd run build:mp-weixin`。用体验版的四个微信账号检查加入、权限、录分同步及断线恢复，再用原有本地对局检查续局与结算。

房间参与者的称呼、座次和盘分保存在关联的云环境，房间默认保留 7 天，成员通过云函数访问。房主草稿和未确认请求保存在当前设备的房间专用存储中。

正式版沿用原来的本地对局存储键 `mcr-scoreboard-matches`。开发版和体验版在手机上使用独立的测试键。微信开发者工具模拟器中的对局仅在当前模拟器运行会话中保留。

拆分基线来自原仓库提交 `0b785bc` 的 `h5` 目录，并纳入此前完成的微信转发入口与测试数据隔离。
