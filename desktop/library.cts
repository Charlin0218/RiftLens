import { DatabaseSync } from 'node:sqlite'

const SCHEMA_VERSION = 1
const MATCH_LIMIT = 100

function assertAccountId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) {
    throw new TypeError('账号标识必须为 64 位小写十六进制字符串')
  }
}

function integer(value: unknown, field: string, minimum = 0): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum
  ) {
    throw new TypeError(`${field} 必须是大于等于 ${minimum} 的安全整数`)
  }
  return value
}

function sanitizeLoadout(input: unknown) {
  if (input === undefined) return {}
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new TypeError('装备与技能格式无效')
  const fields = input as Record<string, unknown>
  const { items } = fields
  if (!Array.isArray(items) || items.length !== 7)
    throw new TypeError('需要七个装备槽')
  const identifier = (value: unknown) =>
    value === null ? null : integer(value, '装备、技能或符文编号')
  return {
    loadout: {
      items: Array.from(items, identifier),
      spell1Id: identifier(fields.spell1Id),
      spell2Id: identifier(fields.spell2Id),
      keystoneId: identifier(fields.keystoneId),
      secondaryStyleId: identifier(fields.secondaryStyleId),
    },
  }
}

function sanitizeMatch(input: unknown) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TypeError('对局数据必须是对象')
  }
  const fields = input as Record<string, unknown>
  const read = (field: string) =>
    Object.prototype.hasOwnProperty.call(fields, field)
      ? fields[field]
      : undefined

  const gameId = read('gameId')
  if (typeof gameId === 'string') {
    if (!/^[0-9]+$/.test(gameId)) throw new TypeError('gameId 必须是数字串')
  } else {
    integer(gameId, 'gameId')
  }
  const win = read('win')
  if (typeof win !== 'boolean') throw new TypeError('win 必须是布尔值')

  // 仅复制复盘所需的字段，原始对象中的账号信息不会进入数据库。
  const optional: Record<string, number | boolean | string | null> = {}
  const position = read('position')
  if (
    typeof position === 'string' &&
    [
      'TOP',
      'JUNGLE',
      'MIDDLE',
      'MID',
      'BOTTOM',
      'ADC',
      'UTILITY',
      'SUPPORT',
    ].includes(position)
  )
    optional.position = position
  for (const field of [
    'queueId',
    'cs',
    'damageDealt',
    'level',
    'goldEarned',
    'visionScore',
    'damageTaken',
    'damageToTowers',
  ]) {
    const value = read(field)
    if (value !== undefined)
      optional[field] = value === null ? null : integer(value, field)
  }
  const flags: { remake?: boolean; abort?: boolean } = {}
  for (const field of ['remake', 'abort'] as const) {
    const value = read(field)
    if (value === undefined) continue
    if (typeof value !== 'boolean') throw new TypeError(`${field} 必须是布尔值`)
    flags[field] = value
  }
  if (flags.remake && flags.abort)
    throw new TypeError('同一局不能同时为重开和中止')
  const result = read('result')
  if (result !== undefined) {
    if (result !== 'win' && result !== 'loss')
      throw new TypeError('result 必须是 win 或 loss')
    optional.result = result
  }
  const participation = read('killParticipation')
  if (participation !== undefined) {
    if (
      participation !== null &&
      (typeof participation !== 'number' ||
        !Number.isFinite(participation) ||
        participation < 0 ||
        participation > 1)
    ) {
      throw new TypeError('killParticipation 必须是 0 到 1 之间的数值或 null')
    }
    optional.killParticipation = participation
  }
  return {
    gameId,
    creation: integer(read('creation'), 'creation'),
    durationSec: integer(read('durationSec'), 'durationSec', 1),
    championId: integer(read('championId'), 'championId', 1),
    kills: integer(read('kills'), 'kills'),
    deaths: integer(read('deaths'), 'deaths'),
    assists: integer(read('assists'), 'assists'),
    win,
    ...sanitizeLoadout(read('loadout')),
    ...optional,
    ...flags,
  }
}

type StoredMatch = ReturnType<typeof sanitizeMatch>
function mergeSummary(previous: StoredMatch | undefined, current: StoredMatch) {
  if (
    !previous ||
    previous.creation !== current.creation ||
    previous.championId !== current.championId ||
    previous.durationSec !== current.durationSec ||
    previous.win !== current.win ||
    !!previous.remake !== !!current.remake ||
    !!previous.abort !== !!current.abort ||
    previous.kills !== current.kills ||
    previous.deaths !== current.deaths ||
    previous.assists !== current.assists
  )
    return current
  const next: Record<string, unknown> = current
  const saved: Record<string, unknown> = previous
  if (
    next.queueId != null &&
    saved.queueId != null &&
    next.queueId !== saved.queueId
  )
    return current
  // Both inputs passed the same whitelist. A partial sync cannot erase a confirmed value.
  for (const [field, value] of Object.entries(saved)) {
    if (next[field] == null && value != null) next[field] = value
  }
  const loadout = current.loadout
  const old = previous.loadout
  if (loadout && old) {
    loadout.items = loadout.items.map((item, index) => item ?? old.items[index])
    loadout.keystoneId ??= old.keystoneId
    loadout.secondaryStyleId ??= old.secondaryStyleId
    if (old.spell1Id !== loadout.spell2Id) loadout.spell1Id ??= old.spell1Id
    if (old.spell2Id !== loadout.spell1Id) loadout.spell2Id ??= old.spell2Id
  }
  return current
}

export class MatchLibrary {
  private readonly database: DatabaseSync

  constructor(path: string) {
    this.database = new DatabaseSync(path)
    try {
      this.transaction(() => this.migrate())
    } catch (cause) {
      this.database.close()
      const detail = cause instanceof Error ? cause.message : String(cause)
      throw new Error(`初始化战绩库失败：${detail}`, { cause })
    }
  }

  private transaction(operation: () => void): void {
    this.database.exec('BEGIN IMMEDIATE')
    let committed = false
    try {
      operation()
      this.database.exec('COMMIT')
      committed = true
    } finally {
      if (!committed) this.database.exec('ROLLBACK')
    }
  }

  private migrate(): void {
    const row = this.database.prepare('PRAGMA user_version').get()
    const version = integer(row?.user_version, 'user_version')
    if (version > SCHEMA_VERSION) {
      throw new Error(
        `战绩库版本过新（${version}），当前仅支持至版本 ${SCHEMA_VERSION}`,
      )
    }
    if (version === 0) {
      this.database.exec(`
        CREATE TABLE matches (
          account_id TEXT NOT NULL,
          game_id TEXT NOT NULL,
          creation INTEGER NOT NULL,
          payload TEXT NOT NULL,
          PRIMARY KEY (account_id, game_id)
        ) STRICT, WITHOUT ROWID;
        CREATE INDEX matches_recent ON matches (account_id, creation DESC, game_id DESC);
        PRAGMA user_version = 1;
      `)
    }
  }

  list(): { id: string; count: number }[] {
    const rows = this.database
      .prepare(
        `
      SELECT account_id AS id, COUNT(*) AS count FROM matches
      GROUP BY account_id ORDER BY MAX(creation) DESC, account_id
    `,
      )
      .all()
    return rows.map(({ id, count }) => {
      assertAccountId(id)
      return { id, count: integer(count, 'count') }
    })
  }

  save(id: string, matches: unknown[]): void {
    assertAccountId(id)
    if (!Array.isArray(matches)) throw new TypeError('对局列表必须是数组')
    this.transaction(() => {
      const known = new Map(
        this.load(id).map((match) => [String(match.gameId), match]),
      )
      const upsert = this.database.prepare(`
        INSERT INTO matches (account_id, game_id, creation, payload)
        VALUES (?, ?, ?, ?)
        ON CONFLICT (account_id, game_id) DO UPDATE SET
          creation = excluded.creation, payload = excluded.payload
      `)
      for (const input of matches) {
        const summary = sanitizeMatch(input)
        const key = String(summary.gameId)
        const match = mergeSummary(known.get(key), summary)
        known.set(key, match)
        upsert.run(
          id,
          String(match.gameId),
          match.creation,
          JSON.stringify(match),
        )
      }
      this.database
        .prepare(
          `
        DELETE FROM matches WHERE account_id = ? AND game_id NOT IN (
          SELECT game_id FROM matches WHERE account_id = ?
          ORDER BY creation DESC, game_id DESC LIMIT ?
        )
      `,
        )
        .run(id, id, MATCH_LIMIT)
    })
  }

  load(id: string): StoredMatch[] {
    assertAccountId(id)
    const rows = this.database
      .prepare(
        `
      SELECT payload FROM matches WHERE account_id = ?
      ORDER BY creation DESC, game_id DESC LIMIT ?
    `,
      )
      .all(id, MATCH_LIMIT)
    return rows.map(({ payload }) => {
      if (typeof payload !== 'string')
        throw new TypeError('战绩库中的对局格式无效')
      return sanitizeMatch(JSON.parse(payload))
    })
  }

  remove(id: string): void {
    assertAccountId(id)
    this.database.prepare('DELETE FROM matches WHERE account_id = ?').run(id)
  }

  close(): void {
    this.database.close()
  }
}
