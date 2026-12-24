import assert from 'node:assert/strict'
import test from 'node:test'

import { lockedChoice, pageGrant } from '../desktop-build/champion-config.cjs'
import { historyFor, profile } from '../desktop-build/history.cjs'
import {
  parsePresets,
  choosePreset,
  applyLockedPreset,
  inspectGrant,
} from '../desktop-build/preset-plan.cjs'
import { game, history, profile as owner } from './lobby.fixture.mjs'

const { id, server, matches } = historyFor(history([game()]), profile(owner))
const selection = { id, server, match: matches[0] }
const spells = { spell1Id: 4, spell2Id: 14 }
const runes = {
  primaryStyleId: 8000,
  subStyleId: 8100,
  selectedPerkIds: [8005, 9111, 9104, 8014, 8139, 8105, 5008, 5008, 5001],
}
const middle = { championId: 103, profile: 'ranked-middle', spells }
const preset = {
  account: id,
  spellsEnabled: true,
  runesEnabled: false,
  entries: [middle],
}
const choice = {
  gameId: '101',
  queueId: 420,
  championId: 103,
  position: 'middle',
}
const page = { name: 'RiftLens', id: 2, isEditable: true, isTemporary: false }
const draft = () => ({
  gameId: 101,
  queueId: 420,
  localPlayerCellId: 0,
  myTeam: [
    {
      cellId: 0,
      puuid: owner.puuid,
      championId: 103,
      assignedPosition: 'MIDDLE',
    },
  ],
  actions: [
    [{ actorCellId: 0, championId: 103, completed: true, type: 'pick' }],
  ],
})
test('预设授权按账号独立检查，拒绝重复、额外字段及未完成的配置', () => {
  assert.deepEqual(parsePresets(preset, id), preset)
  assert.equal(parsePresets(preset, 'other'), null)
  for (const patch of [
    { pageId: 3 },
    { entries: [middle, middle] },
    { entries: [] },
    { entries: [{ ...middle, profile: 'ranked-lane' }] },
    { entries: [{ ...middle, runes }] },
    { entries: [{ ...middle, spells: { spell1Id: 4, spell2Id: 4 } }] },
    { runesEnabled: true },
  ])
    assert.equal(parsePresets({ ...preset, ...patch }, id), null)
})
test('实际位置和队列决定预设，符文与技能分别回退，不能跨模式或在双开时只应用一半', () => {
  const plan = {
    ...preset,
    runesEnabled: true,
    entries: [
      middle,
      { championId: 103, profile: 'ranked-default', runes },
      { championId: 103, profile: 'normal', spells, runes },
      { championId: 103, profile: 'ultimate', spells, runes },
    ],
  }
  const select = (patch) => choosePreset(plan, { ...choice, ...patch })
  for (const queueId of [400, 440, 420, 1400])
    assert.deepEqual(select({ queueId }), { spells, runes })
  for (const patch of [
    { position: 'bottom' },
    { queueId: 450 },
    { championId: 157 },
    { queueId: 123456 },
  ])
    assert.equal(select(patch), null)
})
test('只有经核验的本人唯一锁定才能匹配，0 号格有效，无分路娱乐模式与排位分开检查', () => {
  const raw = draft()
  const self = profile(owner)
  assert.deepEqual(lockedChoice(raw, self), choice)
  assert.equal(lockedChoice(raw, profile({ puuid: 'other' })), null)
  raw.myTeam[0].assignedPosition = ''
  assert.equal(lockedChoice(raw, self), null)
  raw.queueId = 450
  assert.equal(lockedChoice(raw, self).position, '')
  raw.actions[0][0].completed = false
  assert.equal(lockedChoice(raw, self), null)
  raw.actions[0][0].completed = true
  raw.actions[0].push(raw.actions[0][0])
  assert.equal(lockedChoice(raw, self), null)
})
test('只授权单一明确专页，拿到目录后重查登录人', async () => {
  const user = { ...page, name: '常用', id: 7 }
  assert.deepEqual(pageGrant([user]), { kind: 'create' })
  const reuse = pageGrant([user, page])
  assert.equal(reuse.kind, 'reuse')
  assert.equal(reuse.pageId, 2)
  assert.ok(reuse.revision)
  for (const list of [
    [page, { ...page, id: 37 }],
    [page, { ...user, id: 2 }],
    [{ ...page, isTemporary: true }],
    [{ ...page, isEditable: false }],
    [{ ...page, isTemporary: undefined }],
    null,
  ])
    assert.equal(pageGrant(list), null)
  let loaded = false
  const result = await inspectGrant(
    async (path) => {
      if (path.endsWith('/gameflow-phase')) return 'Lobby'
      if (path.endsWith('/pages')) {
        loaded = true
        return [page]
      }
      return loaded ? { puuid: 'different' } : owner
    },
    selection,
    { ...preset, runesEnabled: true },
  )
  assert.equal(result.state, 'changed')
})
test('手动启用后等待锁定，D/F 仅在本人技能目录合法时提交并回读一次', async () => {
  const raw = draft()
  const calls = []
  let phase = 'Lobby'
  const mine = { spell1Id: 4, spell2Id: 7 }
  const read = async (path) => {
    if (path.endsWith('/current-summoner'))
      return { ...owner, summonerLevel: 40 }
    if (path.endsWith('/gameflow-phase')) return phase
    if (path.endsWith('/summoner-spells.json'))
      return [4, 14].map((id) => ({
        id,
        gameModes: ['CLASSIC'],
        summonerLevel: 6,
      }))
    if (path.endsWith('/my-selection')) return mine
    if (path.includes('gameflow'))
      return { phase, gameData: { gameId: raw.gameId, queue: { id: 420 } } }
    if (path.endsWith('/session')) return raw
    throw new Error('测试读取范围异常')
  }
  const write = async (command) => {
    calls.push(command)
    Object.assign(mine, spells)
  }
  const { grant } = await inspectGrant(read, selection, preset)
  const run = () =>
    applyLockedPreset(
      read,
      write,
      selection,
      preset,
      grant,
      new AbortController().signal,
      () => true,
    )
  assert.equal((await run()).state, 'idle')
  phase = 'ChampSelect'
  raw.actions[0][0].completed = false
  assert.equal((await run()).state, 'selecting')
  assert.equal(calls.length, 0)
  raw.actions[0][0].completed = true
  assert.equal((await run()).result.spells.verification, 'verified')
  assert.equal((await run()).state, 'stopped')
  raw.gameId = 102
  Object.assign(mine, { spell1Id: 4, spell2Id: 7 })
  assert.equal((await run()).state, 'stopped')
  assert.equal(mine.spell2Id, 7)
  assert.deepEqual(calls, [{ kind: 'setSummonerSpells', ...spells }])
})

test('人机和无限火力模式显式适配，未核对的旧队列不混用预设', () => {
  for (const [mode, allowed, unavailable] of [
    ['bot', [870, 880, 890], [830, 840, 850]],
    ['urf', [1900], [900]],
  ]) {
    const plan = { ...preset, entries: [{ ...middle, profile: mode }] }
    for (const queueId of allowed)
      assert.deepEqual(
        choosePreset(plan, { ...choice, queueId }).spells,
        spells,
      )
    for (const queueId of unavailable)
      assert.equal(choosePreset(plan, { ...choice, queueId }), null)
  }
})
