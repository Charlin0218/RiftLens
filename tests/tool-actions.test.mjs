import assert from 'node:assert/strict'
import test from 'node:test'

import { clientRequest } from '../desktop-build/client-commands.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { runToolAction } from '../desktop-build/tool-actions.cjs'
import { ToolSession } from '../desktop-build/tool-session.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

function fixture() {
  const sample = {
    ...game(),
    gameVersion: '16.24.1.1',
    gameType: 'MATCHED_GAME',
  }
  const { id, server, matches } = historyFor(history([sample]), profile(self))
  const selection = { id, server, match: matches[0] }
  const config = {
    gameVersion: sample.gameVersion,
    minServerVersion: '16.9',
    isLoggedIn: true,
    isReplaysEnabled: true,
    isReplaysForMatchHistoryEnabled: true,
    isPlayingGame: false,
    isPlayingReplay: false,
    isPatching: false,
    isInTournament: false,
  }
  const visible = {
    id: 103001,
    championId: 103,
    name: '测试 阿狸',
    isBase: false,
    disabled: false,
    ownership: { owned: true, rental: { rented: false } },
  }
  const state = {
    owner: self,
    skinId: 30,
    active: true,
    flow: { phase: 'None', gameClient: { running: false } },
    metadata: { gameId: 10, state: 'download' },
    config,
    skins: [visible],
    fail: null,
    apply: true,
  }
  const reads = []
  const writes = []
  const read = async (path) => {
    reads.push(path)
    state.onRead?.(path)
    if (path.endsWith('/current-summoner')) return state.owner
    if (path.endsWith('/summoner-profile'))
      return { backgroundSkinId: state.skinId }
    if (path.endsWith('/skins-minimal')) return state.skins
    if (path.endsWith('/games/10')) return sample
    if (path.endsWith('/metadata/10')) {
      if (!state.metadata) throw new LobbyError('missing')
      return state.metadata
    }
    if (path.endsWith('/configuration')) return config
    if (path === '/lol-gameflow/v1/session') return state.flow
    throw new Error('读取范围错误 ' + path)
  }
  const write = async (operation) => {
    writes.push(clientRequest(operation))
    state.onWrite?.()
    if (state.fail) throw new LobbyError(state.fail)
    if (state.apply && operation.kind === 'setBackground')
      state.skinId = operation.skinId
    return state.receipt
  }
  const run = (action, target, confirm = async () => true) =>
    runToolAction(
      read,
      write,
      selection,
      action,
      target,
      () => state.active,
      confirm,
    )
  return { state, reads, writes, read, write, run, selection, sample }
}

test('背景操作只使用永久拥有的条目，拒绝修改、用户取消、手动切换和切号时零写', async () => {
  for (const [after, expected] of [
    [
      (state) => {
        state.owner = { puuid: 'test-other' }
      },
      'changed',
    ],
    [
      (state) => {
        state.skins = []
      },
      'denied',
    ],
    [
      (state) => {
        state.active = false
      },
      'cancelled',
    ],
    [
      (state) => {
        state.skinId = 45
      },
      'stale',
    ],
    [
      (state) => {
        state.skinId = 103001
      },
      'unchanged',
    ],
  ]) {
    const { state, writes, run } = fixture()
    const result = await run('background', 103001, async (action, label) => {
      assert.equal(action, 'background')
      assert.equal(label, '测试 阿狸')
      after(state)
      return true
    })
    assert.equal(result.state, expected)
    assert.deepEqual(writes, [])
  }
  const { writes, run } = fixture()
  assert.equal(
    (await run('background', 103001, async () => false)).state,
    'cancelled',
  )
  assert.equal((await run('background', 103002)).state, 'denied')
  assert.equal((await run('background', '103001')).state, 'invalid')
  assert.deepEqual(writes, [])
})
for (const turn of [2, 3])
  test(
    '第 ' + turn + ' 次账号复核期间手动修改背景，提交前保留用户选择',
    async () => {
      const { state, run, writes } = fixture()
      let reads = 0
      state.onRead = (path) => {
        if (path.endsWith('/summoner-profile')) reads++
        if (reads === turn && path.endsWith('/current-summoner'))
          state.skinId = 45
      }
      const response = await run('background', 103001)
      assert.equal(response.state, 'stale')
      assert.equal(state.skinId, 45)
      assert.equal(writes.length, 0)
    },
  )
test('生涯背景回读，未确认不报成功，异常不会重复写入', async () => {
  for (const [apply, fail, expected] of [
    [true, null, 'verified'],
    [false, null, 'unverified'],
    [true, 'timeout', 'unverified'],
    [true, 'denied', 'denied'],
  ]) {
    const { state, writes, run } = fixture()
    Object.assign(state, { apply, fail })
    assert.equal((await run('background', 103001)).state, expected)
    assert.equal(writes.length, 1)
  }
})
test('本局录像可用性复查后仅提交一条播放或下载操作，错误局号、状态、版本均拦截', async () => {
  for (const action of ['watch', 'download']) {
    const { state, writes, run } = fixture()
    state.metadata.state = action
    assert.equal((await run(action, '11')).state, 'invalid')
    assert.equal((await run('prepare', '10')).state, 'invalid')
    assert.equal(
      (await run(action === 'watch' ? 'download' : 'watch', '10')).state,
      'unsupported',
    )
    assert.equal(
      (
        await run(action, '10', async () => {
          state.config.isPlayingGame = true
          return true
        })
      ).state,
      'unsupported',
    )
    state.config.isPlayingGame = false
    assert.equal((await run(action, '10')).state, 'submitted')
    assert.equal(writes.length, 1)
    assert.equal(writes[0].url, '/lol-replays/v1/rofls/10/' + action)
  }
})
test('缺少录像索引时用已核对的真实局内资料准备，不编造版本和结束时间', async () => {
  const { state, writes, run } = fixture()
  state.metadata = null
  state.config.gameVersion = '16.24.1.2'
  assert.equal((await run('prepare', '10')).state, 'unsupported')
  state.config.gameVersion = '16.24.1.1'
  assert.equal((await run('prepare', '10')).state, 'submitted')
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0], {
    method: 'post',
    url: '/lol-replays/v2/metadata/10/create',
    data: {
      gameVersion: '16.24.1.1',
      gameType: 'MATCHED_GAME',
      queueId: 420,
      gameEnd: game().gameCreation + 1250000,
    },
  })
})

const current = '/lol-summoner/v1/current-summoner'
const detail = '/lol-match-history/v1/games/10'
const metadata = '/lol-replays/v1/metadata/10'
const configuration = '/lol-replays/v1/configuration'
const session = '/lol-gameflow/v1/session'

function replayFixture(action) {
  const source = fixture()
  const { state, reads } = source
  state.metadata = action === 'prepare' ? null : { gameId: 10, state: action }
  state.onWrite = () => {
    state.writeAt = reads.length
    state.afterWrite?.()
  }
  return source
}

test('准备只确认新出现的同局索引，下载分别核实开始和完成，回读只走固定路径', async () => {
  for (const [action, status, expected] of [
    ['prepare', 'checking', 'replayPrepared'], ['prepare', 'found', 'replayPrepared'],
    ['prepare', 'download', 'replayPrepared'], ['prepare', 'watch', 'replayPrepared'],
    ['download', 'downloading', 'replayDownloading'], ['download', 'watch', 'replayDownloaded'],
    ['download', 'found', 'submitted'], ['download', 'download', 'submitted'],
    ['download', 'incompatible', 'unverified'],
  ]) {
    const { state, reads, writes, run } = replayFixture(action)
    state.afterWrite = () => {
      state.metadata = { state: status, gameId: '10', downloadProgress: 0, token: 'private' }
    }
    assert.deepEqual(await run(action, '10'), { state: expected })
    const before = action === 'prepare'
      ? [current, detail, configuration, metadata, current]
      : [current, detail, metadata, configuration, current]
    assert.deepEqual(reads.slice(0, state.writeAt), [...before, ...before])
    assert.deepEqual(reads.slice(state.writeAt), [current, detail, metadata, configuration, current])
    assert.equal(writes.length, 1)
  }
})

const watching = {
  phase: 'WatchInProgress', gameData: { gameId: 10, spectatorKey: 'secret' },
  gameClient: { running: true },
}

test('观看需由空闲转为明确同局播放，已下载、全局播放或独立进程不证明本次观看', async () => {
  for (const [flow, isPlayingReplay, expected] of [
    [watching, true, 'replayPlaying'], [watching, false, 'submitted'],
    [{ ...watching, gameData: { gameId: 11 } }, true, 'unverified'],
    [{ ...watching, gameData: {} }, true, 'unverified'],
    [{ ...watching, gameClient: { running: false } }, true, 'submitted'],
    [{ ...watching, phase: 'InProgress' }, true, 'submitted'],
    [{ ...watching, phase: 'WatchStarted' }, true, 'submitted'],
    [{ gameClient: { running: true } }, true, 'submitted'],
    [null, true, 'submitted'], [null, false, 'submitted'],
    [{ ...watching, gameData: { gameId: 10, platformId: 'NA1' } }, true, 'region'],
  ]) {
    const { state, reads, writes, run } = replayFixture('watch')
    state.afterWrite = () => {
      state.flow = flow
      state.config.isPlayingReplay = isPlayingReplay
    }
    assert.deepEqual(await run('watch', '10'), { state: expected })
    assert.equal(writes.length, 1)
    const paths = [current, detail, metadata, configuration, session, current]
    assert.deepEqual(reads.slice(0, state.writeAt), [...paths, ...paths])
    assert.deepEqual(reads.slice(state.writeAt), paths)
  }
  const unknown = replayFixture('watch')
  unknown.state.flow = null
  unknown.state.afterWrite = () => {
    unknown.state.config.isPlayingReplay = true
    unknown.state.flow = watching
  }
  assert.deepEqual(await unknown.run('watch', '10'), { state: 'submitted' })
  assert.equal(unknown.writes.length, 1)
})

test('确认前已播放、确认期间状态变化、取消、切号均不写入', async () => {
  for (const [action, update, expected] of [
    ['watch', state => { state.flow = watching }, 'unsupported'],
    ['watch', state => { state.config.isPlayingReplay = true }, 'unsupported'],
    ['download', state => { state.metadata.state = 'downloading' }, 'unsupported'],
    ['prepare', state => { state.metadata = { gameId: 10, state: 'found' } }, 'invalid'],
    ['download', state => { state.owner = { ...self, accountId: 99 } }, 'changed'],
  ]) {
    const { state, writes, run } = replayFixture(action)
    assert.deepEqual(await run(action, '10', async () => {
      update(state)
      return true
    }), { state: expected })
    assert.deepEqual(writes, [])
  }
  for (const action of ['watch', 'download', 'prepare']) {
    const { writes, run } = replayFixture(action)
    assert.deepEqual(await run(action, '10', async () => false), { state: 'cancelled' })
    assert.deepEqual(writes, [])
  }
})

test('错误局号、断连、身份或版本变化及回读异常不误报，响应和日志不泄露原文', async context => {
  const warning = context.mock.method(console, 'warn', () => {})
  for (const action of ['prepare', 'download', 'watch']) {
    for (const [change, expected] of [
      [source => { source.state.metadata.gameId = 11 }, 'unverified'],
      [source => { source.sample.gameId = 11 }, 'unverified'],
      [source => { source.state.active = false }, 'unverified'],
      [source => { source.selection.match.gameId = '11' }, 'unverified'],
      [source => { source.state.owner = { ...self, puuid: 'other' } }, 'changed'],
      [source => { source.state.config.platformId = 'NA1' }, 'region'],
      [source => { source.state.config.gameVersion = '16.24.2.2' }, 'unverified'],
      [source => { source.state.metadata.state = 'secret' }, 'unverified'],
      [source => { source.state.receipt = { gameId: 10, state: 'watch', raw: 'secret' } }, 'unverified'],
      [source => { source.state.onRead = path => {
        if (path === detail || path === configuration) throw new LobbyError('missing')
      } }, 'unverified'],
      [source => { source.state.onRead = path => {
        if (path === metadata) throw new Error('https://private/secret/' + self.puuid)
      } }, 'unverified'],
    ]) {
      const source = replayFixture(action)
      source.state.afterWrite = () => {
        source.state.metadata = { state: 'watch', gameId: 10 }
        change(source)
      }
      assert.deepEqual(await source.run(action, '10'), { state: expected })
      assert.equal(source.writes.length, 1)
    }
    for (const issue of ['timeout', 'denied', 'limited', 'offline']) {
      const { state, run, writes } = replayFixture(action)
      state.fail = issue
      state.afterWrite = () => { state.metadata = { state: 'watch', gameId: 10 } }
      const expected = ['denied', 'limited'].includes(issue) ? issue : 'unverified'
      assert.deepEqual(await run(action, '10'), { state: expected })
      assert.equal(writes.length, 1)
    }
  }
  assert.doesNotMatch(JSON.stringify(warning.mock.calls.map(call => call.arguments)), /private|secret|sample-self/)
})

test('超出 SDK 局号或队列号范围时不提交', async () => {
  const { selection, sample, reads, run, writes } = replayFixture('prepare')
  selection.match.gameId = '18446744073709551616'
  for (const action of ['prepare', 'download', 'watch'])
    assert.deepEqual(await run(action, selection.match.gameId), { state: 'invalid' })
  assert.deepEqual(reads, [])
  selection.match.gameId = '10'
  sample.queueId = selection.match.queueId = 2147483648
  assert.deepEqual(await run('prepare', '10'), { state: 'unsupported' })
  assert.deepEqual(writes, [])
})

test('回读挂起时并发请求不写入，断连后的迟到结果不算成功', async () => {
  const { state, writes, run } = replayFixture('download')
  const pending = Promise.withResolvers()
  const reading = Promise.withResolvers()
  state.afterWrite = () => {
    state.metadata = pending.promise
    state.onRead = path => {
      if (path === metadata) reading.resolve()
    }
  }
  const first = run('download', '10')
  await reading.promise
  assert.deepEqual(await run('download', '10'), { state: 'busy' })
  state.active = false
  pending.resolve({ gameId: 10, state: 'watch' })
  assert.deepEqual(await first, { state: 'unverified' })
  assert.equal(writes.length, 1)
})

test('工具会话透传确证状态，回读期间换连接后丢弃旧结果并阻止并发写入', async () => {
  for (const replace of [false, true]) {
    const { read, write, state, selection, writes } = replayFixture('download')
    const pending = Promise.withResolvers()
    const reading = Promise.withResolvers()
    const connection = {
      createSession: () => ({ connect: async () => {}, disconnect() {}, read, write }),
    }
    const selected = { ...selection, connection }
    const service = new ToolSession(null, () => selected, async () => true, () => assert.fail())
    state.afterWrite = () => {
      state.metadata = pending.promise
      state.onRead = path => {
        if (path === metadata) reading.resolve()
      }
    }
    const first = service.act(selection.id, 'download', '10')
    await reading.promise
    assert.deepEqual(await service.act(selection.id, 'watch', '10'), { state: 'busy' })
    if (replace) selected.connection = { ...connection }
    pending.resolve({ gameId: 10, state: 'watch' })
    assert.deepEqual(await first, { state: replace ? 'unverified' : 'replayDownloaded' })
    assert.equal(writes.length, 1)
    service.close()
  }
})
