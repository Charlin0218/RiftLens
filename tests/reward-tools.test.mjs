import assert from 'node:assert/strict'
import test from 'node:test'

import { historyFor, profile } from '../desktop-build/history.cjs'
import { LobbyError } from '../desktop-build/lobby-provider.cjs'
import { RewardSession } from '../desktop-build/reward-tools.cjs'
import { game, history, profile as self } from './lobby.fixture.mjs'

const current = '/lol-summoner/v1/current-summoner'
const grants = '/lol-rewards/v1/grants?status=PENDING_SELECTION'
const missions = '/lol-missions/v1/missions'
const grant = {
  info: { id: 'grant-private', granteeId: self.puuid, rewardGroupId: 'group-private',
    status: 'PENDING_SELECTION', selectedIds: [], dateCreated: '2001-01-01' },
  rewardGroup: { id: 'group-private', localizations: { title: '星光礼盒' }, active: true,
    rewardStrategy: 'SELECTION', selectionStrategyConfig: { minSelectionsAllowed: 1, maxSelectionsAllowed: 1 },
    rewards: [{ id: 'first-private', localizations: { title: '星光' }, quantity: 2 },
      { id: 'second-private', localizations: { title: '蓝色精萃' } }] },
}
const mission = {
  id: 'mission-private', status: 'SELECT_REWARDS', title: '每周挑战', internalName: 'internal-private',
  rewardStrategy: { selectMinGroupCount: 0, selectMaxGroupCount: 1 },
  rewards: [{ rewardGroup: 'bundle-private', description: '碎片', quantity: 3, rewardGroupSelected: false }],
}

function fixture(rewards = [], tasks = [], after = self, before = self) {
  const { id, server, matches } = historyFor(history([game()]), profile(self))
  const selection = { id, server, match: matches[0], connection: {} }
  const calls = []
  const read = async path => {
    calls.push(path)
    const response = path === current ? (calls.length === 1 ? before : after) :
      path === grants ? rewards : path === missions ? tasks : assert.fail('非白名单路径')
    if (response instanceof Error) throw response
    return response
  }
  return { selection, calls, load: (session = new RewardSession()) => session.load(read, selection) }
}

test('只读固定路径，忽略非待选记录，不将无数据当成空列表', async () => {
  const source = fixture([{ info: { status: 'FULFILLED' } }], [{ status: 'COMPLETED' }])
  assert.deepEqual(await source.load(), { state: 'ready', groups: [] })
  assert.deepEqual(source.calls, [current, grants, missions, current])
  assert.equal(new RewardSession().claim, undefined)
  for (const [raw, state] of [[null, 'missing'], [{ data: [] }, 'invalid'], [[{}], 'invalid']]) {
    assert.deepEqual(await fixture(raw).load(), { state })
    assert.deepEqual(await fixture([], raw).load(), { state })
  }
})

test('按授权选项和任务奖励组展示，数量与选择上下限不补默认值', async () => {
  const { groups: [group, task] } = await fixture([grant], [mission]).load()
  const [first, second] = group.options
  assert.deepEqual(group, { groupKey: group.groupKey, name: '星光礼盒', expiresAt: null, expired: null,
    minChoices: 1, maxChoices: 1, canSubmit: false, options: [
      { optionKey: first.optionKey, name: '星光', quantity: 2, selected: false, selectable: true },
      { optionKey: second.optionKey, name: '蓝色精萃', quantity: null, selected: false, selectable: true }] })
  assert.deepEqual(task, { groupKey: task.groupKey, name: '每周挑战', expiresAt: null, expired: null,
    minChoices: 0, maxChoices: 1, canSubmit: false, options: [
      { optionKey: task.options[0].optionKey, name: '碎片', quantity: 3, selected: false, selectable: null }] })
  const copy = structuredClone(grant)
  delete copy.info.selectedIds
  copy.rewardGroup.selectionStrategyConfig = null
  copy.rewardGroup.rewards[0].quantity = '2'
  const [unknown] = (await fixture([copy]).load()).groups
  assert.deepEqual([unknown.minChoices, unknown.maxChoices], [null, null])
  assert.ok(unknown.options.every(item => item.selected === null && item.quantity === null && item.selectable === null))
})

test('明确选中、达到上限、停用、任务结束及组合奖励', async () => {
  const copy = structuredClone(grant)
  copy.info.selectedIds = ['first-private']
  const past = Date.now() - 1000
  const ended = { ...mission, endTime: past, rewards: [...mission.rewards,
    { rewardGroup: 'bundle-private', description: '宝石', quantity: 4 }] }
  const [group, task] = (await fixture([copy], [ended]).load()).groups
  assert.deepEqual(group.options.map(item => [item.selected, item.selectable]), [[true, false], [false, false]])
  assert.deepEqual([task.expiresAt, task.expired, task.options.length], [past, true, 1])
  assert.deepEqual(task.options[0], { optionKey: task.options[0].optionKey,
    name: '碎片 · 宝石', quantity: null, selected: null, selectable: false })
  const inactive = { ...grant, rewardGroup: { ...grant.rewardGroup, active: false } }
  const [disabled, unknown] = (await fixture([inactive], [{ ...mission, endTime: 1700000000 }]).load()).groups
  assert.equal(disabled.expired, null)
  assert.ok(disabled.options.every(item => item.selectable === false))
  assert.equal(unknown.expired, null)
})

test('拒绝错组、重复、畸形选项、矛盾的选择约束与账号大区冲突', async () => {
  const reward = grant.rewardGroup.rewards[0]
  for (const patch of [{ id: 'other' }, { rewards: [] }, { rewards: [reward, reward] }, { rewards: [null] },
    { selectionStrategyConfig: { minSelectionsAllowed: 2, maxSelectionsAllowed: 1 } }, { accountId: 999 }])
    assert.deepEqual(await fixture([{ ...grant, rewardGroup: { ...grant.rewardGroup, ...patch } }]).load(), { state: 'invalid' })
  for (const patch of [{ selectedIds: ['foreign'] }, { selectedIds: [1] }, { granteeId: 'other' }])
    assert.deepEqual(await fixture([{ ...grant, info: { ...grant.info, ...patch } }]).load(), { state: 'invalid' })
  assert.deepEqual(await fixture([grant, grant]).load(), { state: 'invalid' })
  assert.deepEqual(await fixture([], [{ ...mission, region: 'EUW' }]).load(), { state: 'region' })
  assert.deepEqual(await fixture([grant], [], self, { ...self, puuid: 'other' }).load(), { state: 'changed' })
})

test('权限异常同样复核，最终身份、大区或连接异常覆盖先前结果', async () => {
  for (const issue of ['denied', 'missing', 'badRequest', 'limited', 'timeout']) {
    const source = fixture(new LobbyError(issue))
    assert.deepEqual(await source.load(), { state: issue === 'badRequest' ? 'unsupported' : issue })
    assert.deepEqual(source.calls, [current, grants, current])
  }
  for (const result of [[mission], new LobbyError('denied')]) {
    for (const [after, state] of [[{ ...self, accountId: 99 }, 'changed'], [{ ...self, region: 'EUW' }, 'region'],
      [new LobbyError('missing'), 'changed'], [new LobbyError('timeout'), 'timeout']])
      assert.deepEqual(await fixture([grant], result, after).load(), { state })
  }
})

test('跨记录过滤账号、会话、业务标识、URL、控制符与异常正文', async context => {
  const warn = context.mock.method(console, 'warn', () => {})
  for (const title of [self.puuid, '账号 24', 'A24B', 'visit https://private', 'session abc', 'grant-private',
    'mission-private', 'second-private', 'secret-private', '危险\u202e文本']) {
    const copy = structuredClone(grant)
    copy.rewardGroup.localizations.title = title
    copy.rewardGroup.rewards[0].localizations.title = title
    const result = await fixture([copy], [{ ...mission, token: 'secret-private', title }]).load()
    assert.deepEqual(result.groups.map(group => group.name), [null, null])
    assert.equal(result.groups[0].options[0].name, null)
    assert.doesNotMatch(JSON.stringify(result), /private|sample-self|https|session|granteeId/)
  }
  assert.deepEqual(await fixture(new Error('token private')).load(), { state: 'unavailable' })
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [['待选奖励读取失败']])
})

test('随机键只属于当前账号、大区、连接、快照与组，超时、清除或失败立即失效', async context => {
  const session = new RewardSession()
  const source = fixture([grant], [mission])
  const { selection } = source
  const [group, task] = (await source.load(session)).groups
  const matches = (owner = selection, option = group.options[0]) => session.isCurrent(owner, group.groupKey, option.optionKey)
  assert.equal(matches(), true)
  assert.equal(matches(selection, task.options[0]), false)
  for (const patch of [{ id: 'other' }, { server: 'EUW' }, { connection: {} }])
    assert.equal(matches({ ...selection, ...patch }), false)
  const clock = context.mock.method(Date, 'now', () => Number.MAX_SAFE_INTEGER)
  assert.equal(matches(), false)
  clock.mock.restore()
  assert.equal(matches(), false)
  const [renewed] = (await source.load(session)).groups
  session.clear()
  assert.equal(session.isCurrent(selection, renewed.groupKey, renewed.options[0].optionKey), false)
  assert.equal(matches(), false)
  const [fresh] = (await source.load(session)).groups
  assert.notEqual(fresh.groupKey, group.groupKey)
  assert.notEqual(fresh.options[0].optionKey, group.options[0].optionKey)
  assert.equal(matches(), false)
  await fixture(new LobbyError('denied')).load(session)
  assert.equal(session.isCurrent(selection, fresh.groupKey, fresh.options[0].optionKey), false)
})

test('断连清除和后发加载阻止旧响应重新发布键，检测读取途中的连接替换', async () => {
  for (const action of ['clear', 'reload', 'disconnect']) {
    const session = new RewardSession()
    const deferred = Promise.withResolvers()
    const source = fixture([grant], deferred.promise)
    const pending = source.load(session)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(source.calls, [current, grants, missions])
    const latest = fixture([grant])
    let fresh
    if (action === 'clear') session.clear()
    if (action === 'reload') fresh = (await latest.load(session)).groups[0]
    if (action === 'disconnect') source.selection.connection = {}
    deferred.resolve([mission])
    assert.deepEqual(await pending, { state: action === 'disconnect' ? 'changed' : 'cancelled' })
    if (fresh) assert.equal(session.isCurrent(latest.selection, fresh.groupKey, fresh.options[0].optionKey), true)
  }
})

test('任务截止时只作废对应的键，回拨时间不能恢复，另一个组保持有效', async context => {
  const now = Date.now()
  const clock = context.mock.method(Date, 'now', () => now)
  const session = new RewardSession()
  const source = fixture([grant], [{ ...mission, endTime: now + 1000 }])
  const [group, task] = (await source.load(session)).groups
  const matches = item => session.isCurrent(source.selection, item.groupKey, item.options[0].optionKey)
  assert.equal(task.expired, false)
  assert.equal(matches(task), true)
  clock.mock.mockImplementation(() => now + 1000)
  assert.equal(matches(task), false)
  clock.mock.mockImplementation(() => now)
  assert.equal(matches(task), false)
  assert.equal(matches(group), true)
})

test('最后复核尚未完成时清除和换区均拦截结果', async () => {
  for (const action of ['clear', 'region']) {
    const deferred = Promise.withResolvers()
    const session = new RewardSession()
    const source = fixture([grant], [], deferred.promise)
    const pending = source.load(session)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(source.calls, [current, grants, missions, current])
    if (action === 'clear') session.clear()
    else source.selection.server = 'EUW'
    deferred.resolve(self)
    assert.deepEqual(await pending, { state: action === 'clear' ? 'cancelled' : 'changed' })
  }
})
