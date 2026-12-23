import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'

import { observeFlow } from '../desktop-build/flow.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import { loadFlow } from '../desktop-build/lobby.cjs'
import { game, history, profile as user } from './lobby.fixture.mjs'

const account = historyFor(history([game()]), profile(user))
const selection = {
  match: account.matches[0],
  server: account.server,
  id: account.id,
}
const flags = { ready: true, select: false, reconnect: true }
function scripted(...responses) {
  return async (path) => {
    const [expected, response] = responses.shift()
    assert.equal(path, expected)
    if (response instanceof Error) throw response
    return response
  }
}
const current = '/lol-summoner/v1/current-summoner'
const phase = '/lol-gameflow/v1/gameflow-phase'
const champion = '/lol-champ-select/v1/current-champion'

test('只传递允许的阶段和当前英雄，未启用预设不读取英雄', async () => {
  const ready = await loadFlow(
    scripted([current, user], [phase, 'ReadyCheck'], [current, user]),
    selection,
    true,
  )
  assert.deepEqual(ready, {
    state: 'ready',
    phase: 'ReadyCheck',
    championId: null,
  })
  const selected = await loadFlow(
    scripted(
      [current, user],
      [phase, 'ChampSelect'],
      [champion, 103],
      [phase, 'ChampSelect'],
      [current, user],
    ),
    selection,
    true,
  )
  assert.deepEqual(selected, {
    state: 'ready',
    phase: 'ChampSelect',
    championId: 103,
  })
  const minimal = await loadFlow(
    scripted([current, user], [phase, 'ChampSelect'], [current, user]),
    selection,
    false,
  )
  assert.equal(minimal.championId, null)
})
test('切号或过期不再展示预设，缺少英雄接口仍保留阶段', async () => {
  const changed = { ...user, puuid: 'other' }
  const missing = new LobbyError('missing')
  assert.equal(
    (await loadFlow(scripted([current, changed]), selection, true)).state,
    'changed',
  )
  assert.equal(
    (
      await loadFlow(
        scripted([current, user], [phase, 'Reconnect'], [current, changed]),
        selection,
        false,
      )
    ).state,
    'changed',
  )
  for (const [id, finish] of [
    [missing, 'ChampSelect'],
    [103, 'GameStart'],
  ]) {
    const result = await loadFlow(
      scripted(
        [current, user],
        [phase, 'ChampSelect'],
        [champion, id],
        [phase, finish],
        [current, user],
      ),
      selection,
      true,
    )
    assert.equal(result.championId, null)
    assert.equal(result.phase, finish === 'ChampSelect' ? finish : 'other')
  }
})
test('取消后丢弃在途响应，不再启动新轮询', async () => {
  const output = []
  const stop = observeFlow(
    selection,
    flags,
    (value) => output.push(value),
    async () => ({ state: 'ready', phase: 'ReadyCheck', championId: null }),
  )
  stop()
  await setImmediate()
  assert.deepEqual(output, [])
})
test('连续相同阶段只闪一次，关闭的阶段不显示，限流后推迟一分钟', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const values = [
    'ReadyCheck',
    'ReadyCheck',
    'ChampSelect',
    'limited',
    'Reconnect',
  ]
  const calls = []
  const stop = observeFlow(
    selection,
    flags,
    (value, flash) => calls.push([value.phase, flash]),
    async () => {
      const next = values.shift()
      return next === 'limited'
        ? { state: next }
        : { state: 'ready', phase: next, championId: 103 }
    },
  )
  try {
    await setImmediate()
    for (const delay of [3000, 3000, 3000, 59000]) {
      context.mock.timers.tick(delay)
      await setImmediate()
    }
    assert.deepEqual(calls, [
      ['ReadyCheck', true],
      ['ReadyCheck', false],
      ['other', false],
      [undefined, false],
    ])
    context.mock.timers.tick(1000)
    await setImmediate()
    assert.deepEqual(calls.at(-1), ['Reconnect', true])
  } finally {
    stop()
  }
})
