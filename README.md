# RiftLens · 灵视

Windows x64 的个人战绩与赛后复盘工具。v0.2.0 可离线运行，无需登录或模型密钥。可选开启本机对局检测、跟踪 LeagueBuddy 汇总档。国服实机、真实存档和真实模型质量待验证。

对局卡片按英雄 ID 切换默认原画。173 张图片打包在本机，无需联网。缺图或未知英雄时显示峡谷插画。

## 第一次使用

1. 在 Windows 打开便携版 `RiftLens 0.2.0.exe`。该测试包未签名。进入后先显示 12 局演示数据，演示记录不能写入个人档案。
2. 如已使用 LeagueBuddy，完成战绩同步后，在用户数据目录的 `db` 文件夹找到 `lol-matches-*.json` 汇总档并复制。不要选择文件名含 `-mode-` 或 `-scan-` 的辅助文件。具体位置见 [上游核对记录](UPSTREAM.md)。
3. 点击「导入战绩」，选择文件副本。支持 v1 结构的 UTF-8 JSON，最大 50 MB。只读取本人有效对局，按开局时间取最近 100 局。重开、中止、重复身份、胜负矛盾或缺少必要字段的对局会跳过。
4. 从「数据总览」查看英雄表现，点击「查看对局」进入该英雄的战绩列表。「查看依据」展示本局之前最多 20 场同英雄同队列记录。缺值不算作零，无有效分母时显示横线。
5. 导入默认仅在内存使用。需要保留时选择「保存到本机」。重启后从「本地档案」打开或删除。缺少大区信息时仅能临时查看；文件无法解析时保留原列表。

## 连接与同步

在桌面版打开「连接与同步」。两个开关相互独立，默认关闭，退出后不保留关联。

- **本机对局**。点击「开启对局检测」，约每 5 秒读取本机游戏状态。进入对局后可查看模式、时间及接口提供的本人名称和等级。大厅和选人阶段可能显示「等待对局开始」。此功能不登录账号，不查询历史战绩，也不会根据昵称切换档案。
- **战绩同步**。点击「关联汇总档」，选择 LeagueBuddy 正在更新的原始汇总档。每 10 秒检查一次变动，也可「立即刷新」。文件更新后点「查看复盘」，战绩列表可按队列筛选，展开「个人结算」可查看等级、金币、视野和伤害。缺失数据以横线表示。
- **停止与恢复**。文件损坏或暂时不可用时保留上次结果并重试。检测到大区或账号不匹配时自动解除关联。点「解除关联」、切换数据源或保存当前快照，也会停止跟踪。自动刷新只更新内存，重启后需重新选择文件。

## 数据与 AI 教练

- SQLite 文件位于 Electron 用户数据目录下的 `history.sqlite`，按大区和本人标识的 SHA-256 摘要区分档案。相同档案与对局 ID 再次保存会更新记录，只保留最近 100 局。库中保存个人对局字段和档案摘要，不保存原始 PUUID、其他玩家资料或密钥。数据库未加密，切勿公开存档或数据库。
- 每分钟补刀按补刀数除以对局分钟数计算。平均参团率和每分钟补刀按有效场次取算术平均。整体 KDA 为总击杀加总助攻除以总死亡。
- 离线建议来自本地规则。模型只按优先级选择一至两个已有建议，不编写团战经过或败因。展开「AI 教练」后，输入兼容 Chat Completions 的本地接口地址和模型名，默认使用 `http://127.0.0.1:11434/v1/chat/completions`。本软件不含模型权重。
- 也可自行选择 HTTPS 远程服务，可能产生费用。点击发送后才会向指定服务提交模型名、提示词和所示指标。密钥仅用于当次服务请求，不写入档案。超时 30 秒或模型输出无效时保留离线报告。切换页面或对局会清除当前模型表单和结果，已经发出的请求可能仍由服务处理。

## 开发与验收

Node.js 24、npm 11。首次安装、获取 Electron 二进制和构建工具需要联网。桌面测试需要可用的图形桌面。

| 命令 | 用途 |
| --- | --- |
| `npm ci` | 安装锁定依赖 |
| `npm run dev` | 浏览器预览，无法使用 SQLite 和模型服务 |
| `npm start` | 构建并启动 Electron |
| `npm test` | 类型检查、统计、SQLite、对局状态及文件读取测试 |
| `npm run test:desktop` | 生产构建及 Electron 集成测试，使用临时目录与本地模拟模型 |
| `npm run win` | 依次执行以上两组测试，成功后生成 Windows x64 便携版到 `release/v0.2.0` |

Windows 工作流见 [.github/workflows/windows.yml](.github/workflows/windows.yml)。实机验收需另按 [UPSTREAM.md](UPSTREAM.md) 核对两个国服大区。请勿在 Issue 中附加真实用户数据。

## 来源与许可

项目原创代码采用 [MIT](LICENSE)。项目独立实现 Buddy 存档适配，参考 Akari 的数据组织方式，本版未并入两个上游的源码。中文英雄名称来自 [Riot Data Dragon 16.24.1](https://ddragon.leagueoflegends.com/cdn/16.24.1/data/zh_CN/champion.json)，未知英雄按 ID 展示。默认原画来自 [Riot Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon)，版权归 Riot Games 所有，不适用本项目的 MIT 许可。游戏数据及第三方依赖适用各自的权利与条款。

RiftLens is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
