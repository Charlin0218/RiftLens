import { isDeepStrictEqual } from 'node:util'

import { validReplyText } from './away-reply.cjs'
import type { ToolCommand } from './client-commands.cjs'
import {
  matchesAccount,
  matchesPlatform,
  profile,
  type Selection,
} from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

type Row = Record<string, unknown>
function row(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : {}
}
function list(value: unknown) {
  return Array.isArray(value) ? value.map(row) : []
}

export function validRoom(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 180 &&
    /^[\w-]{1,128}(?:@[a-z\d-]+(?:\.[a-z\d-]+)+)?$/i.test(value)
  )
}
function gameNumber(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
    return String(value)
  if (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)) return value
  return null
}

const current = '/lol-summoner/v1/current-summoner'
const phase = '/lol-gameflow/v1/gameflow-phase'
const conversations = '/lol-chat/v1/conversations'

async function roomContext(read: Read, stage: unknown) {
  if (stage === 'ChampSelect') {
    const draft = row(await read('/lol-champ-select/v1/session'))
    const number = gameNumber(draft.gameId)
    const channel = row(draft.chatDetails).multiUserChatId
    const flow = row(await read('/lol-gameflow/v1/session'))
    const slots = list(draft.myTeam).filter(
      (member) => member.cellId === draft.localPlayerCellId,
    )
    if (
      !number ||
      !validRoom(channel) ||
      !channel.includes('lol-champ-select') ||
      !Number.isSafeInteger(draft.localPlayerCellId) ||
      slots.length !== 1 ||
      flow.phase !== stage ||
      gameNumber(row(flow.gameData).gameId) !== number
    )
      return
    return {
      type: 'championSelect',
      label: '选人聊天',
      channel,
      scope: number,
      member: slots[0],
    }
  }
  if (stage !== 'Lobby') return
  const lobby = row(await read('/lol-lobby/v2/lobby'))
  if (
    row(lobby.gameConfig).isCustom !== true ||
    !validRoom(lobby.multiUserChatId) ||
    typeof lobby.partyId !== 'string' ||
    !/^[\w-]{1,128}$/.test(lobby.partyId)
  )
    return
  const member = row(lobby.localMember)
  if (member.isSpectator !== false) return
  return {
    type: 'customGame',
    label: '自定义房间',
    channel: lobby.multiUserChatId,
    scope: lobby.partyId,
    member,
  }
}

async function snapshot(read: Read, selection: Selection) {
  const owner = await read(current)
  const self = profile(owner)
  if (
    !self?.summoner ||
    !matchesPlatform(owner, selection.server) ||
    !matchesAccount(self, selection)
  )
    return
  const stage = await read(phase)
  const context = await roomContext(read, stage)
  if (!context || !sameMember(context.member, self, selection.server)) return
  const { type, label, channel, scope } = context
  const rooms = list(await read(conversations)).filter(
    (item) => item.type === type || item.id === channel,
  )
  if (
    rooms.length !== 1 ||
    rooms[0].id !== channel ||
    rooms[0].type !== type ||
    rooms[0].isMuted !== false
  )
    return
  const members = list(
    await read(
      conversations + '/' + encodeURIComponent(channel) + '/participants',
    ),
  )
  if (members.length < 2 || members.length > 24) return
  const ids = new Set<string>()
  const puuids = new Set<string>()
  for (const member of members) {
    const player = profile(member)
    if (
      !player?.summoner ||
      !matchesPlatform(member, selection.server) ||
      ids.has(player.summoner) ||
      puuids.has(player.puuid) ||
      (player.puuid === self.puuid) !== (player.summoner === self.summoner)
    )
      return
    ids.add(player.summoner)
    puuids.add(player.puuid)
  }
  if (!ids.has(self.summoner)) return
  const after = await read(current)
  if (
    !sameProfile(self, profile(after)) ||
    !matchesPlatform(after, selection.server) ||
    (await read(phase)) !== stage
  )
    return
  return {
    label,
    channel,
    scope,
    self,
    people: members
      .map((person) => [person.puuid, String(person.summonerId)])
      .sort(([left], [right]) => String(left).localeCompare(String(right))),
  }
}

function sameMember(
  member: Row,
  self: NonNullable<ReturnType<typeof profile>>,
  server: string,
) {
  return (
    member.puuid === self.puuid &&
    String(member.summonerId) === self.summoner &&
    matchesPlatform(member, server)
  )
}

export async function sendRoomMessage(
  read: Read,
  selection: Selection,
  text: unknown,
  isActive: () => boolean,
  confirm: (label: string) => Promise<boolean>,
  write?: (command: ToolCommand) => Promise<unknown>,
) {
  if (!validReplyText(text)) return 'invalid'
  if (!write) return 'unsupported'
  if (!isActive()) return 'cancelled'
  const before = await snapshot(read, selection)
  if (!before) return 'noRoom'
  const label =
    before.label + ' · 含本人 ' + before.people.length + ' 人\n' + text
  if (!isActive() || !(await confirm(label)) || !isActive()) return 'cancelled'
  const after = await snapshot(read, selection)
  if (!isActive() || !after || !isDeepStrictEqual(before, after)) return 'stale'
  try {
    const receipt = await write({
      kind: 'roomMessage',
      conversationId: after.channel,
      body: text,
    })
    if (!isActive()) return 'unverified'
    if (receipt == null || receipt === '') return 'submitted'
    const reply = row(receipt)
    return reply.type === 'chat' &&
      reply.body === text &&
      reply.isHistorical === false &&
      String(reply.fromSummonerId) === after.self.summoner &&
      (reply.conversationId === undefined ||
        reply.conversationId === after.channel)
      ? 'submitted'
      : 'unverified'
  } catch (reason) {
    console.warn('房间消息提交未确认')
    if (
      reason instanceof LobbyError &&
      ['limited', 'denied'].includes(reason.issue)
    )
      return reason.issue
    return 'unverified'
  }
}
