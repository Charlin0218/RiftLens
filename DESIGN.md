# RiftLens 设计规范 · Design System

适用范围：主窗口（`index.html`）、对局小窗（`ongoing.html`）、技能计时窗（`respawn.html`）。
所有共享变量定义在 `src/tokens.css`，三个窗口的入口样式（`src/style.css`、`src/panel.css`、`src/respawn.css`）都通过 `@import './tokens.css'` 引入。
`tests/design-tokens.test.mjs` 会在 `npm test` 中只读检查这些约定。

## 1. 背景层级 Background elevation

| Token | 值 | 用途 |
| --- | --- | --- |
| `--bg-0` | `#0c141e` | 窗口底色、预加载底色 |
| `--bg-1` | `#0e1a26` | 顶栏、侧栏、列表项 |
| `--bg-2` | `#101f2b` | 卡片、面板（`--panel`） |
| `--bg-3` | `#16283a` | 抬起的控件、吸顶表头、滑块轨道 |
| `--rule` | `#263a49` | 边框与分隔线（`--stroke`） |

半透明叠层用 `color-mix(in srgb, var(--bg-N) X%, transparent)`，不要再写带透明度的十六进制色。

## 2. 语义色 Semantic colors

| Token | 值 | 只用于 |
| --- | --- | --- |
| `--mint` | `#56e6c5` | 胜利、激活/选中、焦点环、本人高亮、计时进行中 |
| `--loss` | `#ff8290` | 失败、敌方、死亡 ≥ 8 次、错误提示 |
| `--gold` | `#f5ce82` | 仅 MVP 标识 |
| `--warn` | `#ffb35c` | 待复核/等待状态、计时剩余 ≤ 30 秒 |
| `--ally` | `#5ea8ff` | 图表与时间线中的我方（与敌方 `--loss` 对比），避免与胜负色混淆 |
| `--text` | `#e7f1f7` | 主文字 |
| `--dim` | `#a8bccb` | 次要文字、标签、未开始的计时 |

规则：
- 双队对比（数据对比条、详尽表格、时间线曲线）使用 `--ally` 对 `--loss`；`--mint` 保留给本人/胜利语义。
- 死亡数默认使用正文色，只有 ≥ 8 次才用 `--loss` 高亮。
- 新增颜色优先引用 token 或 `color-mix()` 派生，不新增近似的红/金/薄荷硬编码色。

## 3. 字体 Typography

| 层级 | 字号 | 说明 |
| --- | --- | --- |
| 页面标题 | 20px | 页面级 `h1`（如「玩家查询」） |
| 重点结论 | 16px | 个人复盘「复盘重点」的本局 vs 近期均值，数字 `font-weight: 700` |
| 正文 | 14px | 主窗口基础字号；指标主数值 14px/600 |
| 辅助 | 12px | 最小字号，标签、占比、徽章；不再使用 11px |
| KDA | 18px | 战绩行 KDA 主数字 |

KDA、计时读数和对比数字使用等宽数字（`font-variant-numeric: tabular-nums`），计时窗读数使用等宽字体。

## 4. 间距、圆角与页宽 Spacing, radii, widths

- 4px 间距网格：`--space-1: 4px`、`--space-2: 8px`、`--space-3: 12px`、`--space-4: 16px`、`--space-6: 24px`。
- 圆角四档：`--radius-xs: 4px`（小控件）、`--radius-sm: 6px`（按钮、输入框）、`--radius-md: 10px`（卡片）、`--radius-lg: 14px`（大面板）。胶囊用 `999px`，圆形用 `50%`。
- 页宽两档：`--page-max-wide: 1460px`（战绩中心、玩家查询）、`--page-max-narrow: 1160px`（数据总览、连接与同步）。

## 5. 三窗口布局与响应式 Layout

主窗口：
- 视口 ≤ 1119px：左侧导航收窄为 64px，显示单行短标签（完整名称保留在 `title` / `aria-label`）。
- 视口 ≤ 1119px 且高度 ≤ 490px：导航收为纯图标。
- 150% 缩放（约 613px 宽）：战绩行隐藏队伍占比，保留参团/经济/伤害/承伤；详尽表格与玩家标签栏横向滚动，并在右侧上层显示渐隐提示（`pointer-events: none`，滚到末端自动消失）。

对局小窗：
- 默认约 460px；≤ 360px 时近三局胜负块收为 3 个圆点。
- 胜率与「N 局」同行显示；样本 < 5 局时胜率降低饱和度（`color-mix(in srgb, var(--mint) 28%, var(--dim))`）。

技能计时窗：
- 默认约 370px，最窄 304px；本人阵亡时顶部显示大号复活倒计时。
- 技能计时三态：未开始 `--dim`、计时中 `--mint`、≤ 30 秒 `--warn`。

两个小窗的置顶徽章 `.pin-state` 在 `src/tokens.css` 中统一定义，样式保持一致。

## 6. 交互 Interaction

- 焦点环统一为 `2px solid var(--mint)`。
- 禁用按钮使用 `cursor: not-allowed`；只有显式忙碌状态（`aria-busy='true'` 或 `.is-busy`）使用 `cursor: progress`。
- 可点击的阵容头像在悬停/聚焦时显示淡薄荷描边。
