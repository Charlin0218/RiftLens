# RiftLens · 灵视

Windows x64 个人战绩与赛后复盘工具。v0.2.1 可直接读取本机已登录的英雄联盟大厅，无需安装 LeagueBuddy 或 Akari。默认离线，只有点击连接后才读取大厅。国服真实返回格式已用公开样本核对，Windows 实机连接仍待验证。

对局卡片按英雄 ID 切换默认原画。173 张图片打包在本机，无需联网。缺图或未知英雄时显示峡谷插画。

## 第一次使用

1. 在 Windows 打开便携版 `RiftLens 0.2.1.exe`。该测试包未签名。进入后先显示 12 局演示数据，演示记录不能写入个人档案。
2. 在同一 Windows 用户下启动国服，登录目标大区，等大厅加载完成。打开 RiftLens 的「连接与同步」，点击「连接国服大厅」。
3. 出现大区代码和有效局数后，点击「查看复盘」。默认请求最近 20 局，过滤重开、中止、身份不符和缺少必要字段的记录。若客户端拒绝访问或证书校验失败，不会继续同步。
4. 可按英雄、胜负、模式筛选。展开「个人结算」查看金币和伤害，展开「查看依据」比较之前最多 20 局同英雄同队列数据。数据缺失显示横线。
5. 默认只在内存查看。点击「保存到本机」停止同步并合并历史记录，重启后从「本地档案」打开或删除。旧版档案无需迁移。

## 连接与同步

- **国服大厅**。每 60 秒刷新一次，也可手动刷新。先后核对当前登录身份，大区或账号变更后需重新连接。断开时保留上次结果，切换用户前可从「本地档案」清除当前视图。退出后自动断开。
- **本机对局**。单独点击「开启对局检测」，约每 5 秒读取实际对局状态。大厅和选人阶段可能显示等待。
- **缺失指标**。大厅摘要可能只有本人数据。仅对最新一局尝试补充完整结算。缺少完整队伍数据或总击杀为零时不估算参团率。
- **离线兼容**。右上角「导入战绩」仍可一次性读取旧版 v1 汇总 JSON（UTF-8，最大 50 MB，最多 100 局）。不再自动跟踪文件。切换数据源后停止大厅同步。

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
| `npm run dev` | 浏览器预览，无法连接大厅、SQLite 或模型服务 |
| `npm start` | 构建并启动 Electron |
| `npm test` | 类型检查、统计、SQLite、对局状态及大厅解析测试 |
| `npm run test:desktop` | 生产构建及 Electron 集成测试，使用临时目录与本地模拟模型 |
| `npm run win` | 依次执行以上两组测试，成功后生成 Windows x64 便携版到 `release/v0.2.1` |

Windows 工作流见 [.github/workflows/windows.yml](.github/workflows/windows.yml)。实机验收需另按 [UPSTREAM.md](UPSTREAM.md) 核对两个国服大区。请勿在 Issue 中附加真实用户数据。

## 来源与许可

项目原创代码采用 [MIT](LICENSE)。项目独立实现 Buddy 存档适配，参考 Akari 的数据组织方式，本版未并入两个上游的源码。中文英雄名称来自 [Riot Data Dragon 16.24.1](https://ddragon.leagueoflegends.com/cdn/16.24.1/data/zh_CN/champion.json)，未知英雄按 ID 展示。默认原画来自 [Riot Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon)，版权归 Riot Games 所有，不适用本项目的 MIT 许可。游戏数据及第三方依赖适用各自的权利与条款。

RiftLens is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
