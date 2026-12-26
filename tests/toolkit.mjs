import assert from 'node:assert/strict'
import { join } from 'node:path'

import { history, profile } from './lobby.fixture.mjs'
import { fullGame } from './rosters.mjs'

export async function verifyToolkit(page, app) {
  const games = [fullGame(24, 103), fullGame(23, 157)].map((game) => ({
    ...game,
    gameVersion: '16.24.1.2',
    gameType: 'MATCHED_GAME',
  }))
  await app.evaluate(
    ({ app, dialog }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      const test = {
        answers: [0, 1, 1, 1, 1, 1],
        writes: [],
        checks: [],
        calls: 0,
        background: 103001,
        heroes: [],
        replayStatus: 'download',
        downloads: ['download', 'watch'],
        playingId: null,
        replayReads: 0,
        isChanged: false,
      }
      app.testTools = test
      dialog.showMessageBox = async (_window, prompt) => {
        test.checks.push([prompt.defaultId, prompt.cancelId, prompt.message])
        return { response: test.answers.shift() }
      }
      HasagiClient.prototype.connect = async () => {}
      const friend = {
        puuid: 'test-ally-6',
        gameName: '微风',
        tagLine: '21',
        platformId: 'HN10',
        privacy: 'PUBLIC',
        availability: 'chat',
        groupName: '周末开黑',
      }
      HasagiClient.prototype.request = async ({ method, url, data }) => {
        if (method !== 'get') {
          test.writes.push(url)
          if (url.endsWith('/23/create')) test.replayStatus = 'download'
          if (url.endsWith('/23/download'))
            test.replayStatus = test.downloads.shift()
          if (url.endsWith('/23/watch')) test.playingId = 23
          if (url.endsWith('/summoner-profile')) test.background = data.value
          return
        }
        if (url.endsWith('/current-summoner'))
          return test.isChanged
            ? { ...sample.profile, puuid: 'second-owner' }
            : sample.profile
        if (url.includes('/matches?')) {
          if (url.includes('test-ally-6')) {
            test.calls++
            return { platformId: 'HN10', games: { games: [sample.games[0]] } }
          }
          return sample.history
        }
        if (url.includes('/games/'))
          return sample.games.find((game) => url.endsWith('/' + game.gameId))
        if (url.includes('/metadata/')) {
          test.replayReads++
          if (!test.replayStatus) return null
          return {
            gameId: Number(url.split('/').at(-1)),
            state: test.replayStatus,
          }
        }
        if (url === '/lol-gameflow/v1/session')
          return {
            phase: test.playingId ? 'WatchInProgress' : 'None',
            gameData: { gameId: test.playingId },
            gameClient: { running: !!test.playingId },
          }
        if (url.endsWith('/configuration'))
          return {
            gameVersion: '16.24.1.2',
            minServerVersion: '16.9',
            isLoggedIn: true,
            isReplaysEnabled: true,
            isReplaysForMatchHistoryEnabled: true,
            isPlayingGame: false,
            isPlayingReplay: !!test.playingId,
            isPatching: false,
            isInTournament: false,
          }
        if (url.includes('/assets/v1/champions/')) {
          const championId = Number(url.split('/').at(-1).split('.')[0])
          test.heroes.push(championId)
          if (
            championId === 157 &&
            test.heroes.filter((id) => id === 157).length === 1
          )
            return null
          if (championId === 103)
            return {
              id: 103,
              name: '阿狸',
              title: '九尾妖狐',
              roles: ['mage', 'assassin'],
              shortBio: '英雄图鉴演示资料',
              passive: {
                name: '摄魂夺魄',
                description: '通过击败敌人回复生命值。',
              },
              spells: ['欺诈宝珠', '妖异狐火', '魅惑妖术', '灵魄突袭'].map(
                (name, index) => ({
                  name,
                  spellKey: 'qwer'[index],
                  description: [
                    '放出并收回宝珠。',
                    '释放狐火并获得移速。',
                    '魅惑命中的英雄。',
                    '向前冲刺。',
                  ][index],
                }),
              ),
              skins: [
                { id: 103000, name: '经典 阿狸' },
                { id: 103001, name: '高丽风情 阿狸' },
              ],
            }
          return { id: championId, name: '亚索', title: '疾风剑豪' }
        }
        if (url.endsWith('/friends'))
          return [
            friend,
            {
              ...friend,
              puuid: 'test-held',
              gameName: '不展示受限玩家',
              isHidden: true,
            },
          ]
        if (url.endsWith('/summoner-profile'))
          return { backgroundSkinId: test.background }
        if (url.endsWith('/skins-minimal'))
          return ['高丽风情 阿狸', '暗影妖狐 阿狸', '长者之森 阿狸'].map(
            (name, index) => ({
              id: 103001 + index,
              championId: 103,
              name,
              isBase: false,
              disabled: false,
              ownership: { owned: true, rental: { rented: false } },
            }),
          )
        if (url.endsWith('/player-loot-map'))
          return {
            first: {
              localizedName: '蓝色精萃',
              type: '材料',
              count: 1500,
              redeemableStatus: 'NOT_REDEEMABLE',
            },
            second: {
              localizedName: '英雄碎片',
              type: '碎片',
              count: 1,
              redeemableStatus: 'REDEEMABLE',
            },
          }
        if (url.includes('/grants?'))
          return [
            {
              info: {
                id: 'sample-grant',
                status: 'PENDING_SELECTION',
                rewardGroupId: 'sample-group',
                selectedIds: [],
              },
              rewardGroup: {
                id: 'sample-group',
                localizations: { title: '召唤师礼盒' },
                active: true,
                rewardStrategy: 'SELECTION',
                selectionStrategyConfig: {
                  minSelectionsAllowed: 1,
                  maxSelectionsAllowed: 1,
                },
                rewards: [
                  {
                    id: 'first',
                    localizations: { title: '英雄碎片' },
                    quantity: 2,
                  },
                  {
                    id: 'second',
                    localizations: { title: '蓝色精萃' },
                    quantity: 500,
                  },
                ],
              },
            },
          ]
        if (url.endsWith('/missions'))
          return [
            {
              id: 'sample-mission',
              title: '每周挑战',
              status: 'SELECT_REWARDS',
              endTime: 1700000000000,
              rewards: [
                {
                  rewardGroup: 'group',
                  description: '表情',
                  rewardGroupSelected: false,
                },
              ],
            },
          ]
        if (url.includes('/summoners/puuid/'))
          return { ...friend, summonerLevel: 100 }
        if (url.includes('champion-mastery')) return []
        if (url.includes('/ranked-stats/')) return { queues: [] }
        throw new Error('测试中未配置的工具读取')
      }
    },
    { games, profile, history: history(games) },
  )
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const snapshot = async (name) => {
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    )
    if (process.env.RIFTLENS_TOOLS)
      await page.screenshot({
        path: join(process.env.RIFTLENS_TOOLS, name + '.png'),
      })
  }
  const record = () => app.evaluate(({ app }) => app.testTools)
  await page.setViewportSize({ width: 920, height: 660 })
  await click('工具集')
  await click('前往连接')
  await click('连接国服大厅')
  await page.locator('header .connected').waitFor()
  await click('战绩中心')
  await page.locator('.match-row').nth(1).click()
  await click('查看本局录像')
  await page.locator('.replay-info').getByText('#23', { exact: true }).waitFor()
  await click('下载录像')
  await page.getByText('已取消', { exact: true }).waitFor()
  assert.equal((await record()).writes.length, 0)
  await click('下载录像')
  await page.getByText(/已向大厅提交请求/).waitFor()
  await page.getByText('可申请下载', { exact: true }).waitFor()
  await snapshot('录像')
  await app.evaluate(({ app }) => {
    app.testTools.replayStatus = null
  })
  await click('刷新状态')
  await click('创建录像索引')
  await page.getByText('可申请下载', { exact: true }).waitFor()
  await page.getByText(/查到本局录像索引/).waitFor()
  await click('下载录像')
  await page.getByText('录像已下载', { exact: true }).waitFor()
  await page.getByText(/本局录像下载完成/).waitFor()
  await page.clock.install()
  const playing = page.getByText(/正在播放本局录像/)
  await click('播放录像')
  await playing.waitFor()
  await click('刷新状态')
  await page.getByText(/客户端版本.*16\.24/).waitFor()
  assert.equal(await playing.count(), 1)
  assert.equal(await page.getByRole('button', { name: '播放录像' }).count(), 0)
  await snapshot('录像播放-920')
  await page.setViewportSize({ width: 1250, height: 830 })
  await snapshot('录像播放-1250')
  await page.setViewportSize({ width: 920, height: 660 })
  await app.evaluate(({ app }) => {
    app.testTools.playingId = 24
  })
  await page.clock.fastForward(4000)
  await page.getByText(/无法核对所选数据/).waitFor()
  assert.equal(await playing.count(), 0)
  await app.evaluate(({ app }) => {
    app.testTools.playingId = 23
  })
  await click('刷新状态')
  await playing.waitFor()
  await app.evaluate(({ app }) => {
    app.testTools.playingId = null
  })
  await page.clock.fastForward(4000)
  await page.getByRole('button', { name: '播放录像' }).waitFor()
  assert.equal(await playing.count(), 0)
  const stopped = await record()
  await page.clock.fastForward(8000)
  assert.equal((await record()).replayReads, stopped.replayReads)
  await app.evaluate(({ app }) => {
    app.testTools.playingId = 23
  })
  await click('刷新状态')
  await playing.waitFor()
  const matches = page.getByLabel('选择录像对局')
  await matches.getByRole('button', { name: /阿狸/ }).click()
  await page.getByText(/无法核对所选数据/).waitFor()
  assert.equal(await playing.count(), 0)
  await matches.getByRole('button', { name: /亚索/ }).click()
  await playing.waitFor()
  await click('战利品与奖励')
  await page.getByText('蓝色精萃').waitFor()
  const closed = await record()
  await page.clock.fastForward(8000)
  assert.equal((await record()).replayReads, closed.replayReads)
  await page.getByLabel('仅看可兑换').check()
  assert.equal(await page.getByText('蓝色精萃').count(), 0)
  await page.getByText('英雄碎片', { exact: true }).waitFor()
  await snapshot('战利品')
  await click('待选奖励明细')
  const rewards = page.locator('.reward-groups')
  await rewards.getByText('召唤师礼盒').waitFor()
  assert.equal(await rewards.locator('article').count(), 2)
  assert.equal(await rewards.getByText('可选', { exact: true }).count(), 2)
  assert.match(await rewards.innerText(), /任务已结束/)
  assert.match(await rewards.innerText(), /数量未知/)
  assert.doesNotMatch(
    await rewards.innerText(),
    /sample-grant|sample-mission|sample-group/,
  )
  assert.equal(await rewards.locator('button').count(), 0)
  await snapshot('待选奖励')
  await click('生涯背景')
  const writesBefore = (await record()).writes
  const names = page.getByLabel('皮肤名称清单')
  const comparison = page.getByRole('list', { name: '清单对照结果' })
  await page.getByText('对照皮肤清单', { exact: true }).click()
  await names.fill('高丽风情 阿狸\n高丽风情   阿狸\n未收录皮肤')
  await page.getByText('已确认 1 项 · 待核对 1 项').waitFor()
  assert.equal(await comparison.getByRole('listitem').count(), 2)
  await page.getByLabel('对照结果筛选').selectOption('unknown')
  assert.equal(await comparison.getByRole('listitem').count(), 1)
  assert.match(await comparison.innerText(), /未收录皮肤.*未匹配/s)
  await page.getByLabel('对照结果筛选').selectOption('owned')
  assert.match(await comparison.innerText(), /高丽风情.*103001/s)
  await snapshot('清单对照')
  await names.press('Escape')
  assert.ok(await names.isHidden())
  await click('战利品与奖励')
  await click('生涯背景')
  await page.getByText('对照皮肤清单', { exact: true }).click()
  assert.equal(await names.inputValue(), '')
  await names.press('Escape')
  assert.deepEqual((await record()).writes, writesBefore)
  await page.getByRole('button', { name: /暗影妖狐/ }).click()
  await click('应用背景')
  await page.getByText(/已核对当前生涯背景/).waitFor()
  await page.getByRole('button', { name: /暗影妖狐.*当前背景/ }).waitFor()
  await snapshot('背景')
  assert.deepEqual((await record()).heroes, [])
  await click('英雄图鉴')
  await page.getByText('九尾妖狐', { exact: true }).waitFor()
  assert.equal(await page.locator('.champion-pane .ability').count(), 5)
  await page
    .locator('.champion-pane .splash img')
    .evaluate((image) => image.decode())
  await snapshot('英雄图鉴')
  const search = page.getByRole('searchbox', { name: '查找英雄' })
  await search.fill('157')
  await search.press('Enter')
  await page.getByText('没有对应记录').waitFor()
  assert.doesNotMatch(
    await page.locator('.champion-pane').innerText(),
    /魅惑妖术|九尾妖狐/,
  )
  await click('刷新资料')
  await page.getByText('疾风剑豪', { exact: true }).waitFor()
  assert.deepEqual((await record()).heroes, [103, 157, 157])
  await click('好友近况')
  await page.getByText('受限好友').waitFor()
  assert.doesNotMatch(
    await page.locator('.friend-table').innerText(),
    /不展示受限玩家/,
  )
  assert.equal((await record()).calls, 0)
  await page.getByLabel('选择可见好友').check()
  await click('查询选中 · 1')
  await page.locator('.friend-result').waitFor()
  assert.match(await page.locator('.friend-result').innerText(), /失败/)
  await snapshot('好友')
  const result = await record()
  assert.equal(result.calls, 1)
  assert.deepEqual(result.writes, [
    '/lol-replays/v1/rofls/23/download',
    '/lol-replays/v2/metadata/23/create',
    '/lol-replays/v1/rofls/23/download',
    '/lol-replays/v1/rofls/23/watch',
    '/lol-summoner/v1/current-summoner/summoner-profile',
  ])
  assert.deepEqual(
    result.checks.map((row) => row.slice(0, 2)),
    [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ],
  )
  await page.locator('.friend-name button').click()
  await page.locator('.profile-identity h2').getByText('微风').waitFor()
  await page.locator('.players-page .match-row').first().waitFor()
  await click('工具集')
  await matches.getByRole('button', { name: /亚索/ }).click()
  await playing.waitFor()
  const beforeChange = await record()
  await app.evaluate(({ app }) => {
    app.testTools.isChanged = true
  })
  await page.clock.fastForward(4000)
  await page.getByText('连接大厅后使用工具集').waitFor()
  assert.equal(await playing.count(), 0)
  await page.clock.fastForward(8000)
  assert.equal((await record()).replayReads, beforeChange.replayReads)
  console.log(
    'Toolkit confirmations, replay readback and cleanup, owned skin, loot filters and public friend link OK',
  )
}

export async function verifyTagDirectory(page, app) {
  const games = [24, 23, 22].map((id) => {
    const item = fullGame(id, 103)
    for (const member of item.participantIdentities) {
      if (member.participantId !== 5) member.player.puuid += '-slot-' + id
    }
    return item
  })
  await app.evaluate(
    ({ app }, sample) => {
      const local = process
        .getBuiltinModule('module')
        .createRequire(app.getAppPath() + '/package.json')
      const { HasagiClient } = local('@hasagi/core')
      HasagiClient.prototype.connect = async () => {}
      HasagiClient.prototype.request = async ({ method, url }) => {
        if (method !== 'get') throw new Error('目录不允许大厅写入')
        if (url.endsWith('/current-summoner')) return sample.profile
        if (url.includes('/matches?')) return sample.history
        throw new Error('非预期的请求')
      }
    },
    { profile, history: history(games) },
  )
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  await click('连接与同步')
  await click('连接国服大厅')
  await page.locator('header .connected').waitFor()
  await click('工具集')
  await click('玩家标记')
  const directory = page.getByRole('region', { name: '玩家标记目录' })
  await directory.getByText('当前账号还没有本地玩家标记。').waitFor()
  const key = await page.evaluate(async () => {
    const bridge = window.riftlens
    let index = 0
    let first
    for (const id of ['24', '23', '22']) {
      const { board } = await bridge.teams(id)
      for (const item of board.members) {
        if (item.isSelf || !item.playerKey) continue
        const saved = await bridge.savePlayerTag(item.playerKey, {
          favorite: index === 0,
          note: '转线及时 ' + index,
          tags:
            index === 0
              ? ['LateGame']
              : Array.from({ length: 6 }, (_, slot) => '测'.repeat(15) + slot),
        })
        if (!saved) throw new Error('无法存入合成标记')
        if (index === 0) first = item.playerKey
        index++
      }
    }
    return first
  })
  await directory.getByText('共 27 条标记').waitFor()
  const expand = directory.getByRole('button', { name: '查看相遇' })
  assert.equal(await expand.count(), 20)
  for (const [width, height] of [
    [920, 660],
    [1250, 830],
  ]) {
    await page.setViewportSize({ width, height })
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    )
    await expand.first().press('Enter')
    await directory.getByRole('list', { name: '最近相遇' }).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(
      await directory.getByRole('list', { name: '最近相遇' }).count(),
      0,
    )
  }
  await click('下一页')
  await directory.getByText('第 2 / 2 页').waitFor()
  assert.equal(await expand.count(), 7)
  const search = directory.getByRole('searchbox')
  await search.pressSequentially('lategame', { delay: 30 })
  await directory.getByText('共 1 条标记').waitFor()
  assert.equal(await search.inputValue(), 'lategame')
  await directory.getByText('转线及时 0', { exact: true }).waitFor()
  await search.fill('')
  await directory.getByLabel('只看收藏').check()
  await directory.getByLabel('标记排序').selectOption('encounters')
  await directory.getByText('共 1 条标记').waitFor()
  await expand.click()
  await directory
    .getByRole('list', { name: '最近相遇' })
    .getByText('阿狸')
    .waitFor()
  assert.doesNotMatch(
    await directory.innerText(),
    /test-ally|sample-self|结算24玩家/,
  )
  assert.ok(
    await page.evaluate((key) => window.riftlens.removePlayerTag(key), key),
  )
  await directory.getByText('没有符合筛选条件的标记。').waitFor()
  assert.equal(
    await directory.getByRole('list', { name: '最近相遇' }).count(),
    0,
  )
  await click('连接与同步')
  await click('断开连接')
  await click('工具集')
  await click('玩家标记')
  await page.getByText('连接大厅后使用工具集').waitFor()
  console.log(
    'Mark directory, keyboard, filters, 27 records, pagination, notifications and scope OK',
  )
}
