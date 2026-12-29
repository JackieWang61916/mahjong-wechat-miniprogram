# 国标麻将计分 · 微信小程序

一桌四人，一人录分，四人同步看分。也可以只用一部手机记完 16 盘，赛后把成绩单发到微信群。

**1.2.7 体验版**　[查看这一版的源码](https://github.com/JackieWang61916/mahjong-wechat-miniprogram/tree/e6df24f810f3fb48dc0e3e33e801b501d8ea3e35) · [本地运行与云开发](docs/development.md) · [查看原尺寸成绩单](docs/images/scorecard.png)

## 一场对局，两种看法

左边逐盘核对得分，右边看整场走势。同一场示例里，**云舒**一度领先到 **+96** 分，**阿诚**在北风圈反超，最终以 **+38** 分拿到第一。

<table>
  <tr>
    <th width="38%">16 盘计分表</th>
    <th width="62%">微信分享成绩单</th>
  </tr>
  <tr>
    <td align="center"><a href="docs/images/score-table.png"><img src="docs/images/score-table.png" alt="演示局计分表，四位选手逐盘的得分、累计、名次和番种备注" width="100%"></a></td>
    <td align="center"><a href="docs/images/scorecard.png"><img src="docs/images/scorecard.png" alt="同场成绩单，阿诚加 38 分、小满加 10 分、云舒加 6 分、一筒负 54 分" width="100%"></a></td>
  </tr>
</table>

完局后，点计分表右上方的 **「成绩单」**，或在 **「历史对局」** 中找到已结束的一局。图片在手机上生成，可通过微信图片菜单发送或保存。图中包含四位选手的称呼和成绩，不带房间号或邀请凭证。

## 从开局到记分

| 选择玩法 | 录入一盘 | 继续或回看 |
| :---: | :---: | :---: |
| ![首页提供新建对局、历史对局、多人房间、云端对局](docs/images/home.png) | ![房主选择全小和小于五，自动计为 24 番，四家分差为正 48、负 32、负 8、负 8](docs/images/fan-check.png) | ![历史列表中，完局可查看成绩单，未完局可继续](docs/images/history.png) |

- **单机计分**　点「新建对局」，填写四人姓名，核对开局座位后开始。每盘选择和牌者与点炮者，自摸就选同一人，荒庄直接勾选。
- **番种不重复计分**　可从 82 个番种中选择，也能手填番数。中图的「全小」已包含「小于五」，继续选择会保留两项备注，自动只计 **24 番**。
- **本盘处罚**　错和、和错牌或诈和时，在「本盘处罚」中选择受罚人，填写四家的分数变动。与本盘结果一起结算，不额外占一盘。
- **历史和备份**　未完局可以继续录分。本机记录可手动备份到「云端对局」，换设备后用同一微信账号恢复。删除本机记录不会删除云端备份。

## 四个人怎样看同一张计分表

1. 房主进入 **「多人房间」**，填写称呼，点「创建并入座」。
2. 朋友扫等候页的小程序码，或通过房主分享的微信邀请入座。四人到齐，房主核对座位后点「确认开局」。
3. 房主录入或修正比分，其余三人查看已确认的盘分、累计和排名。中途退出可从「多人房间 → 我的房间」返回。
4. 打满 16 盘自动归档。提前结束时，房主在「我的房间」点「结束并保存」。参赛者可从「云端对局 → 房间归档」回看和分享，移出自己的归档不影响同桌其他人。

<details>
<summary>查看提前结束的两盘示例</summary>

| 成员视角 | 房间归档 |
| :---: | :---: |
| <img src="docs/images/room-view.png" width="290" alt="成员只读视角，房间在第 2 盘结束"> | <img src="docs/images/room-archive.png" width="290" alt="该房间的归档卡片，可查看成绩单或只从自己的归档移除"> |

</details>

以上图片来自微信开发者工具和小程序实际生成的成绩单，使用虚构选手和示例盘分。

## 开发与验证

项目使用 uni-app、Vue 3、TypeScript 和微信云开发。完整小程序维护在 [`feat/wechat-room-scoring`](https://github.com/JackieWang61916/mahjong-wechat-miniprogram/tree/feat/wechat-room-scoring) 分支。默认分支 `main` 保留拆分时的代码基线。

```sh
git clone --branch feat/wechat-room-scoring https://github.com/JackieWang61916/mahjong-wechat-miniprogram.git
cd mahjong-wechat-miniprogram
npm ci
npm run build:mp-weixin
```

用微信开发者工具导入 `dist/build/mp-weixin` 即可查看本地计分。需要配置多人房间、个人备份或运行测试时，请看 [开发说明](docs/development.md)。
