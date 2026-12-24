import assert from 'node:assert/strict'
import test from 'node:test'

import { clientRequest } from '../desktop-build/client-commands.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { runToolAction } from '../desktop-build/tool-actions.cjs'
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
    throw new Error('读取范围错误 ' + path)
  }
  const write = async (operation) => {
    writes.push(clientRequest(operation))
    if (state.fail) throw new LobbyError(state.fail)
    if (state.apply && operation.kind === 'setBackground')
      state.skinId = operation.skinId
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
  return { state, reads, writes, run }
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
