# 国标麻将计分器 · 微信小程序

用于线下国标麻将赛事的 16 盘计分。微信小程序在本仓库维护，Android Studio 工程在原仓库维护。

## 本地开发

在本仓库根目录安装锁定的依赖并生成微信小程序。

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run test:matches
npm.cmd run test:fan
npm.cmd run test:rooms
npm.cmd run test:scorecard
npm.cmd run build:mp-weixin
```

在微信开发者工具导入本仓库根目录。根目录的本机 `project.config.json` 使用现有小程序的 AppID，`miniprogramRoot` 指向 `dist/build/mp-weixin/`。也可直接导入该构建目录，并在工具里选择自己的 AppID。本机配置和构建产物已加入 Git 忽略规则。

## 数据

### 对局成绩单

普通对局打满 16 盘、多人房间结束并保存后，计分表「每圈座位」右侧显示「成绩单」。本机历史和房间归档可直接点击，个人云备份需先展开「查看」。未完局和没有已确认盘分的对局不显示入口。

点击后在本机生成一张 1080 × 1440 的临时 PNG，由用户在微信图片菜单中选择发送或保存。菜单不可用时可在大图预览中长按。图片含四人姓名、名次、和牌、自摸、点炮、受罚次数、总分、走势和已记录的最高番。和牌次数包含自摸。图片不含房间号、邀请凭证、账号标识和草稿。房间归档只在点击时通过既有查分接口取明细，无需新的云函数或集合。

### 算番与本机存档（1.2.7）

普通计分和房间计分按相同规则自动填番。遇到不计关系时，取消会保留当前选择，继续选择会保留两个标签，自动合计只计算有效番种。仅新增冲突会再次提示。选完可手动修改番数，确认后按录入值结算。读取旧局不会根据标签重新算番。

按 2026-12-29 核对表的 73 条关系和《国标麻将（MCR）规则补充细则（试行，2025）》附件 1 处理。全大不计大于五，全小不计小于五。一色三同顺与一色三节高择一计分，选计后总番较高者，同分保留先选项。被排除的标签不再排除其他标签。[核对表所用网页版本](https://zh.wikipedia.org/w/index.php?title=国标麻将番种列表&oldid=96157720) · [独立测试基准](test/mcr-reference.mjs)

只按已选标签判断，不额外询问手牌。勾选花牌表示一花，在 8 番起和分之外另加，更多花可手填总番。无番和可以加花。是否补花成和、九莲宝灯的和牌张、是否另有独立幺九刻由录分者判断。没有主顺子番的标签时，一般高、喜相逢、老少副、连六合计最多 3 番。若实际只有三副顺子，请只勾选能计分的两项。

本机存档沿用原有单局键与索引。已有对局写入后只读回目标键确认。首次修改旧数组前会逐局迁移，索引提交成功才移除旧数组。迁移中断时保留原件，同编号不同内容的记录分开保存。索引缺失或损坏时，按当前环境的单局键和创建时间重建，读取异常的记录不会被自动删除。

本机历史删除前会核对选手、盘数和对局内容。删除只影响本机，已有云备份不变。微信报告本地存储使用率达到 90% 时，首页会提示及时备份。

### 本盘处罚

普通计分和多人房间使用同一套录分规则。打开一盘的「计分」，点右上角「本盘处罚」，选择错和、和错牌或诈和，勾选受罚人，按四位选手填写带符号的整数。每格初始为 0，可用「切换正负」。各家独立计分，合计可以不为 0。仅勾选的选手本盘停和，仍可点炮。全填 0 可只记停和。

暂存后可关闭再继续，盘数、累计和排名在确认本盘前保持不变。每名受罚人本盘保留一笔处罚，改判时修改该笔，撤销会同时撤回这笔对应的四家变动。同盘可以处罚多人。每位选手本盘得分等于牌分、手动调整和各笔处罚变动之和。荒庄的牌分为 0。点带白点的盘序可核对明细。

多人房间只有房主能操作。草稿只在当前设备保存，其他成员、个人云备份和房间归档只读取已确认的分数。支持处罚的客户端将四家变动和调整分分开保存。旧版客户端收到的调整分已包含处罚，不能用旧版覆盖带处罚的云端记录。升级时请先更新对应环境的云函数，再更新客户端。

### 多人房间

首页「多人房间」支持四个微信账号入座。房主开局、录分和修正已录盘，其余成员查看已确认的比赛进度。房间计分在「多人房间」中继续和回看。

### 房间云环境

1. 使用当前小程序 AppID 关联的传统文档数据库环境。开发版和体验版调用 `mahjongRoom`，正式版调用 `mahjongRoomProd`。两套云函数可以部署在同一个云环境。 [创建和关联环境](https://docs.cloudbase.net/quick-start/create-env)
2. 将本机的 `.env.example` 复制为 `.env.local`。开发版和体验版读取 `VITE_ROOM_CLOUD_TEST`，正式版读取 `VITE_ROOM_CLOUD_RELEASE`。两项可以填写同一个环境 ID，数据范围由各自的云函数固定。
3. 开发版和体验版使用 `rooms`、`room_operations`、`personal_matches`、`room_archives` 和 `room_profiles`。正式版使用同名的 `prod_` 前缀集合。两套集合均设为仅管理端可读写。房间集合用 `appId`、`memberIds`、`updatedAt`（降序）查房间列表，用 `appId`、`qrInvite.digest` 查房间码；房间和操作集合各建 `expiresAt` 升序索引。个人备份用 `appId`、`ownerOpenId`、`sortKey`（降序）分页，房间归档用 `appId`、`memberIds`、`sortKey`（降序）分页。资料按文档主键读取。 [数据库权限](https://docs.cloudbase.net/database/data-permission)
4. 运行 `npm.cmd run build:room-cloud` 构建体验版云函数。运行 `npm.cmd run build:room-cloud:prod` 生成正式版部署目录 `cloudfunctions/mahjongRoomProd`，构建读取本机 `project.config.json` 的 AppID。切换到目标环境，右击对应函数目录，选「上传并部署：云端安装依赖」。在两个函数下分别核对 `purgeExpiredRooms` 定时触发器。 [部署及调用微信云函数](https://docs.cloudbase.net/recipes/add-cloud-function-wechat-miniprogram)
5. 运行 `npm.cmd run build:mp-weixin`。用体验版的四个微信账号检查加入、权限、录分同步及断线恢复。正式版发布后验证正式入口和新建房间，再用原有本地对局检查续局与结算。

当前测试函数使用 Node.js 16.13。函数的 `package.json` 和锁文件将间接依赖 `sax` 固定在 1.6.1。若远程安装依赖后出现 `145 code exit unexpected`，可在函数目录执行 `npm.cmd ci --omit=dev --ignore-scripts`，用对应版本的 Node.js 验证 `require('./index.js')`，再带本地依赖部署并实际调用验证。参见[云开发兼容性公告](https://docs.cloudbase.net/changelog/announcement/sax-2-nodejs16-function-deploy-issue)。

房间参与者的称呼、座次和盘分保存在关联的云环境，房间默认保留 7 天，成员通过云函数访问。房主草稿和未确认请求保存在当前设备的房间专用存储中。

微信云函数按当前 AppID 和 OpenID 识别账户。「我的资料」保存昵称和可选头像，创建或加入房间时可带入已保存资料。首次选择微信头像由用户主动操作，昵称可自行修改。房间席位和归档访问始终按微信身份校验，修改个人资料只影响之后入座时使用的资料。 [微信云函数身份](https://docs.cloudbase.net/recipes/add-cloud-function-wechat-miniprogram)

等候入座页为房主显示房间小程序码。选手通过微信「扫一扫」或「多人房间 → 扫码加入」进入同一个邀请页。生成房间码需为 `mahjongRoom` 配置 `wxacode.getUnlimited` 云调用权限，并为 `rooms` 建 `appId` 和 `qrInvite.digest` 的复合索引。个人主体须完成微信认证才能出码。 [微信小程序码](https://developers.weixin.qq.com/miniprogram/dev/server/API/qrcode-link/qr-code/api_getunlimitedqrcode.html)

「云端对局」可逐局备份和恢复本地对局。多人房间打满 16 盘或由房主结束后，已确认比分归档到同一环境，原参赛成员可在房间到期后继续回看。房间清理定时器处理 `rooms` 和 `room_operations` 的过期记录。

正式版沿用原来的本地对局存储键 `mcr-scoreboard-matches`。开发版和体验版在手机上使用独立的测试键。微信开发者工具模拟器中的对局仅在当前模拟器运行会话中保留。

拆分基线来自原仓库提交 `0b785bc` 的 `h5` 目录，并纳入此前完成的微信转发入口与测试数据隔离。
