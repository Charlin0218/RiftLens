import { z } from 'zod'

import { validReplyText } from './away-reply.cjs'
import { validRoom } from './room-message.cjs'
import type { ConfigCommand } from './champion-config.cjs'
import type { QueueCommand } from './queue-flow.cjs'

export type ToolCommand =
  | {
      kind: 'prepareReplay'
      gameId: string
      gameVersion: string
      gameType: string
      queueId: number
      gameEnd: number
    }
  | { kind: 'watchReplay' | 'downloadReplay'; gameId: string }
  | { kind: 'setBackground'; skinId: number }
  | { kind: 'reply'; conversationId: string; body: string }
  | { kind: 'roomMessage'; conversationId: string; body: string }

export type ClientCommand = ConfigCommand | ToolCommand | QueueCommand
const id = z.int().positive()
const commandSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.enum(['reconnect', 'startMatchmaking', 'cancelMatchmaking']),
  }),
  z.strictObject({
    kind: z.literal('prepareReplay'),
    gameId: z.string().regex(/^[1-9]\d{0,19}$/),
    gameVersion: z.string().regex(/^\d{1,3}(?:\.\d{1,7}){1,3}$/),
    gameType: z.string().regex(/^[A-Z_]{1,40}$/),
    queueId: z.int().nonnegative(),
    gameEnd: id,
  }),
  z.strictObject({
    kind: z.enum(['watchReplay', 'downloadReplay']),
    gameId: z.string().regex(/^[1-9]\d{0,19}$/),
  }),
  z.strictObject({ kind: z.literal('setBackground'), skinId: id }),
  z.strictObject({
    kind: z.literal('roomMessage'),
    conversationId: z.string().refine(validRoom),
    body: z.string().refine(validReplyText),
  }),
  z.strictObject({
    kind: z.literal('reply'),
    conversationId: z.string().regex(/^[\w-]{1,128}$/),
    body: z.string().refine(validReplyText, '回复内容不合法'),
  }),
  z.strictObject({
    kind: z.literal('createRunePage'),
    name: z.literal('RiftLens'),
    primaryStyleId: id,
  }),
  z.strictObject({
    kind: z.literal('updateRunePage'),
    name: z.literal('RiftLens'),
    pageId: id,
    primaryStyleId: id,
    subStyleId: id,
    selectedPerkIds: z.array(id).length(9),
  }),
  z.strictObject({ kind: z.literal('selectRunePage'), pageId: id }),
  z.strictObject({
    kind: z.literal('setSummonerSpells'),
    spell1Id: id,
    spell2Id: id,
  }),
])

// Only main-process services construct these commands. Do not expose a generic IPC writer.
export function clientRequest(input: ClientCommand) {
  const result = commandSchema.safeParse(input)
  if (!result.success) throw new Error('大厅操作参数不合法')
  const command = result.data
  switch (command.kind) {
    case 'reconnect':
      return { method: 'post', url: '/lol-gameflow/v1/reconnect' }
    case 'startMatchmaking':
      return { method: 'post', url: '/lol-lobby/v2/lobby/matchmaking/search' }
    case 'cancelMatchmaking':
      return { method: 'delete', url: '/lol-lobby/v2/lobby/matchmaking/search' }
    case 'prepareReplay': {
      const { gameVersion, gameType, queueId, gameEnd } = command
      return {
        method: 'post',
        url: '/lol-replays/v2/metadata/' + command.gameId + '/create',
        data: { gameVersion, gameType, queueId, gameEnd },
      }
    }
    case 'watchReplay':
    case 'downloadReplay':
      return {
        method: 'post',
        url:
          '/lol-replays/v1/rofls/' +
          command.gameId +
          (command.kind === 'watchReplay' ? '/watch' : '/download'),
        data: { componentType: 'replay-button_match-history' },
      }
    case 'setBackground':
      return {
        method: 'post',
        url: '/lol-summoner/v1/current-summoner/summoner-profile',
        data: { key: 'backgroundSkinId', value: command.skinId },
      }
    case 'roomMessage':
    case 'reply':
      return {
        method: 'post',
        url: '/lol-chat/v1/conversations/' + encodeURIComponent(command.conversationId) + '/messages',
        data: { body: command.body, type: 'chat', isHistorical: false },
      }
    case 'createRunePage':
      return {
        method: 'post',
        url: '/lol-perks/v1/pages/',
        data: {
          name: command.name,
          isEditable: true,
          primaryStyleId: String(command.primaryStyleId),
        },
      }
    case 'updateRunePage':
      if (command.primaryStyleId === command.subStyleId)
        throw new Error('主副系必须不同')
      return {
        method: 'put',
        url: '/lol-perks/v1/pages/' + command.pageId,
        data: {
          id: command.pageId,
          name: command.name,
          primaryStyleId: command.primaryStyleId,
          subStyleId: command.subStyleId,
          selectedPerkIds: command.selectedPerkIds,
        },
      }
    case 'selectRunePage':
      return {
        method: 'put',
        url: '/lol-perks/v1/currentpage',
        data: command.pageId,
        headers: { 'Content-Type': 'application/json' },
      }
    case 'setSummonerSpells':
      if (command.spell1Id === command.spell2Id)
        throw new Error('两个召唤师技能必须不同')
      return {
        method: 'patch',
        url: '/lol-champ-select/v1/session/my-selection',
        data: { spell1Id: command.spell1Id, spell2Id: command.spell2Id },
      }
  }
}
