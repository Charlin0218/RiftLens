import assert from 'node:assert/strict'
import test from 'node:test'

import { scheduleHistoryRefresh } from '../desktop-build/history-refresh.cjs'

function watch(context, mode = 'auto') {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const events = { count: 0 }
  const provider = {
    async observePhases(signal, change, lost) {
      Object.assign(events, { signal, change, lost })
      if (mode === 'unavailable') throw new Error('synthetic')
    },
  }
  const stop = scheduleHistoryRefresh(
    () => {
      events.count++
    },
    mode === 'manual' ? undefined : provider,
  )
  context.after(stop)
  return { events, stop, tick: (ms) => context.mock.timers.tick(ms) }
}

test('重复结算和邻近的定时刷新只触发一次，下一局可再次刷新', (context) => {
  const { events, tick } = watch(context)
  events.change('Lobby')
  tick(59_000)
  assert.equal(events.count, 0)
  events.change('InProgress')
  events.change('PreEndOfGame')
  events.change('EndOfGame')
  events.change('EndOfGame')
  tick(1499)
  assert.equal(events.count, 0)
  tick(1)
  assert.equal(events.count, 1)
  events.change('Lobby')
  events.change('EndOfGame')
  tick(2000)
  assert.equal(events.count, 1)
  events.change('InProgress')
  events.change('WaitingForStats')
  events.change('Lobby')
  tick(1500)
  assert.equal(events.count, 2)
  tick(60_000)
  assert.equal(events.count, 3)
})

test('手动断开撤销订阅、结算延时和定时器，忽略迟到事件', (context) => {
  const { events, tick, stop } = watch(context)
  events.change('EndOfGame')
  stop()
  assert.ok(events.signal.aborted)
  events.change('GameStart')
  events.change('EndOfGame')
  tick(90_000)
  assert.equal(events.count, 0)
})

for (const mode of ['manual', 'unavailable', 'lost']) {
  test('保持每分钟读取战绩 ' + mode, async (context) => {
    const { events, tick } = watch(context, mode)
    if (mode === 'lost') events.lost()
    await Promise.resolve()
    if (mode === 'manual') assert.equal(events.signal, undefined)
    else assert.ok(events.signal.aborted)
    events.change?.('EndOfGame')
    tick(59_999)
    assert.equal(events.count, 0)
    tick(1)
    assert.equal(events.count, 1)
  })
}
