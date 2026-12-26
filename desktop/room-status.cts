import { z } from 'zod'

import { matchesPlatform, profile } from './history.cjs'
import type { Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

type Owner = NonNullable<ReturnType<typeof profile>>
const phases = z.enum(['None', 'Lobby', 'Matchmaking', 'ReadyCheck'])
const identifier = z.string().max(128).regex(/^\S+$/)
const regionFields = z.object({
  platformId: z.unknown().optional(),
  currentPlatformId: z.unknown().optional(),
})
const member = regionFields.extend({
  puuid: identifier.refine((value) => profile({ puuid: value }) !== null),
  summonerId: z
    .union([z.int().positive(), z.string().regex(/^[1-9]\d{0,19}$/)])
    .optional(),
  isLeader: z.boolean().optional(),
  isSpectator: z.literal(false).optional(),
  isBot: z.literal(false).optional(),
})
const roomSchema = z.object({
  partyId: identifier,
  localMember: member,
  members: z.array(member).min(1).max(24),
  invitations: z.unknown().optional(),
  gameConfig: regionFields.extend({ queueId: z.int().nonnegative() }),
})
const invitations = z
  .array(
    z.object({
      invitationId: identifier,
      state: z.enum([
        'Pending',
        'Accepted',
        'Declined',
        'Joined',
        'Requested',
        'OnHold',
        'Kicked',
        'Error',
      ]),
    }),
  )
  .max(500)
const searching = z.object({
  lobbyId: identifier,
  queueId: z.int().positive(),
  isCurrentlyInQueue: z.literal(true),
  searchState: z.literal('Searching'),
  timeInQueue: z.unknown().optional(),
  estimatedQueueTime: z.unknown().optional(),
})

// A missing resource supplies no evidence of a zero count. Only an actual
// list can do that. No invitation IDs, account IDs or party IDs cross IPC.
function pendingCount(value: unknown) {
  const rows = invitations.safeParse(value).data
  if (
    !rows ||
    new Set(rows.map((row) => row.invitationId)).size !== rows.length
  )
    return null
  return rows.filter((row) => row.state === 'Pending').length
}

function ownerSeat(room: z.infer<typeof roomSchema>, owner: Owner) {
  const { members, localMember } = room
  const self = members.find((player) => player.puuid === owner.puuid)
  if (!self || localMember.puuid !== owner.puuid) return null
  if (new Set(members.map((player) => player.puuid)).size !== members.length)
    return null
  const ownerIds = [owner.summoner, self.summonerId, localMember.summonerId]
    .filter((value) => value != null)
    .map(String)
  if (new Set(ownerIds).size > 1) return null
  const seen = new Set(ownerIds)
  for (const player of members) {
    if (player === self || player.summonerId === undefined) continue
    const id = String(player.summonerId)
    if (seen.has(id)) return null
    seen.add(id)
  }
  return self
}

function inspectRoom(value: unknown, owner: Owner, server: string) {
  const room = roomSchema.safeParse(value).data
  if (!room) return null
  const { members, localMember } = room
  if (
    ![value, room.gameConfig, localMember, ...members].every((entry) =>
      matchesPlatform(entry, server),
    )
  )
    return null
  const self = ownerSeat(room, owner)
  if (!self) return null
  const leaderKnown =
    members.every((player) => player.isLeader !== undefined) &&
    members.filter((player) => player.isLeader).length === 1 &&
    localMember.isLeader === self.isLeader
  return {
    party: room.partyId,
    queueId: room.gameConfig.queueId,
    memberCount: members.length,
    isLeader: leaderKnown ? (self.isLeader ?? null) : null,
    sentCount: pendingCount(room.invitations),
  }
}

function seconds(value: unknown) {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    Number.isSafeInteger(Math.floor(value))
    ? Math.floor(value)
    : null
}

async function optionalResource(read: Read, path: string) {
  try {
    return await read(path)
  } catch (reason) {
    if (
      reason instanceof LobbyError &&
      (reason.issue === 'missing' || reason.issue === 'denied')
    ) {
      if (reason.issue === 'denied')
        console.warn('大厅拒绝读取房间摘要资源', path)
      return null
    }
    throw reason
  }
}

// Called inside the roster's before/after owner check. No additional polling
// loop, grants or write operations are introduced by the room view.
export async function readRoomStatus(
  read: Read,
  phase: unknown,
  owner: Owner,
  server: string,
) {
  const stage = phases.safeParse(phase).data
  if (!stage) return null
  const received = await optionalResource(
    read,
    '/lol-lobby/v2/received-invitations',
  )
  const rawSearch =
    stage === 'Matchmaking'
      ? await optionalResource(read, '/lol-matchmaking/v1/search')
      : null
  const room =
    stage === 'None'
      ? null
      : inspectRoom(
          await optionalResource(read, '/lol-lobby/v2/lobby'),
          owner,
          server,
        )
  if ((await read('/lol-gameflow/v1/gameflow-phase')) !== stage) return null
  const search = searching.safeParse(rawSearch).data
  const sameQueue =
    search &&
    room &&
    search.lobbyId === room.party &&
    search.queueId === room.queueId &&
    matchesPlatform(rawSearch, server)
  return {
    phase: stage,
    queueId: room?.queueId ?? null,
    memberCount: room?.memberCount ?? null,
    isLeader: room?.isLeader ?? null,
    sentCount: room?.sentCount ?? null,
    receivedCount: pendingCount(received),
    timeInQueue: sameQueue ? seconds(search.timeInQueue) : null,
    estimatedQueueTime: sameQueue ? seconds(search.estimatedQueueTime) : null,
  }
}
