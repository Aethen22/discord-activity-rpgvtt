import type { Env } from './env'
import type { Launch } from './launch'
import { InputError, MiB } from './images'

export const MAX_CHANNEL_BYTES = 250 * MiB
export const MAX_UPLOAD_BYTES = 4_000_000_000
const STORAGE_CUTOFF = 4_800_000_000
const DAY = 86_400_000

type Usage = {
  tableId: string
  bytes: number
  dbSize: number
  reserve: number
  due: number | null
}

// Each table serializes all its writers. A report supersedes the last reservation
// for this table with the actual bytes still present, plus the next reservation.
// The coordinator never blindly decrements a counter on a retry or timeout.
export async function account(env: Env, usage: Usage) {
  const stub = env.QUOTA.get(env.QUOTA.idFromName('global'))
  const result = await stub.fetch('https://quota/account', {
    method: 'POST',
    body: JSON.stringify(usage),
  })
  if (!result.ok) throw new InputError(await result.text(), result.status)
}

export class QuotaCoordinator {
  private readonly sql: SqlStorage

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {
    this.sql = ctx.storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS usage (
      id TEXT PRIMARY KEY, bytes INTEGER, physical INTEGER, due INTEGER
    ); CREATE INDEX IF NOT EXISTS cleanup ON usage(due);
    CREATE TABLE IF NOT EXISTS launches (
      userId TEXT, instanceId TEXT, guildId TEXT, channelId TEXT, gmCommand INTEGER,
      expires INTEGER, used INTEGER, PRIMARY KEY(userId, instanceId)
    ); CREATE INDEX IF NOT EXISTS launch_expiry ON launches(expires);`)
  }

  async fetch(request: Request) {
    const path = new URL(request.url).pathname
    if (path === '/account') return this.report(await request.json<Usage>())
    if (path === '/launch') {
      const { userId, instanceId, guildId, channelId, gmCommand } = await request.json<Launch>()
      this.sql.exec(
        'INSERT OR REPLACE INTO launches VALUES (?, ?, ?, ?, ?, ?, 0)',
        userId,
        instanceId,
        guildId,
        channelId,
        Number(gmCommand),
        Date.now() + 5 * 60_000,
      )
      return new Response(null, { status: 204 })
    }
    if (path === '/resolve') {
      const { userId, instanceId } = await request.json<Pick<Launch, 'userId' | 'instanceId'>>()
      const [row] = this.sql
        .exec<{ guildId: string; channelId: string; gmCommand: number; used: number }>(
          'SELECT guildId,channelId,gmCommand,used FROM launches WHERE userId=? AND instanceId=? AND expires>?',
          userId,
          instanceId,
          Date.now(),
        )
        .toArray()
      if (!row) return new Response(null, { status: 404 })
      // Only a fresh launch may claim a vacancy. A retry or a stale cookie
      // must never reverse a step-down or a server owner's reset.
      if (!row.used)
        this.sql.exec('UPDATE launches SET used=1 WHERE userId=? AND instanceId=?', userId, instanceId)
      return Response.json({
        guildId: row.guildId,
        channelId: row.channelId,
        gmCommand: !!row.gmCommand,
        first: !row.used,
      })
    }
    if (path === '/sweep') {
      await this.sweep()
      return new Response(null, { status: 204 })
    }
    return new Response(null, { status: 404 })
  }

  // Keep the entire check-and-reserve operation synchronous. No other request can
  // read the old balance between the capacity check and the SQLite write.
  private report({ tableId, bytes, dbSize, reserve, due }: Usage) {
    if (due === null) {
      this.sql.exec('DELETE FROM usage WHERE id = ?', tableId)
      return new Response(null, { status: 204 })
    }
    if (bytes + reserve > MAX_CHANNEL_BYTES)
      return new Response('This table is full (250 MiB). Remove an upload first.', { status: 413 })
    const physical = Math.max(dbSize, bytes) + reserve
    if (reserve > 0) {
      const others = this.sql
        .exec<{ uploads: number; stored: number }>(
          'SELECT COALESCE(SUM(bytes),0) AS uploads, COALESCE(SUM(physical),0) AS stored FROM usage WHERE id <> ?',
          tableId,
        )
        .one()
      if (
        others.uploads + bytes + reserve > MAX_UPLOAD_BYTES ||
        others.stored + physical + this.sql.databaseSize > STORAGE_CUTOFF
      ) {
        return new Response('Shared image storage is full. Remove an upload or try again after cleanup.', {
          status: 413,
        })
      }
    }
    // Reconcile unconfirmed writes even if the table is never visited again.
    const check = Date.now() + (reserve ? 60_000 : DAY)
    this.sql.exec(
      'INSERT OR REPLACE INTO usage VALUES (?,?,?,?)',
      tableId,
      bytes + reserve,
      physical,
      Math.min(due, check),
    )
    return new Response(null, { status: 204 })
  }

  async alarm() {
    await this.sweep()
  }

  // Cron is the fallback to individual table alarms. Process bounded batches
  // under the Workers Free subrequest limit. A table reports back current usage.
  private async sweep() {
    const now = Date.now()
    this.sql.exec('DELETE FROM launches WHERE expires <= ?', now)
    const due = this.sql
      .exec<{ id: string }>('SELECT id FROM usage WHERE due <= ? ORDER BY due LIMIT 20', now)
      .toArray()
    if (!due.length) return
    this.sql.exec(
      'UPDATE usage SET due = ? WHERE id IN (SELECT id FROM usage WHERE due <= ? ORDER BY due LIMIT 20)',
      now + 60_000,
      now,
    )
    await Promise.allSettled(
      due.map(({ id }) =>
        this.env.TABLES.get(this.env.TABLES.idFromString(id)).fetch('https://table/__maintain', {
          method: 'POST',
        }),
      ),
    )
    const pending = this.sql.exec<{ due: number | null }>('SELECT MIN(due) AS due FROM usage').one().due
    if (pending !== null && pending <= now + 60_000) {
      await this.ctx.storage.setAlarm(Math.max(Date.now() + 1000, pending))
    }
  }
}
