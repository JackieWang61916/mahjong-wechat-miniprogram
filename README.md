# 国标麻将计分器 · 微信小程序

用于线下国标麻将赛事的 16 盘计分。微信小程序在本仓库维护，Android Studio 工程在原仓库维护。

## 本地开发

在本仓库根目录安装锁定的依赖并生成微信小程序。

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run test:matches
npm.cmd run build:mp-weixin
```

在微信开发者工具导入本仓库根目录。根目录的本机 `project.config.json` 使用现有小程序的 AppID，`miniprogramRoot` 指向 `dist/build/mp-weixin/`。也可直接导入该构建目录，并在工具里选择自己的 AppID。本机配置和构建产物已加入 Git 忽略规则。

## 数据

正式版沿用原来的本地对局存储键 `mcr-scoreboard-matches`。开发版和体验版在手机上使用独立的测试键。微信开发者工具模拟器中的对局仅在当前模拟器运行会话中保留。

拆分基线来自原仓库提交 `0b785bc` 的 `h5` 目录，并纳入此前完成的微信转发入口与测试数据隔离。
