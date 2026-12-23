export const profile = { puuid: 'sample-self', summonerId: 55, accountId: 24 }
export function game(gameId = 10, championId = 103, platformId = 'HN10') {
  return {
    gameId,
    queueId: 420,
    gameCreation: 1700000000000 + gameId * 60000,
    gameDuration: 1250,
    platformId,
    endOfGameResult: 'GameComplete',
    participantIdentities: [
      { participantId: 5, player: { ...profile, gameName: 'never-persist' } },
    ],
    participants: [
      {
        participantId: 5,
        teamId: 100,
        championId,
        timeline: { lane: 'MIDDLE', role: 'SOLO' },
        stats: {
          kills: 6,
          deaths: 3,
          assists: 8,
          win: true,
          totalMinionsKilled: 170,
          neutralMinionsKilled: 10,
          visionScore: 0,
          damageDealtToTurrets: 9,
          totalDamageDealtToChampions: 16500,
          goldEarned: 8000,
        },
      },
    ],
  }
}
export function history(games, platformId = 'HN10') {
  return { accountId: 55, platformId, games: { games } }
}
