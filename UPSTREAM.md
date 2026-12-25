# RiftLens 数据来源与验收

## 自动化模块

`src/akari.ts` 移植自 LeagueAkari 的固定提交 `47fe03d1d05299901276ca87f0cf0cb9a6819cb6`。保留[英雄预设匹配](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/shared/shards/auto-champ-config/preset.ts)和[阶段延时、候选判断](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/main/shards/auto-select/computed-state.ts)中的纯计算逻辑，按 RiftLens 的输入类型精简。真实大厅操作参考 [Akari 流程控制](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/main/shards/auto-gameflow/lobby-flow-controller.ts)与[选禁动作](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/main/shards/auto-select/action-executor.ts)，由 RiftLens 主进程独立校验并提交。未引入消息发送、登录或远程服务模块。

```text
MIT License

Copyright (c) 2026 Hanxven

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 对局与英雄配置 v0.4.0

- `desktop/players.cts` 和 `src/Ongoing.tsx` 参考 LeagueAkari 的[公开阵容分组](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/main/shards/ongoing-game/computed-state.ts)、[近期战绩加载](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/main/shards/ongoing-game/match-history-loader.ts)与[同区历史请求](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/shared/http-api-axios-helper/league-client/match-history.ts)。界面按 RiftLens 的 React 组件重新实现，连接继续使用原有独立版适配器，未引入跨区查询。
- 选禁编辑和锁定策略参考[候选判断](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/main/shards/auto-select/computed-state.ts)与[选禁执行器](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/main/shards/auto-select/action-executor.ts)。本机符文页参考 [RuneV2Edit](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/renderer/src-main-window/views/automation/components/auto-champ-config/RuneV2Edit.vue) 的主系 4 个、副系 2 个、属性碎片 3 个位置，保存预设不向大厅写入符文页或技能。
- `node scripts/build-rune-icons.mjs` 通过 Riot [Data Dragon 16.24.1](https://ddragon.leagueoflegends.com/cdn/16.24.1/data/zh_CN/runesReforged.json) 和其图标目录生成 `src/runeData.json` 与 `public/rune-icons.svg`。52 个图标含 7 个属性碎片，权利归 Riot Games 所有，不适用代码的 MIT 许可。更新时需核对[属性碎片槽位](https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/perkstyles.json)。正常使用不访问这些站点。

## 本机大厅

### v0.2.9 连接适配器

独立版在 `desktop/main.cts` 启动时向 `registerSources` 传入 `createHasagiProvider`。只有 `desktop/hasagi.cts` 在生产代码中直接引用 `@hasagi/core`。现有 SDK 继续随包分发，连接方式不变。

- `desktop/lobby-provider.cts` 定义 `LobbyProviderFactory`、`LobbyProvider`、`LobbySession` 和 `LobbyError`。每次连接选定一个服务实现，每项操作分别创建会话。取消详情请求不会关闭战绩同步的会话。
- `desktop/lobby.cts` 负责会话释放、读取战绩和校验身份。适配器把外部异常转换为统一状态。写操作只接受已定义的 `Move`，沿用原有的前置检查和禁止写入重试策略。
- 后续接入替代实现时，按上述接口提供工厂，在主进程切换注入点。先运行 `npm run check` 和 `node --test tests/lobby-provider.test.mjs` 验证与 SDK 无关的流程，再执行 `npm test`、`npm run test:desktop` 和 Windows 实机验收。替代实现通过验证后再移除旧适配器、依赖和对应测试替身。

### 大厅识别与连接方式

v0.2.10 仅在 SDK 进程识别失败后的目录定位中对比 Windows 提升状态。当前会话只有一个大厅界面进程时，查询该进程与 RiftLens 直接启动的 PowerShell 子进程的 [TokenElevation](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-token_elevation)。日志仅保留相同、仅大厅提升、仅应用提升或未知。查询失败不阻止原有定位，不会请求提权。提升状态相同不代表 SDK 一定能取得连接信息。

如果主程序和唯一的大厅界面分别位于游戏根目录及其 `LeagueClient` 子目录，优先检查界面进程所在的子目录。初次自动连接遇到空文件、文件缺失或 SDK 拒绝文件格式时，只回查含 `LeagueClient.exe` 的直接父目录，排除盘符根目录、目录链接和无关目录。手动选择、已绑定目录和拒绝访问时不向上查找。所有连接仍由现有 SDK 执行。

v0.2.7 首次连接优先使用 SDK 进程识别。识别失败时，仅在本机当前 Windows 会话中查询 LeagueClient 和 LeagueClientUx 的程序路径。若 [Get-Process](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/get-process?view=powershell-5.1) 没有返回路径，会尝试 [Win32_Process](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-process) 的 ExecutablePath 和 [QueryFullProcessImageNameW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-queryfullprocessimagenamew)。后者仅请求 PROCESS_QUERY_LIMITED_INFORMATION，不申请提权。系统策略限制查询时仍可手动选择目录。

找到唯一目录时可自动改用 SDK 的目录连接方式。手动选择仅通过主进程原生文件夹对话框，渲染层不接收路径或原始连接信息。首次连接时允许在根目录文件格式不兼容后检查 LeagueClient 子目录。同步、详情、提醒和已启用的操作沿用已确定的目录，断开后清除。只读初始连接可重试，自动操作不会因此重放。

v0.2.8 参考 Akari [更新候选列表](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/main/shards/league-client-ux/index.ts#L101-L118)和[自动连接时判断唯一候选](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/main/shards/league-client/connection-controller.ts#L202-L237)的设计。RiftLens 仍由 Hasagi 负责连接，不引用 Akari 原生模块或其会话。自动连接遇到空文件会复核大小，若仍为空，下一轮重新发现进程和目录。目录定位时记录当前 Windows 会话中大厅界面进程的数量分组，不能据此推断可连接的实例数量。若进程识别一直失败且连接文件始终为空，仍无法读取战绩。

主进程用 [Hasagi Core](https://github.com/dysolix/hasagi-core) 0.10.2 连接本机已登录的 League Client。只有用户点击连接后才启动。使用回环 HTTPS，关闭代理、重定向和事件订阅，使用 Riot 根证书校验。每轮完成后释放客户端，不记录连接凭据。默认只发送 GET。渲染层不能指定请求地址、动作编号或任意玩家标识。

- `/lol-summoner/v1/current-summoner` 用于读取前后核对本人身份。
- 本人历史沿用 v0.2.11 的流程，参考 [LeagueAkari 的两种战绩请求](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/shared/http-api-axios-helper/league-client/match-history.ts#L9-L28)。优先请求 `/lol-match-history/v1/products/lol/{puuid}/matches?begIndex=0&endIndex=19`，编号只取自刚读取的本人资料。仅在 HTTP 400 或 404 时再次核对本人身份，确认一致后尝试一次 `/lol-match-history/v1/products/lol/current-summoner/matches`，不传分页参数。返回前再次核对身份。拒绝访问、限流、取消和证书异常均不换接口。
- `/lol-match-history/v1/games/{gameId}` 只接受本人近期列表的局号。首次连接及刷新时复用完整结算，未命中的后台并发两局，手动查看时总并发上限三局。整局结果在内存缓存十分钟，过期或移出最近列表后清理。
- 在「对局」中读取 `/lol-gameflow/v1/session`，选人阶段另读 `/lol-champ-select/v1/session`。仅向界面提供公开阵容的展示字段和本次连接有效的随机查询标识。匿名、机器人、重复或空身份不开放查询。
- 玩家查询只接受来自当前阵容或近期计分板的有效标识。主进程按同区目标的 PUUID 请求最近 20 局，HTTP 400 时复核账号，仅对同一目标尝试不分页请求。逐局匹配公开身份与参赛者编号，拒绝时不尝试绕过。成功结果在内存缓存一分钟，并发同目标共享一次请求。断开或换号后撤销标识。
- `/lol-gameflow/v1/gameflow-phase` 仅在已连接并开启匹配确认、选人或重连提醒时读取。正常返回后间隔 3 秒，临时失败后间隔 15 秒，限流后间隔 60 秒。断开或关闭这些提醒后停止。单开赛后复盘只观察已有战绩同步结果。
- `/lol-champ-select/v1/current-champion` 仅在选人阶段且开启对应提醒时读取。再次核对阶段和身份后只返回当前英雄编号。没有编号时只提示选人。演练数据仅在渲染进程中使用。
- 大区取自战绩平台字段，账号摘要与旧档案按相同规则计算。若旧文件的大区代码与大厅不同，会分开保存。单次读取超时、无有效对局或登录状态变化时不覆盖上次可用结果。

### 仅在本次连接启用大厅操作后

主进程按当前账号和用户提交的开关、候选顺序及方案运行。每轮结束后通常间隔 1 秒，游戏中为 8 秒。选人阶段只在内存检查当前回合和英雄可用性，不传出原始会话。操作前再次核实状态和身份，写入不重试。

| 操作 | 额外读取 | 固定提交路径 |
| --- | --- | --- |
| 接受 | `/lol-matchmaking/v1/ready-check` | `POST /lol-matchmaking/v1/ready-check/accept` |
| 选禁 | `/lol-champ-select/v1/session`、同前缀的 `pickable-champion-ids` 或 `bannable-champion-ids`，缺队列时检查同局的流程会话 | `PATCH /lol-champ-select/v1/session/actions/{id}` |
| 回房 | `/lol-gameflow/v1/session`，仅在 EndOfGame 阶段 | `POST /lol-lobby/v2/play-again` |

[Riot 大厅接口说明](https://developer.riotgames.com/docs/lol#league-client-api) 未承诺第三方兼容性。公开发布前应在开发者门户登记应用及使用的接口，并核对腾讯服当前规则。

## 国服数据核对

[Akari 战绩请求](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/shared/http-api-axios-helper/league-client/match-history.ts) 与[腾讯服样本说明](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/shared/test-fixtures/api/README.md)提供接口和数据格式参考。2026-05-16 的 HN10 快照中，50 局摘要已分批核对英雄、胜负、击杀、死亡、助攻、补刀、视野和金币。用摘要中的本人标识匹配 15 份完整结算，识别出 3 份本人的记录，另外 12 份被排除。该验证使用离线数据，未验证当前服务器连通性。公开样本未打包，仓库的回归测试使用合成数据。

v0.4.0 用同一组 HN10 离线样本复核对局战绩。15 份结算中共 164 条参赛者记录，139 条可用身份逐一作为查询目标。按参赛者编号核对胜负、击杀、死亡和助攻，一致 139 条。其余 25 条没有获得查询标识。该结果只验证字段映射。

## 赛后记分板

参考 [LeagueBuddy 的全员统计字段](https://github.com/agarena/LeagueBuddy/blob/e31d269fd56c80588ee12e460c76f12c46c37ce2/core/matches/normalize.js#L95-L118)及 [Akari 的队伍和身份映射](https://github.com/LeagueAkari/LeagueAkari/blob/47fe03d1d05299901276ca87f0cf0cb9a6819cb6/src/shared/data-adapter/match-history/participants.ts#L284-L318)。用 HN10 的 15 份完整结算逐份选择其中一名参与者作为测试身份，核对了 164 行数据的总人数、本人唯一性和队伍数。该检查不代表 15 局均来自同一账号。英雄头像来自 [Riot Data Dragon 16.24.1](https://ddragon.leagueoflegends.com/cdn/16.24.1/data/zh_CN/champion.json) 的 6 张图集，版权归 Riot Games 所有。

### 战绩中心 v0.3.0

- 图标索引见 `src/loadout.json`，图像见 `assets/loadout.zip`。来源为 Riot Data Dragon 16.24.1 的[装备](https://ddragon.leagueoflegends.com/cdn/16.24.1/data/zh_CN/item.json)、[召唤师技能](https://ddragon.leagueoflegends.com/cdn/16.24.1/data/zh_CN/summoner.json)和[符文](https://ddragon.leagueoflegends.com/cdn/16.24.1/data/zh_CN/runesReforged.json)。索引包含 863 件装备、34 个技能条目、22 个基石或符文系图标。素材权利归 Riot Games 所有，项目 MIT 许可不覆盖这些素材。维护者可用 `node scripts/build-loadout.mjs` 联网重建索引与图集。正常构建和使用无需重新下载。
- 离线核对 HN10 的 50 份个人摘要和 15 份整局样本，核验装备槽顺序和图标索引。按每局选一名参与者的测试方法，8 局满足本地 MVP 条件，5 局身份信息不足，另 2 局为竞技场。实际客户端版本可能不同。
- MVP 采用本项目的透明加权计算，规则见 [README](README.md#mvp-如何评选) 和 `src/mvp.ts`。无官方评分依赖。名单和评选结果不写入 SQLite，个人档案可选保存技能、符文和最终装备 ID，旧记录无需迁移。

## 旧版导入兼容

v0.2.1 已移除自动文件跟踪，旧文件仍可手动导入。以下仅供核对旧格式。

## 存档与依赖

- LeagueBuddy `main`（[清单](https://github.com/agarena/LeagueBuddy/blob/main/package.json) 1.1.38）使用 Electron 33、React 18、Vite 5，运行依赖包括 axios、ws、Chart.js 和 sherpa-onnx-node。启动前还要构建 Win32 x64 原生模块和第三方代码。读取 JSON 可避开这些构建依赖。
- [桌面端](https://github.com/agarena/LeagueBuddy/blob/main/electron/main.js#L1120-L1124) 将战绩写入用户数据目录的 `db` 子目录。[打包版](https://github.com/agarena/LeagueBuddy/blob/main/electron/user-data.js#L19-L26) 优先使用程序旁的 `userdata\db`，不可写时依次检查 `%LOCALAPPDATA%\LeagueBuddy\db` 和临时目录下的 `LeagueBuddy\db`。
- [同步过程](https://github.com/agarena/LeagueBuddy/blob/main/core/matches/sync.js#L96-L108) 从各模式生成[汇总档](https://github.com/agarena/LeagueBuddy/blob/main/core/matches/store.js) `lol-matches-<清洗后至多16位的PUUID>.json`。选取 `version = 1` 的 UTF-8 JSON，按字符串 `gameId` 关联 `games` 与 `participants`，用正文中的 `puuid` 和 `serverId` 核对身份。`lpSamples` 是胜点样本。排除 `lol-matches-mode-*` 模式档和 `lol-matches-scan-*` 游标，避免重复统计或误读。

## 复用与许可

[Buddy 的第三方声明](https://github.com/agarena/LeagueBuddy/blob/main/THIRD_PARTY_NOTICES.md#L13-L24) 记录了 Akari 固定提交 `def10653d4`。本次另核对 LeagueAkari `dev` 的[参赛者转换](https://github.com/LeagueAkari/LeagueAkari/blob/dev/src/shared/data-adapter/match-history/participants.ts)、[胜负判定](https://github.com/LeagueAkari/LeagueAkari/blob/dev/src/shared/data-adapter/match-history/win-result.ts)和[玩家分析](https://github.com/LeagueAkari/LeagueAkari/blob/dev/src/shared/data-adapter/analysis/player/index.ts)。这些模块可供字段映射和指标计算参考，直接复用前需适配输入。Akari 的支持声明与具体版本实际能访问的接口应分别核对。

[Buddy 自有代码](https://github.com/agarena/LeagueBuddy/blob/main/LICENSE)与 [Akari 代码](https://github.com/LeagueAkari/LeagueAkari/blob/dev/LICENSE) 均采用 MIT。复制代码或实质性部分时保留对应版权声明和许可全文。静态数据、游戏素材及模型按各自条款另审，未从上述两个项目复制原画。v0.1.1 内置的 173 张默认原画来自 [Riot Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon)，版权归 Riot Games 所有，不适用本项目的 MIT 许可。

## v0.2.0 本机接口

开启检测后，仅向 [Riot Live Client Data API](https://developer.riotgames.com/docs/lol#live-client-data-api) 的本机地址 `https://127.0.0.1:2999/liveclientdata/` 请求 `gamestats` 和 `activeplayer`。仅对这两种请求使用 [Riot 公共根证书](https://static.developer.riotgames.com/docs/lol/riotgames.pem)（随包存放于 `assets/riotgames.crt`）。证书验证失败时展示错误，不关闭 TLS 校验。此功能与大厅同步相互独立。

## Windows 国服实测清单（待执行）

先从 WeGame 进入大区主页，直接点击「连接国服大厅」。在失败样例中核对日志的「Windows 提升状态对比」「起始目录类型」和「同安装根目录检查」。任务管理器可在「详细信息」添加「已提升」列，与 `LeagueClientUx.exe` 和 RiftLens 主进程对照。无需提供截图、账号或文件内容。接通后确认首次同步和立即刷新均返回本人战绩，断开后不再刷新。

1. 在未安装其他战绩助手的 Windows x64 电脑启动程序。大厅未启动时尝试连接，应提示未找到大厅。登录后重试。
2. 两个大区各找 10 局可对账的正常结算，核对大区、英雄、胜负和 KDA。记录客户端版本、读取成功率与失败状态。检查最新一局的参团率依据。
3. 最小化应用，打完一局，检查大厅战绩更新后下一次刷新能看到新对局。手动刷新无重复。断开后不再刷新。
4. 测试切号、切区、客户端重启、请求中断开、保存及重启回读，确认不同账号互不覆盖。
5. 单独测试训练模式的本机对局检测。请勿在问题反馈中上传登录凭据、真实玩家标识和原始战绩。
6. 保持大厅操作关闭，分别打开匹配、选人和重连提醒，验证收到对应阶段提示且不抢焦点。确认选人后显示保存的预设，切换英雄时更新。检查关闭提醒、断开和切号后提示消失，未对大厅发起写入。
7. 开启赛后提醒并连续完成两局，确认首次同步不提示，之后的复盘入口与实际最新一局一致。核对自动化设置在重启后保留。
8. 在允许测试的环境中分项验证真实操作。核对接受前停止、补位按实际位置回退、手动操作优先、禁用时跳过队友预选、非本人回合不提交、正常结算回房且不排队。断开再连接和重启均应恢复到只读状态。
9. 在 125% 与 150% 显示缩放下检查窗口和多屏切换。核对 920、1000、1180、1250 像素附近的昵称省略、MVP 标签、装备槽和各指标列。关闭系统动画，再次检查标签静态可读。
10. 比对十人结算，包含本人红方、胜方 MVP 在敌方、长昵称和缺失统计。快速切局、重试、刷新、切号后确认无串局。保存后检查仅保留本人数据，档案中不显示双方名单。
11. 核对 Windows 窗口无默认菜单栏。连接后不展开任何战绩，确认双方阵容开始加载。在战绩卡和计分板分别点击我方及敌方玩家，核对同区战绩、不可查询提示和按 Esc 返回原位置。
12. 分别在选人、游戏中和结算阶段检查「对局」。核对红方本人、隐藏身份、同模式过滤和单局详情。等待玩家战绩时关窗再换号，旧结果不可回填。
