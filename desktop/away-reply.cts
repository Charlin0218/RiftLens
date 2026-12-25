import { matchesAccount, profile, publicPlayer, type Selection } from './history.cjs'
import { sameProfile, type Read } from './lobby.cjs'
import { LobbyError } from './lobby-provider.cjs'

export type { Read } from './lobby.cjs'
export type { Selection } from './history.cjs'

export type Incoming = {
  conversationId: string
  messageId: string
  summonerId: number
}

type Row = Record<string, unknown>
type Player = NonNullable<ReturnType<typeof profile>>
type State = 'eligible' | 'skip' | 'changed' | 'unavailable'
const current = '/lol-summoner/v1/current-summoner'
const presence = '/lol-chat/v1/me'
const friends = '/lol-chat/v1/friends'

function row(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null ? value as Row : {}
}

function validIds({ conversationId, messageId, summonerId }: Incoming) {
  return typeof conversationId === 'string' && /^[\w-]{1,128}$/.test(conversationId) &&
    !/^(?:system|groupchat|information|celebration|championSelect|postGame|customGame|lol-champ-select|[-_0]+)$/i.test(conversationId) &&
    typeof messageId === 'string' && /^[\w-]{1,128}$/.test(messageId) &&
    Number.isSafeInteger(summonerId) && summonerId > 0
}

// ChatMessage.timestamp is a string. Never infer a timezone or guess seconds vs milliseconds.
function messageTime(value: unknown) {
  if (typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value))
    return null
  const date = value.slice(0, 10)
  const midnight = Date.parse(date + 'T00:00:00Z')
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date) return null
  const time = Date.parse(value)
  return Number.isFinite(time) && time >= 0 ? time : null
}

export function parseIncoming(raw: unknown, since: number, now: number): Incoming | null {
  if (!Number.isSafeInteger(since) || !Number.isSafeInteger(now) || since < 0 ||
    now <= since || now - since > 30_000) return null
  const event = row(raw)
  const data = row(event.data)
  if (event.eventType !== 'Create' || typeof event.uri !== 'string' ||
    (event.isHistorical !== undefined && event.isHistorical !== false) ||
    event.isBatch || event.batch || data.isBatch || data.batch ||
    data.type !== 'chat' || data.isHistorical !== false) return null
  const path = /^\/lol-chat\/v1\/conversations\/([\w-]{1,128})\/messages\/([\w-]{1,128})$/.exec(event.uri)
  if (!path || path[1] !== data.fromId || path[2] !== data.id || typeof data.fromSummonerId !== 'number')
    return null
  const incoming = { conversationId: path[1], messageId: path[2], summonerId: data.fromSummonerId }
  const time = messageTime(data.timestamp)
  return validIds(incoming) && time !== null && since < time && time <= now ? incoming : null
}

export function validReplyText(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 240 || [...value].length > 120 ||
    !/^[\p{L}\p{N} ，。！？、…（）“”‘’,.!?'"()~～：:—-]+$/u.test(value)) return false
  const text = value.normalize('NFKC').trim()
  if (/^[!.-]|[a-z][a-z0-9+.-]*:|[\p{L}\p{N}][.。][a-z0-9]/iu.test(text)) return false
  const compact = text.replace(/[ -]/g, '')
  return !/(?:puuid|summonerid|accountid|fromid|conversationid|messageid|bearer|basic|authorization|cookie|token|password|passwd|secret|credential|session|privatekey|apikey|jwt|riotclient|lockfile|密码|口令|密钥|令牌|凭据|验证码|账号|帐号)/iu.test(compact) &&
    !/(?:\d{8,}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}|[a-z0-9-]{24,}[0-9]|[0-9][a-z0-9-]{23,})/iu.test(text)
}

function identity(source: Row) {
  const player = profile({ puuid: source.puuid, summonerId: source.summonerId,
    accountId: source.accountId ?? source.currentAccountId })
  if (!player || !player.summoner || !publicPlayer({ puuid: player.puuid }) ||
    [source.accountId, source.currentAccountId].some(value =>
      value !== undefined && (!player.account || String(value) !== player.account))) return null
  return player
}

function region(source: Row, server: string, required: boolean): State {
  const values = [source.platformId, source.currentPlatformId, source.region].filter(value => value !== undefined)
  if (values.some(value => typeof value === 'string' && value && value.toUpperCase() !== server)) return 'changed'
  if ((required && !values.length) || values.some(value => typeof value !== 'string' || !value))
    return 'unavailable'
  return 'eligible'
}

function checkPresence(source: Row, self: Player, server: string): State {
  const scope = region(source, server, false)
  if ((source.puuid && source.puuid !== self.puuid) ||
    (source.summonerId && String(source.summonerId) !== self.summoner) ||
    (self.account && [source.accountId, source.currentAccountId].some(value =>
      value !== undefined && String(value) !== self.account))) return 'changed'
  if (scope !== 'eligible') return scope
  if (source.puuid !== self.puuid || source.summonerId !== Number(self.summoner) ||
    typeof source.availability !== 'string' || !source.availability) return 'unavailable'
  return source.availability === 'away' ? 'eligible' : 'skip'
}

function overlaps(source: Row, player: Player) {
  return source.puuid === player.puuid || String(source.summonerId) === player.summoner ||
    (player.account && [source.accountId, source.currentAccountId].some(value => String(value) === player.account))
}

// The event route identifies the conversation by fromId. Bind it to Friend.id,
// never to a display name, PUUID alias or a path supplied by the event.
function checkFriends(raw: unknown, server: string, self: Player, incoming: Incoming, before?: Player): State | Player {
  if (!Array.isArray(raw)) return 'unavailable'
  const entries = Array.from(raw, row)
  const matches = entries.filter(entry => entry.id === incoming.conversationId ||
    String(entry.summonerId) === String(incoming.summonerId))
  if (!matches.length) return before ? 'changed' : 'skip'
  if (matches.length !== 1) return 'skip'
  const friend = matches[0]
  const scope = region(friend, server, true)
  if (scope === 'changed' || (friend.id && friend.id !== incoming.conversationId) ||
    (friend.summonerId && String(friend.summonerId) !== String(incoming.summonerId)) ||
    (before && friend.puuid && friend.puuid !== before.puuid)) return 'changed'
  const player = identity(friend)
  if (!player || scope !== 'eligible' || friend.id !== incoming.conversationId ||
    friend.summonerId !== incoming.summonerId) return 'unavailable'
  if (before && !sameProfile(before, player)) return 'changed'
  if (overlaps(friend, self) || entries.some(entry => entry !== friend && overlaps(entry, player)) ||
    !publicPlayer(friend, server) || (friend.privacy !== undefined && friend.privacy !== 'PUBLIC') ||
    friend.isP2PConversationMuted === true) return 'skip'
  return friend.isP2PConversationMuted === false ? player : 'unavailable'
}

export async function checkIncoming(read: Read, selection: Selection, incoming: Incoming): Promise<State> {
  if (!incoming || !validIds(incoming)) return 'skip'
  const { id, server } = selection
  const { conversationId, messageId, summonerId } = incoming
  const hasChanged = () => id !== selection.id || server !== selection.server ||
    conversationId !== incoming.conversationId || messageId !== incoming.messageId || summonerId !== incoming.summonerId
  let state: State = 'eligible'
  let self: Player | undefined
  let sender: Player | undefined
  let chatId: unknown
  const failed = new Set<string>()
  // Unwind the checks in reverse order so the final read always verifies the owner.
  for (const path of [current, presence, friends, friends, presence, current]) {
    if (hasChanged()) return 'changed'
    if (failed.has(path)) continue
    let result: State
    try {
      const raw = await read(path)
      if (hasChanged()) return 'changed'
      const source = row(raw)
      if (path === current) {
        const player = identity(source)
        if (region(source, server, false) === 'changed' || (player && !matchesAccount(player, { id, server })) ||
          (self && player && !sameProfile(self, player))) return 'changed'
        if (!player || region(source, server, false) !== 'eligible') return 'unavailable'
        self = player
        result = String(summonerId) === self.summoner ? 'skip' : 'eligible'
      } else if (!self) return 'unavailable'
      else if (path === presence) {
        if (chatId !== undefined && chatId !== source.id) return 'changed'
        chatId = source.id
        result = checkPresence(source, self, server)
      } else {
        const friend = checkFriends(raw, server, self, incoming, sender)
        if (typeof friend === 'string') result = friend
        else {
          sender = friend
          result = 'eligible'
        }
      }
    } catch (reason) {
      if (hasChanged() || (path === current && reason instanceof LobbyError && reason.issue === 'missing'))
        return 'changed'
      if (!(reason instanceof LobbyError)) console.warn('好友离开回复核验读取失败')
      if (path === current) return 'unavailable'
      failed.add(path)
      result = 'unavailable'
    }
    if (result === 'changed') return 'changed'
    if (result === 'unavailable' || state === 'eligible') state = result
  }
  return state
}
