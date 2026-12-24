import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import ts from 'typescript'

async function compile() {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const file = ts.readConfigFile(join(root, 'tsconfig.desktop.json'), ts.sys.readFile)
  assert.equal(file.error, undefined)
  const { options, errors } = ts.parseJsonConfigFileContent(file.config, ts.sys, root)
  assert.equal(options.strict, true)
  const workspace = join(root, 'release/work-v040/backend')
  mkdirSync(workspace, { recursive: true })
  const outDir = mkdtempSync(join(workspace, 'champion-config-'))
  try {
    const program = ts.createProgram([join(root, 'desktop/champion-config.cts')], {
      ...options, outDir, noEmitOnError: true,
    })
    const diagnostics = [...errors, ...ts.getPreEmitDiagnostics(program)]
    assert.equal(diagnostics.length, 0, ts.formatDiagnostics(diagnostics, ts.createCompilerHost(options)))
    for (const module of ['boxscore', 'history', 'lobby-provider', 'champion-config']) {
      const source = program.getSourceFile(join(root, 'desktop', module + '.cts'))
      assert.ok(source)
      const emitted = program.emit(source)
      assert.equal(emitted.emitSkipped, false)
      assert.deepEqual(emitted.diagnostics, [])
    }
    const { LobbyError } = await import(pathToFileURL(join(outDir, 'lobby-provider.cjs')))
    const { applyChampionConfig: apply, buildChampionConfigPlan: preview, pageGrant } =
      await import(pathToFileURL(join(outDir, 'champion-config.cjs')))
    return { apply, preview, pageGrant, LobbyError }
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}
const { apply, preview, pageGrant, LobbyError } = await compile()
const current = '/lol-summoner/v1/current-summoner'
const phase = '/lol-gameflow/v1/gameflow-phase'
const flow = '/lol-gameflow/v1/session'
const draft = '/lol-champ-select/v1/session'
const mine = '/lol-champ-select/v1/session/my-selection'
const styles = '/lol-game-data/assets/v1/perkstyles.json'
const spells = '/lol-game-data/assets/v1/summoner-spells.json'
const inventory = '/lol-perks/v1/inventory'
const pages = '/lol-perks/v1/pages'
const active = '/lol-perks/v1/currentpage'
const puuid = 'fixture-only'
const digest = (identity) => createHash('sha256').update(JSON.stringify(['NA1', identity])).digest('hex')
const account = digest(puuid)
const runes = {
  primaryStyleId: 8000, subStyleId: 8100,
  selectedPerkIds: [8005, 9111, 9104, 8014, 8139, 8105, 5008, 5008, 5001],
}
const pair = { spell1Id: 4, spell2Id: 14 }
const create = 'createRunePage'
const update = 'updateRunePage'
const select = 'selectRunePage'
const set = 'setSummonerSpells'
const style = (id, allowed, key, first, second, third) => ({
  id, allowedSubStyles: [allowed],
  slots: [
    { type: 'kKeyStone', perks: [key] },
    ...[first, second, third].map((perks) => ({ type: 'kMixedRegularSplashable', perks })),
    ...[[5008, 5005], [5008, 5001], [5001, 5011]].map((perks) => ({ type: 'kStatMod', perks })),
  ],
})
let nextGame = 100
function fixture({ newPage = false, identity = puuid, gameId = ++nextGame, ...patch } = {}) {
  const owner = digest(identity)
  const signal = new AbortController()
  const request = {
    selection: { id: owner, server: 'NA1', match: { gameId: '88' } },
    account: owner, gameId: String(gameId), queueId: 420, phase: 'ChampSelect',
    position: 'middle', championId: 103,
    preset: structuredClone({ runes, spells: pair }),
    enabled: true, authorized: true, runesEnabled: true, spellsEnabled: true,
    stop: false, manualOverride: false, signal: signal.signal, isActive: () => true,
    ...(newPage ? {} : { pageId: 19 }), ...patch,
  }
  const own = { cellId: 0, assignedPosition: 'MIDDLE', puuid: identity, summonerId: 7, championId: 103 }
  const pick = { actorCellId: 0, type: 'pick', completed: true, championId: 103 }
  const userPage = { id: 1, name: '个人页', isEditable: true, isTemporary: false, isValid: true }
  const dedicated = { ...userPage, id: 19, name: 'RiftLens', primaryStyleId: 8100 }
  const data = {
    [current]: { puuid: identity, summonerId: 7, accountId: 8, summonerLevel: 30 },
    [phase]: 'ChampSelect',
    [flow]: { phase: 'ChampSelect', gameData: { gameId, queue: { id: 420, gameMode: 'CLASSIC' } } },
    [draft]: { gameId, queueId: 420, localPlayerCellId: 0, myTeam: [own], actions: [[pick]] },
    [mine]: { ...own, spell1Id: 7, spell2Id: 4 },
    [styles]: { schemaVersion: 2, styles: [
      style(8000, 8100, 8005, [9111], [9104], [8014]),
      style(8100, 8000, 8112, [8139, 8143], [8137], [8105]),
    ] },
    [spells]: [4, 14].map((id) => ({ id, gameModes: ['CLASSIC'], summonerLevel: 7 })),
    [inventory]: { canAddCustomPage: newPage, customPageCount: 1, ownedPageCount: 2 },
    [pages]: newPage ? [userPage] : [userPage, dedicated],
    [active]: userPage,
  }
  const calls = []
  const events = []
  const hooks = {}
  const read = async (path) => {
    events.push(path)
    assert.ok(Object.hasOwn(data, path), path)
    await hooks.read?.(path)
    return structuredClone(data[path])
  }
  const write = async (command) => {
    events.push(command.kind)
    calls.push(structuredClone(command))
    if (hooks.write) return hooks.write(command)
    return commit(command)
  }
  function commit(command) {
    const { kind, pageId, ...fields } = command
    if (kind === create) {
      data[pages].push({ ...userPage, ...fields, id: 31, isValid: false })
      return { id: 31, ignored: 'sensitive' }
    }
    const target = data[pages].find((entry) => entry.id === pageId)
    if (kind === update) Object.assign(target, fields, { isValid: true })
    else if (kind === select) data[active] = target
    else if (kind === set) Object.assign(data[mine], fields)
    else assert.fail('非白名单命令')
  }
  return { request, signal, data, own, pick, dedicated, userPage, read, write, commit,
    hooks, events, calls, kinds: () => calls.map((entry) => entry.kind),
    run: () => apply(read, write, request) }
}

test('默认全部关闭，无授权、接管、停止和断连均不读写', async () => {
  for (const [patch, state] of [
    [{ enabled: undefined }, 'disabled'], [{ enabled: false }, 'disabled'],
    [{ authorized: false }, 'denied'], [{ signal: undefined, isActive: undefined }, 'denied'], [{ manualOverride: true }, 'manual'],
    [{ stop: true }, 'stopped'], [{ isActive: () => false }, 'stopped'],
    [{ runesEnabled: false, spellsEnabled: false }, 'disabled'],
  ]) {
    const mock = fixture(patch)
    assert.equal((await mock.run()).runes.state, state)
    assert.deepEqual(mock.events, [])
  }
})

test('账号、锁定、局号、阶段、队列、位置、英雄任一缺失或冲突时零写', async () => {
  for (const change of [
    (mock) => { mock.data[current].puuid = 'different' },
    (mock) => { mock.request.account = 'a'.repeat(64) },
    (mock) => { mock.own.puuid = 'another' },
    (mock) => { mock.data[draft].myTeam.push(mock.own) },
    (mock) => { mock.pick.completed = false },
    (mock) => { delete mock.pick.completed },
    (mock) => { mock.pick.actorCellId = 1 },
    (mock) => { mock.pick.championId = 7 },
    (mock) => { mock.data[phase] = 'Lobby' },
    (mock) => { mock.data[flow].phase = 'InProgress' },
    (mock) => { mock.data[flow].gameData.gameId++ },
    (mock) => { mock.data[draft].gameId++ },
    (mock) => { delete mock.data[draft].queueId },
    (mock) => { delete mock.data[flow].gameData.queue.id },
    (mock) => { mock.data[draft].queueId = 440 },
    (mock) => { mock.data[flow].gameData.queue.id = 440 },
    (mock) => { mock.own.assignedPosition = 'TOP' },
    (mock) => { mock.own.assignedPosition = mock.request.position = '' },
    (mock) => { mock.own.championId = 7 },
    (mock) => { mock.request.queueId = 9999 },
  ]) {
    const mock = fixture()
    change(mock)
    assert.ok(['changed', 'unsupported', 'denied'].includes((await mock.run()).runes.state))
    assert.deepEqual(mock.kinds(), [])
    assert.ok(!mock.events.includes(styles))
  }
})

test('双开完整预检按实际槽位、碎片、技能模式与等级校验，任一非法零写', async () => {
  for (const change of [
    (mock) => { mock.request.preset.runes.subStyleId = 8000 },
    (mock) => { mock.data[styles].styles[0].allowedSubStyles = [] },
    (mock) => { mock.data[styles].styles[0].slots[1].type = 'other' },
    (mock) => { mock.request.preset.runes.selectedPerkIds.splice(1, 2, 9104, 9111) },
    (mock) => { mock.request.preset.runes.selectedPerkIds[5] = 8143 },
    (mock) => { mock.request.preset.runes.selectedPerkIds[4] = 8112 },
    (mock) => { mock.request.preset.runes.selectedPerkIds[8] = 5008 },
    (mock) => { mock.request.preset.runes.selectedPerkIds[0] = 0 },
    (mock) => { mock.data[spells][0].gameModes = ['ARAM'] },
    (mock) => { mock.data[spells][0].summonerLevel = 31 },
    (mock) => { mock.request.preset.spells.spell1Id = 14 },
    (mock) => { mock.request.preset.spells.spell2Id = 99 },
    (mock) => { mock.request.preset.spells.url = '/other' },
    (mock) => { mock.request.preset.runes.pageId = 1 },
    (mock) => { mock.request.payload = { method: 'DELETE' } },
  ]) {
    const mock = fixture()
    change(mock)
    const result = await mock.run()
    assert.ok([result.runes.state, result.spells.state].includes('invalid'))
    assert.deepEqual(mock.kinds(), [])
  }
})

test('未指定 pageId、同名用户页、非专页或不可编辑页不能覆盖，空位必须明确', async () => {
  for (const change of [
    (mock) => { delete mock.request.pageId },
    (mock) => { mock.request.pageId = 1 },
    (mock) => { mock.userPage.name = 'RiftLens' },
    (mock) => { mock.dedicated.isEditable = false },
    (mock) => { delete mock.dedicated.isEditable },
    (mock) => { mock.dedicated.isTemporary = true },
    (mock) => { mock.dedicated.name = '个人页' },
  ]) {
    const mock = fixture()
    mock.data[inventory].canAddCustomPage = true
    change(mock)
    assert.equal((await mock.run()).runes.state, 'denied')
    assert.deepEqual(mock.kinds(), [])
  }
  for (const patch of [
    { canAddCustomPage: false }, { customPageCount: 2 }, { isCustomPageCreationUnlocked: false },
    { canAddCustomPage: undefined },
  ]) {
    const mock = fixture({ newPage: true })
    Object.assign(mock.data[inventory], patch)
    assert.ok(['limited', 'unverified'].includes((await mock.run()).runes.state))
    assert.deepEqual(mock.kinds(), [])
  }
})

test('计划只有安全摘要，创建、更新、选页、D/F 四步串行且回读，旧页不变', async () => {
  const mock = fixture({ newPage: true })
  const original = structuredClone(mock.userPage)
  const plan = await preview(mock.read, mock.request)
  assert.deepEqual(plan.steps, [create, update, select, set])
  assert.deepEqual(mock.kinds(), [])
  mock.events.length = 0
  const result = await mock.run()
  assert.deepEqual(mock.calls, [
    { kind: create, name: 'RiftLens', primaryStyleId: 8000 },
    { kind: update, name: 'RiftLens', pageId: 31, ...runes },
    { kind: select, pageId: 31 },
    { kind: set, ...pair },
  ])
  assert.deepEqual(mock.userPage, original)
  assert.deepEqual(mock.data[active].selectedPerkIds, runes.selectedPerkIds)
  assert.equal(mock.data[active].id, 31)
  for (const part of [result.runes, result.spells])
    assert.deepEqual(part, { state: 'ready', applied: true, verification: 'verified' })
  for (const [index, kind] of plan.steps.entries()) {
    const offset = mock.events.indexOf(kind)
    const next = mock.events.indexOf(plan.steps[index + 1])
    const between = mock.events.slice(offset + 1, next < 0 ? undefined : next)
    assert.deepEqual(mock.events.slice(offset - 8, offset), [current, phase, flow, draft, pages, active, mine, phase])
    assert.deepEqual(between.slice(0, 4), [current, phase, flow, draft])
    assert.ok(between.includes(kind === set ? mine : active))
    if (kind !== set) assert.ok(between.includes(pages))
  }
  assert.doesNotMatch(JSON.stringify({ plan, result }), new RegExp([account, puuid, 'sensitive', 'gameId', 'url'].join('|')))
})

test('专页双开 3 写，单项 1 至 2 写，目标已匹配 0 写', async () => {
  for (const [patch, expected] of [
    [{}, [update, select, set]], [{ spellsEnabled: false }, [update, select]],
    [{ runesEnabled: false }, [set]],
  ]) {
    const mock = fixture(patch)
    await mock.run()
    assert.deepEqual(mock.kinds(), expected)
  }
  const mock = fixture()
  Object.assign(mock.dedicated, runes)
  Object.assign(mock.data[mine], pair)
  mock.data[active] = mock.dedicated
  const result = await mock.run()
  assert.equal(result.spells.verification, 'unchanged')
  assert.equal(result.runes.verification, 'unchanged')
  assert.deepEqual(mock.kinds(), [])
})

test('异步读取期间撤权、停用、断连、停止和手动接管，迟到读取一律零写', async () => {
  for (const [change, state] of [
    [(mock) => { mock.request.authorized = false }, 'denied'],
    [(mock) => { mock.request.enabled = false }, 'disabled'],
    [(mock) => { mock.request.runesEnabled = false }, 'changed'],
    [(mock) => { mock.request.spellsEnabled = false }, 'changed'],
    [(mock) => { mock.request.stop = true }, 'stopped'],
    [(mock) => { mock.request.manualOverride = true }, 'manual'],
    [(mock) => { mock.signal.abort() }, 'stopped'],
    [(mock) => { mock.connected = false }, 'stopped'],
  ]) {
    const mock = fixture()
    mock.connected = true
    mock.request.isActive = () => mock.connected
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    let count = 0
    mock.hooks.read = (path) => {
      if (path !== draft || ++count !== 4) return
      entered.resolve()
      return release.promise
    }
    const pending = mock.run()
    await entered.promise
    change(mock)
    release.resolve()
    assert.equal((await pending).runes.state, state)
    assert.deepEqual(mock.kinds(), [])
    assert.equal(mock.events.at(-1), draft)
  }
})

test('新建返回后切局、换号、撤销、断线或返回旧 ID 均止于 1 写', async () => {
  for (const change of [
    (mock) => { mock.data[draft].gameId++ },
    (mock) => { mock.data[current].accountId++ },
    (mock) => { mock.data[phase] = 'InProgress' },
    (mock) => { mock.pick.completed = false },
    (mock) => { mock.request.authorized = false },
    (mock) => { mock.request.manualOverride = true },
    (mock) => { mock.signal.abort() },
    (mock) => { mock.connected = false },
    () => ({ id: 1 }),
    () => ({ id: '../7' }),
    () => ({ id: 34 }),
  ]) {
    const mock = fixture({ newPage: true })
    mock.connected = true
    mock.request.isActive = () => mock.connected
    mock.hooks.write = async (command) => {
      const response = mock.commit(command)
      await Promise.resolve()
      return change(mock) ?? response
    }
    const result = await mock.run()
    assert.deepEqual(mock.kinds(), [create])
    assert.equal(result.runes.applied, false)
    assert.equal(result.runes.verification, 'unverified')
    assert.equal(result.spells.state, 'stopped')
  }
})

test('写前专页内容、选页、D/F 被手动调整或空位消失均零写', async () => {
  for (const [path, change] of [
    [pages, (mock) => { mock.dedicated.selectedPerkIds = [9111] }],
    [active, (mock) => { mock.data[active] = mock.dedicated }],
    [mine, (mock) => { mock.data[mine].spell1Id = 12 }],
    [inventory, (mock) => { mock.data[inventory].canAddCustomPage = false }],
  ]) {
    const mock = fixture({ newPage: path === inventory })
    let count = 0
    mock.hooks.read = (next) => {
      if (path === next && ++count === 2) change(mock)
    }
    assert.equal((await mock.run()).runes.state, path === inventory ? 'limited' : 'manual')
    assert.deepEqual(mock.kinds(), [])
  }
})

test('各步被明确拒绝只尝试一次，保留分项成功与部分生效，无重试', async () => {
  const order = [create, update, select, set]
  for (const [index, fail] of order.entries()) {
    const mock = fixture({ newPage: true })
    mock.hooks.write = (command) => {
      if (command.kind === fail) throw new LobbyError('badRequest', new Error('sensitive'))
      return mock.commit(command)
    }
    const result = await mock.run()
    assert.equal(result.runes.applied, index > 0)
    assert.equal(result.runes.state, index === 0 ? 'write-failed' : fail === set ? 'ready' : 'partial')
    assert.equal(result.spells.state, fail === set ? 'write-failed' : 'stopped')
    assert.equal((fail === set ? result.spells : result.runes).verification, 'write-failed')
    assert.doesNotMatch(JSON.stringify(result), /sensitive/)
    assert.equal((await mock.run()).runes.state, 'stopped')
    assert.deepEqual(mock.kinds(), order.slice(0, index + 1))
  }
})

test('更新回读断连、选页 ID 或内容不符、D/F 不符均禁止重试并标明未核实', async () => {
  for (const fail of ['disconnect', 'id', 'content', 'spells']) {
    const mock = fixture()
    mock.hooks.read = (path) => {
      if (fail === 'disconnect' && path === pages && mock.calls.length) throw new Error('offline')
      if (path === active && mock.calls.length === 2) {
        if (fail === 'id') mock.data[active] = mock.userPage
        if (fail === 'content') mock.data[active] = { ...mock.dedicated, selectedPerkIds: [1] }
      }
      if (fail === 'spells' && path === mine && mock.calls.length === 3)
        Object.assign(mock.data[mine], { spell1Id: 14, spell2Id: 4 })
    }
    const result = await mock.run()
    const failed = fail === 'spells' ? result.spells : result.runes
    assert.equal(failed.verification, 'unverified')
    assert.equal(failed.state, ['id', 'content'].includes(fail) ? 'partial' : 'unverified')
    if (fail === 'spells') assert.equal(result.runes.applied, true)
    else assert.equal(result.spells.state, 'stopped')
    await mock.run()
    assert.deepEqual(mock.kinds(), fail === 'spells' ? [update, select, set] :
      fail === 'disconnect' ? [update] : [update, select])
  }
})

test('并发轮询即使更换回调也只有 3 写，同一局变更英雄和手动调整后不再触发', async () => {
  const mock = fixture()
  const results = await Promise.all(Array.from({ length: 10 }, () =>
    apply((path) => mock.read(path), (command) => mock.write(command), { ...mock.request })))
  assert.equal(results.filter((result) => result.runes.applied).length, 1)
  assert.equal(results.filter((result) => result.runes.state === 'stopped').length, 9)
  mock.request.championId = mock.own.championId = mock.pick.championId = mock.data[mine].championId = 7
  mock.data[mine].spell1Id = 12
  assert.equal((await mock.run()).spells.state, 'stopped')
  assert.deepEqual(mock.kinds(), [update, select, set])
})

test('停止形成栅栏，并发停止后迟到创建结果不能触发下一步，仅 1 写', async () => {
  const mock = fixture({ newPage: true })
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  mock.hooks.write = (command) => {
    entered.resolve(mock.commit(command))
    return release.promise
  }
  const pending = mock.run()
  const created = await entered.promise
  const stop = await apply(mock.read, mock.write, { ...mock.request, stop: true })
  assert.equal(stop.runes.state, 'stopped')
  release.resolve(created)
  assert.equal((await pending).runes.state, 'stopped')
  assert.equal((await mock.run()).runes.state, 'stopped')
  assert.deepEqual(mock.kinds(), [create])
  assert.equal(mock.events.at(-1), create)
})

test('当前个人页已经匹配，无须新建、更新或切换，0 写', async () => {
  const mock = fixture({ newPage: true })
  Object.assign(mock.userPage, runes)
  Object.assign(mock.data[mine], pair)
  const result = await mock.run()
  assert.equal(result.runes.verification, 'unchanged')
  assert.deepEqual(mock.kinds(), [])
})

test('更新专页期间编辑原选中页，已核实专页更新，止于 1 写', async () => {
  const mock = fixture()
  mock.hooks.write = (command) => {
    mock.commit(command)
    mock.userPage.lastModified = 123
  }
  const result = await mock.run()
  assert.deepEqual(mock.kinds(), [update])
  assert.deepEqual(result.runes, { state: 'partial', applied: true, verification: 'verified' })
  assert.equal(result.spells.state, 'stopped')
})

test('单独提供 AbortSignal 或 isActive 也能停住迟到回读，仅 1 写', async () => {
  for (const signalOnly of [true, false]) {
    const mock = fixture()
    let connected = true
    if (signalOnly) delete mock.request.isActive
    else {
      delete mock.request.signal
      mock.request.isActive = () => connected
    }
    mock.hooks.read = (path) => {
      if (mock.calls.length === 1 && path === pages) {
        connected = false
        mock.signal.abort()
      }
    }
    const result = await mock.run()
    assert.equal(result.runes.state, 'stopped')
    assert.equal(result.runes.verification, 'unverified')
    assert.deepEqual(mock.kinds(), [update])
    assert.equal(mock.events.at(-1), pages)
  }
})

test('最后一次选人快照或技能回读发现用户改了 D/F 必须停止', async () => {
  for (const source of ['both', 'own', 'selection']) {
    const mock = fixture({ runesEnabled: false, preset: { spells: pair } })
    let reads = 0
    mock.hooks.read = path => {
      if (path !== draft || ++reads !== 4) return
      const manual = { spell1Id: 12, spell2Id: 4 }
      if (source !== 'own') Object.assign(mock.data[mine], manual)
      if (source !== 'selection') Object.assign(mock.own, manual)
    }
    assert.equal((await mock.run()).spells.state, 'manual')
    assert.deepEqual(mock.kinds(), [])
    if (source !== 'own') assert.equal(mock.data[mine].spell1Id, 12)
  }
})

test('专页回读无效、创建期间被改动均止于第一步，不切页也不改 D/F', async () => {
  for (const mode of ['invalid', 'new-sparse', 'new-revised']) {
    const mock = fixture({ newPage: mode !== 'invalid' })
    mock.hooks.write = command => {
      const response = mock.commit(command)
      if (command.kind === update) mock.dedicated.isValid = false
      if (command.kind === create) {
        const created = mock.data[pages].at(-1)
        const snapshot = structuredClone({ ...created, selectedPerkIds: [0,0], lastModified: 3 })
        Object.assign(created, { selectedPerkIds: [5008, 5001], lastModified: 4 })
        if (mode === 'new-revised') return snapshot
      }
      return response
    }
    const result = await mock.run()
    assert.deepEqual(mock.kinds(), [mode === 'invalid' ? update : create])
    assert.equal(result.runes.verification, 'unverified')
    assert.equal(mock.data[active].id, 1)
    assert.equal(mock.data[mine].spell1Id, 7)
  }
})

test('授权时的专页快照与锁定后不一致时不能覆盖', async () => {
  const mock = fixture()
  mock.data[active] = mock.dedicated
  Object.assign(mock.dedicated, structuredClone(runes), { lastModified: 15 })
  mock.request.pageRevision = pageGrant(mock.data[pages]).revision
  mock.dedicated.selectedPerkIds[8] = 5011
  assert.equal((await mock.run()).runes.state, 'manual')
  assert.deepEqual(mock.kinds(), [])
})

function onThirdRead(mock, path, change) {
  let reads = 0
  mock.hooks.read = (next) => {
    if (path === next && ++reads === 3) change(mock)
  }
}

for (const [path, patch, part] of [
  [pages, { spellsEnabled: false }, 'runes'],
  [mine, { runesEnabled: false }, 'spells'],
  [active, { newPage: true }, 'runes'],
  [mine, {}, 'runes'],
]) {
  test('第三次读取 ' + path + ' 时退回大厅，' + part + ' 写入前中止', async () => {
    const mock = fixture(patch)
    onThirdRead(mock, path, () => { mock.data[phase] = 'Lobby' })
    const result = await mock.run()
    assert.equal(mock.data[phase], 'Lobby')
    assert.deepEqual(mock.kinds(), [])
    assert.equal(result[part].state, 'changed')
    assert.equal(result[part].applied, false)
  })
}

test('第三次读取期间换号、切局、解锁或手改另一项，不能以旧快照继续写', async () => {
  for (const [path, state, change] of [
    [mine, 'changed', (mock) => { mock.data[current].puuid = 'changed' }],
    [pages, 'changed', (mock) => { mock.data[flow].gameData.gameId++ }],
    [mine, 'changed', (mock) => { mock.pick.completed = false }],
    [mine, 'manual', (mock) => { mock.dedicated.lastModified = 2 }],
    [mine, 'manual', (mock) => { mock.data[active] = mock.dedicated }],
    [pages, 'manual', (mock) => { mock.data[mine].spell1Id = 12 }],
    [mine, 'manual', (mock) => { mock.own.spell1Id = 12 }],
  ]) {
    const mock = fixture()
    onThirdRead(mock, path, change)
    const result = await mock.run()
    assert.deepEqual(mock.kinds(), [])
    assert.equal(result.runes.state, state)
  }
})

test('专页或当前页内容符合目标但未明确有效，预览与应用均不选页、不写技能', async () => {
  for (const source of ['dedicated', 'current', 'active', 'invalid']) {
    const mock = fixture()
    Object.assign(mock.dedicated, runes)
    if (source !== 'dedicated') mock.data[active] = mock.dedicated
    if (source === 'active') mock.data[active] = structuredClone(mock.dedicated)
    if (source === 'invalid') mock.dedicated.isValid = false
    else if (source === 'active') delete mock.data[active].isValid
    else delete mock.dedicated.isValid
    const plan = await preview(mock.read, mock.request)
    assert.deepEqual(plan.steps, [], source)
    assert.equal(plan.runes.verification, 'unverified', source)
    const result = await mock.run()
    assert.deepEqual(mock.kinds(), [], source)
    assert.equal(result.runes.state, 'unverified', source)
    assert.equal(result.spells.state, 'stopped', source)
  }
})

for (const [kind, writes] of [
  [create, [create]], [update, [update]], [select, [update, select]],
]) {
  test(kind + ' 回读缺 isValid 时不标记核实，不发后续命令', async () => {
    const mock = fixture({ newPage: kind === create })
    mock.hooks.write = (command) => {
      const response = mock.commit(command)
      if (command.kind === kind) delete mock.data[pages].at(-1).isValid
      return response
    }
    const result = await mock.run()
    assert.deepEqual(mock.kinds(), writes)
    assert.equal(result.runes.verification, 'unverified')
    assert.equal(result.runes.state, kind === select ? 'partial' : 'unverified')
    assert.equal(result.spells.state, 'stopped')
  })
}

test('已选中页的有效性在写技能前消失，撤回原先的已匹配结论', async () => {
  const mock = fixture()
  Object.assign(mock.dedicated, runes)
  mock.data[active] = mock.dedicated
  onThirdRead(mock, pages, () => { delete mock.dedicated.isValid })
  const result = await mock.run()
  assert.deepEqual(mock.kinds(), [])
  assert.equal(result.runes.verification, 'unverified')
  assert.equal(result.spells.state, 'stopped')
})

test('按队列和实时模式校验 D/F，模式缺失或冲突时不跨模式回退', async () => {
  const cases = [
    [420, undefined, 'CLASSIC', true],
    [420, 'SWIFTPLAY', 'SWIFTPLAY', false],
    [480, 'SWIFTPLAY', 'SWIFTPLAY', true],
    [480, 'SWIFTPLAY', 'CLASSIC', false],
    [480, 'CLASSIC', 'CLASSIC', false],
    [480, undefined, 'CLASSIC', false],
    [900, 'URF', 'URF', false],
    [1900, 'URF', 'URF', true],
    [1900, 'CLASSIC', 'CLASSIC', false],
    [1900, undefined, 'URF', false],
    [9999, 'CLASSIC', 'CLASSIC', false],
  ]
  for (const queueId of [830, 840, 850, 870, 880, 890]) {
    cases.push([queueId, 'CLASSIC', 'CLASSIC', queueId >= 870])
    cases.push([queueId, 'ARAM', 'ARAM', false])
    cases.push([queueId, undefined, 'CLASSIC', false])
  }
  for (const [queueId, gameMode, spellMode, allowed] of cases) {
    const mock = fixture({ queueId })
    mock.data[draft].queueId = queueId
    mock.data[flow].gameData.queue = { id: queueId, gameMode }
    for (const spell of mock.data[spells]) spell.gameModes = [spellMode]
    const result = await mock.run()
    const label = [queueId, gameMode, spellMode].join('/')
    assert.deepEqual(mock.kinds(), allowed ? [update, select, set] : [], label)
    assert.equal(result.spells.verification === 'verified', allowed, label)
  }
})

test('实时地图与队列模式冲突或模式在写前发生变化，即使技能兼容也不能写', async () => {
  for (const change of [
    (mock) => { mock.data[flow].map = { gameMode: 'SWIFTPLAY' } },
    (mock) => { mock.data[flow].gameData.queue.gameMode = 'ARAM' },
    (mock) => { mock.data[flow].gameData.queue.gameMode = 'UNKNOWN' },
  ]) {
    const mock = fixture()
    for (const spell of mock.data[spells]) spell.gameModes.push('SWIFTPLAY', 'ARAM')
    onThirdRead(mock, mine, change)
    await mock.run()
    assert.deepEqual(mock.kinds(), [])
  }
})

for (const [step, expected, state] of [
  [create, [create], 'unverified'],
  [update, [create, update], 'partial'],
  [select, [create, update, select], 'partial'],
  [set, [create, update, select, set], 'unverified'],
]) {
  test(step + ' 已发送后回执不明，仅保留此前核实的步骤，不重试', async () => {
    for (const reason of [
      'timeout', 'unreachable', 'unavailable', 'reset', 'unknown', 'payload', 'conflict',
    ]) {
      const mock = fixture({ newPage: true })
      mock.hooks.write = (command) => {
        const response = mock.commit(command)
        if (command.kind !== step) return response
        if (reason === 'payload') return { state: 'unknown', detail: 'sensitive' }
        if (reason === 'conflict') {
          const echo = command.kind === set ? pair : mock.data[pages].at(-1)
          return { ...echo, state: 'unknown', errorCode: 'sensitive' }
        }
        if (reason === 'unknown') throw new Error('sensitive')
        if (reason === 'reset') throw Object.assign(new Error('sensitive'), { code: 'ECONNRESET' })
        throw new LobbyError(reason, new Error('sensitive'))
      }
      const result = await mock.run()
      const affected = step === set ? result.spells : result.runes
      assert.deepEqual(affected, {
        state, verification: 'unverified', applied: state === 'partial',
      }, reason)
      if (step === set)
        assert.deepEqual(result.runes, { state: 'ready', applied: true, verification: 'verified' })
      else assert.equal(result.spells.state, 'stopped')
      assert.doesNotMatch(JSON.stringify(result), /sensitive|ECONNRESET/)
      assert.equal((await mock.run()).runes.state, 'stopped')
      assert.deepEqual(mock.kinds(), expected, reason)
    }
  })
}

test('单开符文或技能超时，已发出的命令不误报失败，不重试', async () => {
  for (const isSpells of [true, false]) {
    const mock = fixture({ runesEnabled: !isSpells, spellsEnabled: isSpells })
    mock.hooks.write = () => {
      mock.signal.abort(new DOMException('操作超时', 'TimeoutError'))
      throw new LobbyError('timeout')
    }
    const result = await mock.run()
    assert.deepEqual(isSpells ? result.spells : result.runes,
      { state: 'unverified', applied: false, verification: 'unverified' })
    assert.equal((isSpells ? result.runes : result.spells).state, 'disabled')
    await apply(mock.read, mock.write, { ...mock.request, signal: new AbortController().signal })
    assert.deepEqual(mock.kinds(), isSpells ? [set] : [update])
  }
})

test('单开技能区分明确拒绝、限流和未知异常，只有明确拒绝才标记写入失败', async () => {
  for (const [issue, state] of [
    ['denied', 'denied'], ['limited', 'limited'], ['badRequest', 'write-failed'],
    ['missing', 'write-failed'], ['false', 'write-failed'], ['certificate', 'unverified'],
    ['unexpected', 'unverified'], ['empty-object', 'unverified'],
  ]) {
    const mock = fixture({ runesEnabled: false })
    mock.hooks.write = (command) => {
      if (issue === 'false') return false
      if (issue === 'unexpected') throw new Error('denied')
      if (issue === 'empty-object') {
        mock.commit(command)
        return {}
      }
      throw new LobbyError(issue)
    }
    const result = await mock.run()
    assert.deepEqual(result.spells, {
      state, verification: state === 'unverified' ? 'unverified' : 'write-failed', applied: false,
    }, issue)
    await mock.run()
    assert.deepEqual(mock.kinds(), [set])
  }
})

test('两个账号锁定同一局时申请互不影响，原账号换回调仍不能重发', async () => {
  const gameId = ++nextGame
  const first = fixture({ identity: 'fixture-alpha', gameId, runesEnabled: false })
  const second = fixture({ identity: 'fixture-beta', gameId, runesEnabled: false })
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  first.hooks.write = async () => {
    entered.resolve()
    await release.promise
    throw new LobbyError('timeout')
  }
  const pending = first.run()
  await entered.promise
  try {
    const other = await second.run()
    assert.equal(other.spells.verification, 'verified')
    assert.equal((await first.run()).spells.state, 'stopped')
  } finally {
    release.resolve()
  }
  assert.equal((await pending).spells.state, 'unverified')
  for (const mock of [first, second]) {
    const repeat = await apply(mock.read, (command) => mock.write(command),
      { ...mock.request, gameId: String(gameId) })
    assert.equal(repeat.spells.state, 'stopped')
    assert.deepEqual(mock.kinds(), [set])
  }
})

test('写端返回或等待回读时已超时，保留未核实状态并阻止后续写入', async () => {
  for (const stage of ['receipt', 'readback']) {
    const mock = fixture()
    const expire = () => mock.signal.abort(new DOMException('deadline', 'TimeoutError'))
    mock.hooks.write = (command) => {
      mock.commit(command)
      if (stage === 'receipt') expire()
    }
    mock.hooks.read = (path) => {
      if (stage === 'readback' && mock.calls.length && path === pages) expire()
    }
    const result = await mock.run()
    assert.deepEqual(result.runes, { state: 'unverified', applied: false, verification: 'unverified' })
    assert.equal(result.spells.state, 'stopped')
    assert.equal(mock.events.at(-1), stage === 'receipt' ? update : pages)
    assert.deepEqual(mock.kinds(), [update])
  }
})

test('空正文、成功标志或对应资源回执仍需独立回读，拒绝矛盾与无法识别的回执', async () => {
  for (const receipt of ['echo', 'empty', 'success', 'wrong-page', 'no-change', 'unknown']) {
    const mock = fixture()
    mock.hooks.write = (command) => {
      if (receipt !== 'no-change') mock.commit(command)
      if (receipt === 'unknown') return null
      if (receipt === 'empty') return ''
      if (receipt === 'success') return true
      if (receipt === 'wrong-page') return { ...mock.dedicated, id: 7 }
      if (command.kind === select) return command.pageId
      if (command.kind === set) return { ...pair }
      return { ...mock.dedicated, ...runes }
    }
    const result = await mock.run()
    if (['echo', 'empty', 'success'].includes(receipt)) {
      assert.deepEqual(mock.kinds(), [update, select, set], receipt)
      assert.equal(result.runes.verification, 'verified')
      assert.equal(result.spells.verification, 'verified')
    } else {
      assert.deepEqual(mock.kinds(), [update], receipt)
      assert.equal(result.runes.verification, 'unverified')
      assert.equal(result.spells.state, 'stopped')
    }
  }
})
