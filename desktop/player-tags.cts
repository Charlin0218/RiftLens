import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { basename } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { matchesAccount, type Selection } from './history.cjs'
import type { Board } from './lobby.cjs'
import type { PlayerDirectory } from './players.cjs'

// 参考 LeagueAkari（Hanxven，MIT）saved-player。只有用户主动保存才创建记录。
// 主进程负责解析当次连接的公开玩家，渲染进程不能传入原始身份或相遇记录。
export type TagScope = Pick<Selection, 'id' | 'server'>
type Player = NonNullable<ReturnType<PlayerDirectory['resolve']>>
type Resolve = (playerKey: string) => Player | null
export type TagInput = { note: string; tags: string[]; favorite: boolean }
export type Encounter = {
  gameId: string
  creation: number
  side: 'ally' | 'enemy'
  selfChampionId: number
  championId: number
}
export type PlayerTag = TagInput & { encounters: Encounter[] }
export type TagListInput = {
  query: string
  favoritesOnly: boolean
  sort: 'recent' | 'encounters'
  page: number
}
export type TagPage = { total: number; items: PlayerTag[] }

const version = 1
const applicationId = 0x524c5447 // RLTG，避免误认相同 user_version 的其他库。
const recentLimit = 20
const pageSize = 20
const noteLimit = 240
const batchLimit = 100
const placeholder = /^(?:[-_0]+|-1|null|undefined|unknown|anonymous|hidden|bot|none|current-summoner|redacted|placeholder|invalid|private)$/i

function check(valid: unknown, message: string): asserts valid {
  if (!valid) throw new TypeError(message)
}

function validateAccount(id: unknown): asserts id is string {
  check(typeof id === 'string' && /^[a-f0-9]{64}$/.test(id), '玩家标记账号摘要无效')
}

function scopeOf(scope: TagScope): TagScope {
  validateAccount(scope?.id)
  check(typeof scope.server === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(scope.server), '大区无效')
  return { id: scope.id, server: scope.server.toUpperCase() }
}

function digest(parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

type Fields = Record<string, unknown>
function visible(row: Fields) {
  return !row.isAnonymous && !row.isAnonymousPlayer && !row.isHidden &&
    !row.isBot && !row.bot && !row.denied && !row.isDenied && !row.isPrivate &&
    !row.isRestricted && !row.unnamed && !row.blocked && !row.isBlocked &&
    row.isPublic !== false && (row.privacy == null || row.privacy === 'PUBLIC') &&
    (row.nameVisibilityType == null || row.nameVisibilityType === 'VISIBLE')
}

function optionalId(value: unknown) {
  return value === null || (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value))
}

function identified(player: Player | null, scope: TagScope): player is Player {
  if (!player || typeof player !== 'object' || Array.isArray(player) || !visible(player))
    return false
  const { puuid } = player
  if (typeof puuid !== 'string' || !/^[\w-]{1,128}$/.test(puuid) || placeholder.test(puuid))
    return false
  if (!optionalId(player.account) || !optionalId(player.summoner)) return false
  return ['platformId', 'currentPlatformId', 'region'].every((field) => {
    const value = (player as Fields)[field]
    return value === undefined || (typeof value === 'string' && value.toUpperCase() === scope.server)
  })
}

function cleanText(value: unknown, limit: number, puuid: string | undefined) {
  check(typeof value === 'string' && value.length <= limit * 2, '备注或标签过长或格式无效')
  const text = value.replace(/\r\n/g, '\n').trim().normalize('NFC')
  check(Array.from(text).length <= limit && !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\p{Cs}]/u.test(text),
    '备注或标签含有无效字符')
  // 只接收用户录入的文字，拦截误贴的目标标识、常见连接串和会话信息。
  const connection = /[a-z][\w+.-]*:\/\/|(?:localhost|127\.0\.0\.1):\d+|\/lol-[\w-]+\/|[a-z]:\\|\\lockfile\b/i
  const credential = /(?:puuid|playerKey|session(?:Id)?|connection|authorization|token|password|accountId|summonerId)["']?\s*[:=]|\b(?:bearer|basic)\s+\S+/i
  const opaqueId = /[\w-]{64,}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i
  check((puuid === undefined || !text.toLowerCase().includes(puuid.toLowerCase())) &&
    !connection.test(text) && !credential.test(text) && !opaqueId.test(text),
    '请勿在标记中填写身份或连接信息')
  return text
}

function cleanInput(value: TagInput, puuid: string | undefined): TagInput {
  check(value && typeof value.favorite === 'boolean' && Array.isArray(value.tags) &&
    value.tags.length <= 6, '玩家标记格式无效')
  const tags = Array.from(value.tags, (raw) => {
    const text = cleanText(raw, 16, puuid)
    check(text && !text.includes('\n'), '标签须为非空单行文字')
    return text
  })
  return { note: cleanText(value.note, noteLimit, puuid), tags: [...new Set(tags)], favorite: value.favorite }
}

function positive(value: unknown, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maximum
}

function encounter(value: unknown): Encounter {
  check(value && typeof value === 'object', '相遇记录无效')
  const { gameId, creation, side, selfChampionId, championId } = value as Fields
  check(typeof gameId === 'string' && /^[1-9]\d{0,19}$/.test(gameId) &&
    positive(creation, 8640000000000000) && (side === 'ally' || side === 'enemy') &&
    positive(selfChampionId, 100000) && positive(championId, 100000), '相遇对局字段无效')
  return { gameId, creation, side, selfChampionId, championId }
}

function newestFirst(left: Encounter, right: Encounter) {
  return right.creation - left.creation || right.gameId.length - left.gameId.length ||
    right.gameId.localeCompare(left.gameId)
}

function readList(value: unknown, limit: number): unknown[] {
  check(typeof value === 'string', '玩家标记数据类型异常')
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch (reason) {
    if (reason instanceof SyntaxError) throw new TypeError('玩家标记数据损坏')
    throw reason
  }
  check(Array.isArray(parsed) && parsed.length <= limit, '玩家标记数据长度异常')
  return parsed
}

function unpack(row: Fields, puuid: string | undefined): PlayerTag {
  check(typeof row.note === 'string' && (row.favorite === 0 || row.favorite === 1), '玩家标记损坏')
  const tags = readList(row.tags, 6)
  check(tags.every((tag) => typeof tag === 'string'), '标签数据损坏')
  const fields = cleanInput({ note: row.note, tags, favorite: row.favorite === 1 }, puuid)
  const encounters = readList(row.encounters, recentLimit).map(encounter).sort(newestFirst)
  check(new Set(encounters.map((entry) => entry.gameId)).size === encounters.length, '相遇记录重复')
  return { ...fields, encounters }
}

function transaction<Result>(database: DatabaseSync, operation: () => Result): Result {
  database.exec('BEGIN IMMEDIATE')
  let committed = false
  try {
    const result = operation()
    database.exec('COMMIT')
    committed = true
    return result
  } finally {
    if (!committed) database.exec('ROLLBACK')
  }
}

function hasTagSchema(database: DatabaseSync) {
  const schema = database.prepare('PRAGMA user_version').get()?.user_version
  const app = database.prepare('PRAGMA application_id').get()?.application_id
  check(typeof schema === 'number' && schema >= 0, '玩家标记库版本无效')
  check(schema <= version, '玩家标记库版本过新')
  if (schema === version) {
    check(app === applicationId, '不是玩家标记库')
    return true
  }
  check(schema === 0 && app === 0 && !database.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get(),
    '拒绝在已有数据库中创建玩家标记')
  return false
}

function initialize(database: DatabaseSync) {
  database.exec('PRAGMA trusted_schema = OFF; PRAGMA secure_delete = ON')
  transaction(database, () => {
    if (hasTagSchema(database)) return
    database.exec(`
      CREATE TABLE player_tags (
        owner_id TEXT NOT NULL,
        server TEXT NOT NULL,
        target_hash TEXT NOT NULL,
        note TEXT NOT NULL,
        tags TEXT NOT NULL,
        favorite INTEGER NOT NULL CHECK (favorite IN (0,1)),
        encounters TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (owner_id, server, target_hash)
      ) STRICT, WITHOUT ROWID
    `)
    database.exec('PRAGMA application_id = ' + applicationId + '; PRAGMA user_version = ' + version)
  })
}

// 索引也按标记者和大区隔离，不能用一个玩家摘要跨账号关联。
type Target = { hash: string; puuid: string }
function targetOf(scope: TagScope, player: Player | null): Target | null {
  if (!identified(player, scope) || digest([scope.server, player.puuid]) === scope.id) return null
  const hash = digest(['RiftLens/player-tags/v1', scope.id, scope.server, player.puuid])
  return { hash, puuid: player.puuid }
}

// 摘要只用于主进程内关联，SQL 参数不包含原始身份。
function selectTags(database: DatabaseSync, scope: TagScope, targets: Target[]) {
  const requested = new Map(targets.map(({ hash, puuid }) => [hash, puuid]))
  const found = new Map<string, PlayerTag>()
  if (!requested.size) return found
  const slots = Array.from(requested, () => '?').join(',')
  const rows = database.prepare(
    'SELECT target_hash, note, tags, favorite, encounters FROM player_tags ' +
    'WHERE owner_id = ? AND server = ? AND target_hash IN (' + slots + ')',
  ).all(scope.id, scope.server, ...requested.keys())
  for (const row of rows) {
    const hash = row.target_hash
    check(typeof hash === 'string', '玩家索引无效')
    const puuid = requested.get(hash)
    check(puuid, '玩家索引不匹配')
    found.set(hash, unpack(row, puuid))
  }
  return found
}

function selectPage(database: DatabaseSync, scope: TagScope, input: TagListInput): TagPage {
  if (!hasTagSchema(database)) return { total: 0, items: [] }
  const rows = database.prepare(`
    SELECT target_hash, note, tags, favorite, encounters FROM player_tags
    WHERE owner_id = ? AND server = ? ORDER BY target_hash
  `).iterate(scope.id, scope.server)
  const matches: PlayerTag[] = []
  for (const row of rows) {
    check(typeof row.target_hash === 'string' && /^[a-f0-9]{64}$/.test(row.target_hash), '玩家索引无效')
    // 库内没有原始身份。先校验整条标记，再仅对可见文本做字面匹配。
    const tag = unpack(row, undefined)
    if (input.favoritesOnly && !tag.favorite) continue
    if (input.query && ![tag.note, ...tag.tags].some((text) => text.toLowerCase().includes(input.query))) continue
    matches.push(tag)
  }
  const total = matches.length
  if (input.page >= Math.ceil(total / pageSize)) return { total, items: [] }
  if (input.page > Math.floor(Number.MAX_SAFE_INTEGER / pageSize))
    return { total, items: [] }
  // 只统计已保留的相遇。次数相同看最近相遇，无相遇排最后，完全并列保留 SQL 的摘要升序。
  matches.sort((left, right) => {
    const difference = right.encounters.length - left.encounters.length
    if (input.sort === 'encounters' && difference) return difference
    return (right.encounters[0]?.creation ?? 0) - (left.encounters[0]?.creation ?? 0)
  })
  const offset = input.page * pageSize
  return { total, items: matches.slice(offset, offset + pageSize) }
}

type Meeting = Target & { game: Omit<Encounter, 'championId'> & { championId: number | null } }
function meetings(selection: Selection, board: Board, resolve: Resolve): Meeting[] {
  const scope = scopeOf(selection)
  const match = selection.match
  check(match && typeof match.gameId === 'string' && /^[1-9]\d{0,19}$/.test(match.gameId) &&
    positive(match.creation, 8640000000000000) && positive(match.championId, 100000), '本人对局无效')
  check(board?.gameId === match.gameId && board.creation === match.creation, '计分板局号或时间不符')
  check(Array.isArray(board?.members) && board.members.length >= 2 && board.members.length <= 24 &&
    board.members.every((member) => typeof member?.isSelf === 'boolean'), '对局成员无效')
  const owners = board.members.filter((member) => member.isSelf)
  check(owners.length === 1, '无法唯一确认本人')
  const own = owners[0]
  check(positive(own.team) && own.championId === match.championId &&
    own.kills === match.kills && own.deaths === match.deaths && own.assists === match.assists,
    '计分板与本人对局不符')
  if (typeof own.playerKey !== 'string' || !own.playerKey.trim() || !visible(own)) return []
  const self = resolve(own.playerKey)
  if (!self) return []
  check(identified(self, scope) && matchesAccount(self, selection), '计分板账号不符')

  const entries: Meeting[] = []
  const seen = new Set<string>()
  const summoners = new Set([self.summoner])
  const accounts = new Set([self.account])
  for (const member of board.members) {
    if (member.isSelf || !visible(member) ||
      typeof member.playerKey !== 'string' || !member.playerKey.trim()) continue
    const player = resolve(member.playerKey)
    if (!identified(player, scope)) continue
    const target = targetOf(scope, player)
    check(target && !seen.has(target.hash) && (!player.summoner || !summoners.has(player.summoner)) &&
      (!player.account || !accounts.has(player.account)), '玩家身份冲突')
    seen.add(target.hash)
    summoners.add(player.summoner)
    accounts.add(player.account)
    check(positive(member.team), '无法确定对局队伍')
    const game: Meeting['game'] = {
      gameId: match.gameId, creation: match.creation,
      side: member.team === own.team ? 'ally' : 'enemy',
      selfChampionId: own.championId, championId: member.championId,
    }
    entries.push({ ...target, game })
  }
  return entries
}

export class PlayerTags {
  private database?: DatabaseSync
  private closed = false

  constructor(private readonly path: string) {
    check(typeof path === 'string' && path.trim() && !/^file:/i.test(path) &&
      !/^history\.sqlite[ .]*$/i.test(basename(path.replaceAll('\\', '/'))),
      '请使用独立的玩家标记库路径')
  }

  private hasFile() {
    if (this.path === ':memory:') return false
    const info = lstatSync(this.path, { throwIfNoEntry: false })
    check(!info || (info.isFile() && info.nlink === 1), '请使用独立文件保存玩家标记')
    return !!info?.size
  }

  // 首次手动保存前，查询和遇见陌生玩家都不创建文件。
  private open(create: true): DatabaseSync
  private open(create: false): DatabaseSync | undefined
  private open(create: boolean) {
    check(!this.closed, '玩家标记库已关闭')
    if (this.database) return this.database
    if (!this.hasFile() && !create) return undefined
    const sqlite: typeof import('node:sqlite') = require('node:sqlite')
    const database = new sqlite.DatabaseSync(this.path)
    try {
      initialize(database)
      this.database = database
      return database
    } catch (reason) {
      database.close()
      throw reason
    }
  }

  list(scope: TagScope, input: TagListInput): TagPage {
    check(!this.closed, '玩家标记库已关闭')
    const owner = scopeOf(scope)
    const query = cleanText(input.query, noteLimit, undefined).toLowerCase()
    const filter = { ...input, query }
    if (this.database) return selectPage(this.database, owner, filter)
    if (!this.hasFile()) return { total: 0, items: [] }
    // 首次目录读取不走建表流程，也不把只读连接留给后续手动保存。
    const sqlite: typeof import('node:sqlite') = require('node:sqlite')
    const database = new sqlite.DatabaseSync(this.path, { readOnly: true })
    try {
      database.exec('PRAGMA trusted_schema = OFF')
      return selectPage(database, owner, filter)
    } finally {
      database.close()
    }
  }

  get(scope: TagScope, player: Player | null): PlayerTag | null {
    return this.lookup(scope, [player])[0]
  }

  lookup(scope: TagScope, players: readonly (Player | null)[]): (PlayerTag | null)[] {
    const owner = scopeOf(scope)
    check(Array.isArray(players) && players.length <= batchLimit, '玩家查找数量无效')
    const keys = Array.from(players, (player) => targetOf(owner, player))
    const database = this.open(false)
    if (!database) return keys.map(() => null)
    const found = selectTags(database, owner, keys.filter((key) => key !== null))
    return keys.map((key) => {
      const tag = key && found.get(key.hash)
      return tag ? structuredClone(tag) : null
    })
  }

  save(scope: TagScope, player: Player, input: TagInput): PlayerTag {
    const owner = scopeOf(scope)
    const target = targetOf(owner, player)
    check(target, '只能标记同区已识别的其他玩家')
    const fields = cleanInput(input, target.puuid)
    const database = this.open(true)
    return transaction(database, () => {
      const row = database.prepare(`
        INSERT INTO player_tags (owner_id, server, target_hash, note, tags, favorite)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (owner_id, server, target_hash) DO UPDATE SET
          note = excluded.note, tags = excluded.tags, favorite = excluded.favorite
        RETURNING note, tags, favorite, encounters
      `).get(owner.id, owner.server, target.hash, fields.note,
        JSON.stringify(fields.tags), Number(fields.favorite))
      check(row, '未保存玩家标记')
      return unpack(row, target.puuid)
    })
  }

  /** 只接受与 selection 同局、经 scoreboard 校验的主进程计分板。 */
  record(selection: Selection, board: Board, resolve: Resolve): number {
    const scope = scopeOf(selection)
    check(!this.closed, '玩家标记库已关闭')
    const entries = meetings(selection, board, resolve)
    if (!entries.length) return 0
    const database = this.open(false)
    if (!database) return 0
    return transaction(database, () => {
      const saved = selectTags(database, scope, entries)
      const update = database.prepare(
        'UPDATE player_tags SET encounters = ? WHERE owner_id = ? AND server = ? AND target_hash = ?',
      )
      let added = 0
      for (const { hash, game: candidate } of entries) {
        const tag = saved.get(hash)
        if (!tag) continue
        const game = encounter(candidate)
        const previous = tag.encounters.find((entry) => entry.gameId === game.gameId)
        if (previous) {
          check(previous.creation === game.creation && previous.side === game.side &&
            previous.championId === game.championId && previous.selfChampionId === game.selfChampionId,
            '同一局号的相遇记录冲突')
          continue
        }
        const recent = [game, ...tag.encounters].sort(newestFirst).slice(0, recentLimit)
        if (!recent.includes(game)) continue
        update.run(JSON.stringify(recent), scope.id, scope.server, hash)
        added++
      }
      return added
    })
  }

  remove(scope: TagScope, player: Player): boolean {
    const owner = scopeOf(scope)
    const target = targetOf(owner, player)
    check(target, '无法确认要移除的玩家')
    const database = this.open(false)
    if (!database) return false
    const removed = database.prepare(
      'DELETE FROM player_tags WHERE owner_id = ? AND server = ? AND target_hash = ?',
    ).run(owner.id, owner.server, target.hash)
    return Number(removed.changes) === 1
  }

  clear(id: string): number {
    validateAccount(id)
    const database = this.open(false)
    if (!database) return 0
    return Number(database.prepare('DELETE FROM player_tags WHERE owner_id = ?').run(id).changes)
  }

  close(): void {
    this.database?.close()
    this.database = undefined
    this.closed = true
  }
}
