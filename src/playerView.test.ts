import assert from 'node:assert/strict'
import test from 'node:test'

import { demo } from './matches.ts'
import {
  checkedPage,
  playerTab,
  previewPlayer,
  rankText,
  samplePlayers,
} from './playerView.ts'
import { centerGames } from './teamStats.ts'

test('演示玩家页复用同一局事件来源，每位参赛者为独立视角且禁止昵称定位', () => {
  const own = demo()
  const original = centerGames(
    own,
    previewPlayer({ key: 'self', name: '本人', page: 0 }, own).boards,
  )
  const targets = samplePlayers()
  assert.equal(targets.length, 9)
  for (const tab of targets) {
    const page = previewPlayer(tab, own)
    const rows = centerGames(page.matches, page.boards, true)
    assert.equal(rows.length, own.length)
    for (const [index, row] of rows.entries()) {
      assert.equal(row.board?.self.playerKey, tab.key)
      assert.equal(row.board?.self.viewLabel, 'TA')
      assert.equal(
        row.board?.mvp?.playerKey,
        original[index].board?.mvp?.playerKey,
      )
      assert.equal(
        row.match.win,
        row.board?.self.team === 100 ? own[index].win : !own[index].win,
      )
    }
  }
  assert.equal(
    playerTab({ name: targets[0].name, isSelf: false, championId: 103 }),
    null,
  )
})
test('重复局按字符串键消除，缺失段位不能伪装为未定级，真实零胜点保留', () => {
  const [first, second] = demo()
  const sample = {
    state: 'ready' as const,
    name: '演示',
    hasMore: false,
    matches: [first, second, second].map((match) => ({
      ...match,
      gameId: String(match.gameId),
    })),
  }
  const result = checkedPage(sample, [String(first.gameId)])
  assert.equal(result.matches.length, 1)
  assert.equal(result.matches[0].gameId, String(second.gameId))
  assert.equal(rankText(null), '—')
  assert.equal(
    rankText({ tier: 'GOLD', division: 'IV', lp: 0, wins: null, losses: null }),
    '荣耀黄金 IV 0 胜点',
  )
})
