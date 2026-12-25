# RiftLens 与 LeagueAkari 的差距清单

对照基线是 LeagueAkari `47fe03d`。上游模块路径以该提交为准，RiftLens 状态以当前分支和离线测试为准。

## 已覆盖的主要能力

| 上游能力 | RiftLens 对应实现 | 状态 |
| --- | --- | --- |
| ongoing-game 阵容与近期战绩 | `desktop/players.cts`、`desktop/player-workspace.cts`、`src/Ongoing.tsx` | 已覆盖 |
| match-history 详情与时间线 | `desktop/history.cts`、`desktop/timeline.cts`、`desktop/boxscore.cts` | 已覆盖 |
| participant、identity、队伍和胜负适配 | `desktop/lobby.cts`、`src/teamStats.ts`、`src/rosterSummary.ts` | 已覆盖 |
| auto-select、auto-gameflow | `desktop/decisions.cts`、`desktop/execute.cts`、`desktop/queue-flow.cts` | 已覆盖，写入前复核更严格 |
| auto-champ-config | `desktop/champion-config.cts`、`src/HeroPresets.tsx` | 已覆盖，符文与技能分开复核 |
| 窗口管理与托盘 | `desktop/window-host.cts`、`desktop/ongoing-window.cts`、`desktop/tray-host.cts` | 已覆盖主窗与对局小窗 |
| 本地玩家标记 | `desktop/player-tags.cts`、`src/PlayerMark.tsx` | 已覆盖，使用独立 SQLite |
| 工具集读取 | `desktop/toolkit.cts`、`desktop/friend-tools.cts`、`desktop/champion-info.cts` | 已覆盖只读流程 |
| 高级筛选和预设 | `src/historyFilters.ts`、`src/AdvancedFilters.tsx` | 已覆盖扁平规则范围 |

## 仍存在的差距

| 优先级 | LeagueAkari 能力 | RiftLens 当前状态 | 补齐计划 |
| --- | --- | --- | --- |
| P1 | `respawn-timer` 和 CD Timer 窗口 | 已加入 `playerlist` 复活计时读取和对局页提示，尚未独立成 CD Timer 窗口 | 后续评估独立小窗和设置开关 |
| P1 | `in-game-send` | 没有局内消息模板、发送队列和确认链路 | 需要单独设计权限、频率限制、撤销和实机验证，暂缓写入 |
| P1 | `auto-reply` | 没有自动回复和聊天监听 | 需要明确消息来源、隐私范围和默认关闭策略，暂缓接入 |
| P1 | `sgp`、Riot、OP.GG 多数据源 | 只使用 Hasagi/LCU 同区连接，不做跨区查询 | 腾讯服和跨区授权未证实，保留状态提示，不伪造跨区结果 |
| P1 | 奖励领取写入 | `reward-tools.cts` 只读展示，`canSubmit` 恒为 false | 只有确认免费、库存不扣减、回执可核实后才考虑写入 |
| P1 | 录像下载与播放 | 可读取版本和状态，实际下载/观看回执仍按未核实处理 | 需要真实客户端状态机和回执归因，暂不宣称完成 |
| P1 | Live Client `playerlist`、`eventdata`、`allgamedata` | 只读 `gamestats` 和 `activeplayer` | 先补 `playerlist` 复活计时，其他数据等字段契约确定 |
| P2 | 四窗口结构 | 当前主窗口和对局小窗，缺少独立 secondary 与 CD Timer 入口 | 复活计时接入稳定后再新增独立窗口，遵守独立 preload 和生命周期测试 |
| P2 | `saved-player` 持久化目录 | 玩家标记覆盖备注、标签、收藏和相遇，缺少完整的保存玩家目录、排序和迁移 | 与现有标记库合并评估，避免两套身份索引 |
| P2 | `champion-data` 来源切换 | 英雄资料和本地图标可用，缺少 Fandom、GTIMG 等来源切换 | 先定义来源白名单、缓存键和失效规则 |
| P2 | `statistics` 深度分析 | 已有 KDA、MVP、队伍贡献和常用英雄，缺少 Akari 的完整长期统计维度 | 以同区同源样本为前提逐项增加，避免跨玩家样本污染 |
| P2 | `config-migrate` 历史迁移 | 有版本校验、导入导出和原子备份，缺少上游多版本迁移脚本 | 先收集真实旧格式样本，再加入可回滚迁移 |
| P2 | `self-update` 和远程配置 | 未接入自动更新、远程开关和发布检查 | 需要签名、渠道和回滚策略，当前发布以手工包为准 |
| P2 | `feature-gating` 和开发调试窗口 | 没有远程 feature gate 和专用调试面板 | 生产默认关闭，先完善诊断导出和本地测试开关 |
| P2 | 结构化日志 | 有诊断导出和脱敏报告，没有 Winston 分级日志、轮转和按平台目录策略 | 先统一日志事件和敏感字段过滤，再接文件轮转 |
| P2 | i18n、主题和 UI 组件体系 | 当前 React/CSS 以中文界面为主，没有 Vue/Pinia/Naive UI/四主题体系 | 保留 React 架构，先补可访问性和关键文案，不直接复制上游 UI 运行时 |
| P2 | 版本发布工程 | 已生成 Windows 便携包，未签名、未在 Windows 实机运行 | 后续补代码签名、Windows 烟测和升级路径 |

## 本批补齐范围

本批已补齐 P1 中无需写入大厅的复活计时读取。实现内容包括以下部分。

- 复用现有本机 Live Client Data 证书连接
- 读取 `playerlist` 并按当前本人 Riot ID 或召唤师名精确匹配
- 区分存活、死亡、空数据、超时、证书失败和不可用
- 复活计时仅用于展示，不触发任何大厅或游戏写入
- 加入边界测试和对局页集成测试

局内消息、自动回复、奖励领取、录像下载和跨区数据源继续保持关闭，直到接口归因和实机回执有独立证据。
