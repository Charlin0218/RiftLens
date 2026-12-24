import assert from 'node:assert/strict'
import test from 'node:test'
import { objectives, playerDetails } from '../desktop-build/boxscore.cjs'

test('详情只传递允许的统计、符文和参赛者编号，空缺不会变为零', () => {
  const { detail } = playerDetails(2, 'JUNGLE', {
    goldSpent: 0,
    physicalDamageDealtToChampions: 9876,
    carry: 'private',
    perk0: 8112,
    perk0Var1: 0,
    perk0Var2: 356,
    perk1: 0,
    wardsPlaced: -1,
    wardsKilled: 0.5,
    firstBloodKill: false,
    statPerk0: 5008,
  })
  assert.deepEqual(detail.stats, {
    goldSpent: 0,
    physicalDamageDealtToChampions: 9876,
  })
  assert.equal(detail.firstBlood, false)
  assert.equal(detail.firstTower, null)
  assert.deepEqual(detail.shards, [5008, null, null])
  assert.deepEqual(detail.runes[0], { id: 8112, values: [0, 356, null] })
  assert.equal(detail.runes[1].id, null)
  assert.doesNotMatch(JSON.stringify(detail), /private/)
})
test('团队资源以唯一 teamId 关联，匿名及无效禁用不生成英雄', () => {
  const data = objectives(
    [
      {
        teamId: 200,
        bans: [null, { championId: -1 }, { championId: 103 }],
        dragonKills: 0,
        towerKills: 6,
      },
      { teamId: 100 },
      { teamId: 100 },
    ],
    new Set([100, 200]),
  )
  assert.equal(data.objectives[100], undefined)
  assert.deepEqual(data.objectives[200], {
    dragons: 0,
    towers: 6,
    inhibitors: null,
    grubs: null,
    barons: null,
    heralds: null,
    bans: [103],
  })
})
