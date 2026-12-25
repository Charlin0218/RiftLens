# AGENTS.md — RiftLens

RiftLens 是基于 Electron、React、TypeScript 和 Vite 的英雄联盟客户端伴侣工具。本文同步 LeagueAkari 的工程治理原则，并按 RiftLens 的实际架构进行适配。

## 参考来源

- 上游规范：[LeagueAkari AGENTS.md](https://github.com/LeagueAkari/LeagueAkari/blob/dev/AGENTS.md)
- 功能对照版本：LeagueAkari `47fe03d`
- RiftLens 主进程使用 `desktop/*.cts`
- RiftLens 渲染端使用 `src/*.tsx`、`src/*.ts` 和 CSS
- 项目包管理使用 npm，测试运行 Node test、Vite 和 Electron

## 工作流

- 涉及主进程、渲染端、IPC、窗口或数据源架构时，先阅读相关技能和本文件，并在工作更新中说明采用的规范。
- 涉及 LCU、Hasagi、SGP、区服选择、腾讯跨区、令牌或数据源互操作时，先核对当前数据源契约和 `UPSTREAM.md`，不得凭记忆推断实时接口。
- 涉及 Electron 窗口或 preload 时，优先检查 `desktop/window-host.cts`、`desktop/ongoing-window.cts`、`desktop/preload.cts` 和 `desktop/ongoing-preload.cts` 的实际契约。
- 只读审查、合成夹具和隔离副本优先于真实客户端。未经用户明确授权，不访问账号凭据、不发起真实大厅写入、不上传数据。
- 运行命令前说明预期结果和风险。失败测试必须修复或明确升级处理，不得绕过测试。

## 提交规范

- 提交前只格式化本次改动文件，避免无关重排。
- 使用带作用域的 Conventional Commits，例如 `feat(player-history): isolate stale pages`。
- 提交前运行 `git diff --check`。
- 一次提交尽量保持单一职责。跨越多个功能时拆分提交。
- 不使用 `--no-verify`、强制推送或覆盖其他人的未提交改动。

## 目录结构

```text
/
├── desktop/                 # Electron 主进程、preload、数据适配和 IPC 入口
├── src/                     # React 渲染端、业务纯函数、样式和类型测试
├── tests/                   # Node 模拟测试、Electron 黑盒测试和离线验收脚本
├── assets/                  # 证书和本地资源
├── public/                  # Vite 静态资源
├── scripts/                 # 构建辅助脚本
├── dist/                    # Vite 构建产物，禁止手工编辑
├── desktop-build/           # 桌面 TypeScript 构建产物，禁止手工编辑
├── UPSTREAM.md              # LeagueAkari 参考记录
├── PARITY.md               # 逐项差距和验收范围
├── package.json             # npm 脚本和 Electron Builder 配置
└── tsconfig*.json           # Web 与桌面端 TypeScript 配置
```

## 文件组织

- 小型、自包含的纯函数可以保留单文件。
- 一个功能出现多个辅助文件、类型、样式或测试时，优先建立功能目录，使用 `index.ts` 暴露公共契约。
- 当前已有的扁平 `src/*.tsx` 和 `desktop/*.cts` 不做无关迁移。新增功能遵循上述规则，迁移旧功能需要单独提交和回归证据。
- 通用类型、身份映射、区服校验和结果状态放在共享领域模块中，避免在视图和 IPC 处理器中复制业务逻辑。
- `dist/` 和 `desktop-build/` 由构建生成，不直接修改或提交。

## RiftLens 分层

### 主进程

`desktop/` 负责连接、身份复核、区服和局号隔离、请求取消、缓存、SQLite、本地配置、窗口生命周期和写入安全控制。

- `desktop/main.cts` 负责主进程组装和 IPC 注册。
- `desktop/hasagi.cts` 负责 Hasagi 客户端适配和请求状态映射。
- `desktop/lobby.cts`、`desktop/players.cts`、`desktop/player-workspace.cts` 负责大厅、阵容和玩家工作区。
- `desktop/history.cts`、`desktop/timeline.cts`、`desktop/boxscore.cts` 负责战绩、时间线和计分板数据适配。
- `desktop/session-operations.cts`、`desktop/queue-flow.cts`、`desktop/champion-config.cts` 负责自动操作计划和写入前后复核。
- `desktop/preload.cts` 和 `desktop/ongoing-preload.cts` 只暴露白名单函数和退订函数，禁止通用 IPC、任意路径、原始载荷和凭据透传。

### 渲染端

`src/` 使用 React hooks 和组件组合。`src/main.tsx` 负责主界面状态接入，`src/Ongoing.tsx` 负责对局小窗，`src/Navigation.tsx` 管理页签，`src/MatchCenter.tsx`、`src/PlayersPage.tsx`、`src/PlayerHistory.tsx` 和 `src/SettingsPage.tsx` 分别承载主要页面。

- 业务计算优先放在纯函数模块，例如 `historyFilters.ts`、`rosterSummary.ts`、`teamStats.ts` 和 `timelineView.ts`。
- 视图层只负责展示、焦点和交互，不直接读取数据库，不推断身份，不拼接原始客户端 URL。
- 组件切换玩家、账号、大区、局号或来源时必须清理旧数据，并在异步结果进入缓存前复核请求代次。

### 窗口

当前有主窗口和对局小窗。新增窗口必须同步处理窗口创建、尺寸恢复、显示器变化、preload 白名单、关闭退订、切账号清理和迟到回调。窗口隐藏不能自动同意、续期或重新授权，显式退出必须停止操作后再销毁窗口。

## 数据和安全边界

- 同时使用账号、大区、目标玩家、局号、来源和请求代次构建缓存键，禁止跨账号、跨区和跨局复用。
- 仅在身份唯一、同区公开、权限明确且当前连接仍有效时注册短期键。
- `401`、`403` 和明确身份失效需要进入会话级停止逻辑。普通单资源拒绝只停止对应资源任务。
- 断线、撤权、手动接管、切局、换区、换号和未知回执会阻止后续写入。
- 自动操作默认关闭。写入必须经过授权、阶段、账号、本人、英雄、位置、队列和局号复核，并在写后回读。
- HTTP 成功、空响应、回大厅或普通状态变化不能单独证明取消或写入归因。
- 未知数据返回不可用、未核实或受限状态，不能补成零胜率、零伤害或成功。
- 渲染端不接收 PUUID、原始响应、凭据、连接标识或任意 URL。日志和诊断输出必须脱敏。

## IPC 约定

- 主进程通过 `ipcMain.handle` 注册白名单处理器，渲染端通过 preload 暴露的函数调用。
- IPC 方法名使用 `领域:动作` 形式，例如 `players:page`、`lobby:timeline` 和 `tags:save`。
- 事件订阅必须返回退订函数，窗口关闭、切换账号和停止任务时主动退订。
- IPC 处理器只做参数校验、权限和生命周期编排，数据转换放在 desktop 领域模块，视图状态放在 React 端。
- 每个 await 之后重新核对账号、大区、局号、请求代次、窗口和授权状态。

## 新增主进程功能

1. 先定义纯数据契约和失败状态。
2. 在 `desktop/` 中实现读取、校验、转换和生命周期控制。
3. 在 `desktop/main.cts` 注册最小 IPC 入口。
4. 在 `desktop/preload.cts` 增加最小白名单函数和退订函数。
5. 在 `src/` 接入视图前先补主进程模拟测试。
6. 对涉及窗口、preload 或打包的功能补 Electron 黑盒测试。

## 新增渲染功能

- 先确认主进程已有公开契约，不在渲染端猜测 LCU 字段。
- 用现有 React 组件和 CSS 变量保持视觉一致。
- 交互控件必须有键盘焦点、Esc 返回和明确的禁用状态。
- 列表筛选切换时清理失效选项或显示清晰的零结果状态。
- 长昵称、窄窗口、缩放、浮层边角和滚动区域必须在 920×660 与 1250×830 验证。

## 新增窗口

- 先在 `desktop/window-host.cts` 或相应窗口模块定义生命周期和尺寸契约。
- 使用独立 preload，不复用主窗口的通用暴露对象。
- 在 `desktop/main.cts` 注册一次应用级 IPC，关闭单个窗口只退订该窗口。
- 切账号、切区、切局或断线时先清理快照、请求和定时器。
- 用 Electron 集成测试验证重复打开、关闭、重载、迟到响应、显示器变化和退出。

## 开发命令

```bash
npm run dev
npm run check
npm run build
npm test
npm run test:desktop
npm run win
```

## 测试原则

- 测试应表达用户可见行为、业务不变量、持久化或协议契约、关键跨层流程。
- 纯函数使用边界和代表性表驱动用例，避免无意义的全组合矩阵。
- 不通过读取源码字符串、CSS 类名、函数名或导入顺序来测试实现细节。
- 模拟测试只证明模拟编排。窗口、preload、原生模块、打包和视觉行为使用 Electron、CDP 或打包产物验证。
- 每次发布至少运行 `npm run check`、`npm test`、`npm run test:desktop`，并记录模拟数据、跳过项和实机未验证范围。
- 测试失败时先修复根因，再更新断言。禁止为了通过测试降低安全边界。

## 参考与限制

LeagueAkari 的上游规范、代码结构和适配器可以作为实现参考。RiftLens 保留现有连接和 React 架构，不直接引入 LeagueAkari 的 Vue、Pinia、Naive UI、Yarn 或 Shard 运行时。腾讯服、真实大厅写入、Windows 原生菜单和代码签名需要独立实机验证。
