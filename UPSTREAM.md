# RiftLens v0.2.0 上游技术决策

首版采用独立工程，只读导入用户选择的 LeagueBuddy 战绩副本。先验证国服数据能否支撑赛后复盘，再按格式变动频率和维护成本评估长期 Fork。暂不合并两套桌面应用。

## 存档与依赖

- LeagueBuddy `main`（[清单](https://github.com/agarena/LeagueBuddy/blob/main/package.json) 1.1.38）使用 Electron 33、React 18、Vite 5，运行依赖包括 axios、ws、Chart.js 和 sherpa-onnx-node。启动前还要构建 Win32 x64 原生模块和第三方代码。读取 JSON 可避开这些构建依赖。
- [桌面端](https://github.com/agarena/LeagueBuddy/blob/main/electron/main.js#L1120-L1124) 将战绩写入用户数据目录的 `db` 子目录。[打包版](https://github.com/agarena/LeagueBuddy/blob/main/electron/user-data.js#L19-L26) 优先使用程序旁的 `userdata\db`，不可写时依次检查 `%LOCALAPPDATA%\LeagueBuddy\db` 和临时目录下的 `LeagueBuddy\db`。
- [同步过程](https://github.com/agarena/LeagueBuddy/blob/main/core/matches/sync.js#L96-L108) 从各模式生成[汇总档](https://github.com/agarena/LeagueBuddy/blob/main/core/matches/store.js) `lol-matches-<清洗后至多16位的PUUID>.json`。选取 `version = 1` 的 UTF-8 JSON，按字符串 `gameId` 关联 `games` 与 `participants`，用正文中的 `puuid` 和 `serverId` 核对身份。`lpSamples` 是胜点样本。排除 `lol-matches-mode-*` 模式档和 `lol-matches-scan-*` 游标，避免重复统计或误读。

## 复用与许可

[Buddy 的第三方声明](https://github.com/agarena/LeagueBuddy/blob/main/THIRD_PARTY_NOTICES.md#L13-L24) 记录了 Akari 固定提交 `def10653d4`。本次另核对 LeagueAkari `dev` 的[参赛者转换](https://github.com/LeagueAkari/LeagueAkari/blob/dev/src/shared/data-adapter/match-history/participants.ts)、[胜负判定](https://github.com/LeagueAkari/LeagueAkari/blob/dev/src/shared/data-adapter/match-history/win-result.ts)和[玩家分析](https://github.com/LeagueAkari/LeagueAkari/blob/dev/src/shared/data-adapter/analysis/player/index.ts)。这些模块可供字段映射和指标计算参考，直接复用前需适配输入。[Akari 说明](https://github.com/LeagueAkari/LeagueAkari/blob/dev/README.md) 明确不支持腾讯服。

[Buddy 自有代码](https://github.com/agarena/LeagueBuddy/blob/main/LICENSE)与 [Akari 代码](https://github.com/LeagueAkari/LeagueAkari/blob/dev/LICENSE) 均采用 MIT。复制代码或实质性部分时保留对应版权声明和许可全文。静态数据、游戏素材及模型按各自条款另审，未从上述两个项目复制原画。v0.1.1 内置的 173 张默认原画来自 [Riot Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon)，版权归 Riot Games 所有，不适用本项目的 MIT 许可。

## v0.2.0 本机接口

开启检测后，仅向 [Riot Live Client Data API](https://developer.riotgames.com/docs/lol#live-client-data-api) 的本机地址 `https://127.0.0.1:2999/liveclientdata/` 请求 `gamestats` 和 `activeplayer`。仅对这两种请求使用 [Riot 公共根证书](https://static.developer.riotgames.com/docs/lol/riotgames.pem)（随包存放于 `assets/riotgames.crt`）。证书验证失败时展示错误，不关闭 TLS 校验。未接入大厅账号和历史对局服务。

## Windows 国服实测清单（待执行）

1. 记录 Windows、国服客户端及 Buddy 版本。在两个大区各选 10 局有结算记录的对局，完成同步后复制汇总档，记录原件哈希。
2. 分别导入副本，按对局核对英雄、胜负及击杀、死亡、助攻。建议至少 19 局可读取，已读字段全部与结算页一致，复盘中的数字能回溯到原始记录。
3. 重复导入、切换账号，再尝试损坏的副本。确认无重复、无串号、错误有提示，原件哈希不变。
4. 在大厅开启对局检测，进入训练模式，核对模式、时间、本人名称和等级。结束对局后确认状态恢复等待，关闭检测后不再请求本机接口。
5. 关联 Buddy 正在更新的汇总档，最小化 RiftLens，完成一局并等待 Buddy 写入。核对最新战绩、队列筛选和个人结算。解除关联后再次更新文件，确认列表不变。
6. 用测试副本模拟暂时不可读、恢复及换号。检查保留结果、自动恢复和解除关联。保存快照并重启，检查档案能打开且文件跟踪已停止。

本次仅核对公开分支源码，未锁定分支头。真实国服存档、跨版本兼容性、客户端直连及 AI 建议质量均未实测。
