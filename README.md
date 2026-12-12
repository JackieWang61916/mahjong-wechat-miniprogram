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

1. 使用当前小程序 AppID 关联的传统文档数据库环境。开发版和体验版调用 `mahjongRoom`，正式版调用 `mahjongRoomProd`。两套云函数可以部署在同一个云环境。 [创建和关联环境](https://docs.cloudbase.net/quick-start/create-env)
2. 将本机的 `.env.example` 复制为 `.env.local`。开发版和体验版读取 `VITE_ROOM_CLOUD_TEST`，正式版读取 `VITE_ROOM_CLOUD_RELEASE`。两项可以填写同一个环境 ID，数据范围由各自的云函数固定。
3. 开发版和体验版使用 `rooms`、`room_operations`、`personal_matches`、`room_archives` 和 `room_profiles`。正式版使用同名的 `prod_` 前缀集合。两套集合均设为仅管理端可读写。房间集合用 `appId`、`memberIds`、`updatedAt`（降序）查房间列表，用 `appId`、`qrInvite.digest` 查房间码；房间和操作集合各建 `expiresAt` 升序索引。个人备份用 `appId`、`ownerOpenId`、`sortKey`（降序）分页，房间归档用 `appId`、`memberIds`、`sortKey`（降序）分页。资料按文档主键读取。 [数据库权限](https://docs.cloudbase.net/database/data-permission)
4. 运行 `npm.cmd run build:room-cloud` 构建体验版云函数。运行 `npm.cmd run build:room-cloud:prod` 生成正式版部署目录 `cloudfunctions/mahjongRoomProd`，构建读取本机 `project.config.json` 的 AppID。切换到目标环境，右击对应函数目录，选「上传并部署：云端安装依赖」。在两个函数下分别核对 `purgeExpiredRooms` 定时触发器。 [部署及调用微信云函数](https://docs.cloudbase.net/recipes/add-cloud-function-wechat-miniprogram)
5. 运行 `npm.cmd run build:mp-weixin`。用体验版的四个微信账号检查加入、权限、录分同步及断线恢复。正式版发布后验证正式入口和新建房间，再用原有本地对局检查续局与结算。

房间参与者的称呼、座次和盘分保存在关联的云环境，房间默认保留 7 天，成员通过云函数访问。房主草稿和未确认请求保存在当前设备的房间专用存储中。

微信云函数按当前 AppID 和 OpenID 识别账户。「我的资料」保存昵称和可选头像，创建或加入房间时可带入已保存资料。首次选择微信头像由用户主动操作，昵称可自行修改。房间席位和归档访问始终按微信身份校验，修改个人资料只影响之后入座时使用的资料。 [微信云函数身份](https://docs.cloudbase.net/recipes/add-cloud-function-wechat-miniprogram)

等候入座页为房主显示房间小程序码。选手通过微信「扫一扫」或「多人房间 → 扫码加入」进入同一个邀请页。生成房间码需为 `mahjongRoom` 配置 `wxacode.getUnlimited` 云调用权限，并为 `rooms` 建 `appId` 和 `qrInvite.digest` 的复合索引。个人主体须完成微信认证才能出码。 [微信小程序码](https://developers.weixin.qq.com/miniprogram/dev/server/API/qrcode-link/qr-code/api_getunlimitedqrcode.html)

「云端对局」可逐局备份和恢复本地对局。多人房间打满 16 盘或由房主结束后，已确认比分归档到同一环境，原参赛成员可在房间到期后继续回看。房间清理定时器处理 `rooms` 和 `room_operations` 的过期记录。

正式版沿用原来的本地对局存储键 `mcr-scoreboard-matches`。开发版和体验版在手机上使用独立的测试键。微信开发者工具模拟器中的对局仅在当前模拟器运行会话中保留。

拆分基线来自原仓库提交 `0b785bc` 的 `h5` 目录，并纳入此前完成的微信转发入口与测试数据隔离。
