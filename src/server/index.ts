import type { Env } from './env'
import type { Identity } from '../shared/types'
import { interactions } from './interactions'
import {
  localMode,
  localIdentity,
  sampleNames,
  signIn,
  sessionFor,
  verifyOwner,
  stillInActivity,
  exchange,
  AccessError,
} from './auth'
export { Table } from './table'
export { QuotaCoordinator as Quota } from './quota'

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store', ...headers } })
}

async function body(request: Request) {
  if (
    !request.headers.get('Content-Type')?.startsWith('application/json') ||
    Number(request.headers.get('Content-Length')) > 4096
  )
    throw new AccessError('Invalid request.', 400)
  const data = await request.json<Record<string, unknown>>().catch(() => null)
  if (!data || typeof data !== 'object') throw new AccessError('Invalid request.', 400)
  return data
}

async function route(request: Request, env: Env) {
  const url = new URL(request.url)
  url.pathname = url.pathname.replace(/^\/\.proxy\//, '/')
  const path = url.pathname
  const local = localMode(url, env)
  const post = request.method === 'POST'
  const ws = path === '/api/ws' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
  if (path === '/api/config')
    return json({
      local,
      names: local ? sampleNames : undefined,
      clientId: env.DISCORD_CLIENT_ID,
      support: env.SUPPORT_EMAIL,
    })
  if (post && path === '/api/interactions') return interactions(request, env)
  const origin = request.headers.get('Origin')
  if (
    (post || ws) &&
    origin !== (local ? url.origin : 'https://' + env.DISCORD_CLIENT_ID + '.discordsays.com')
  )
    throw new AccessError('Open this table from Discord.')
  if (!local && post && path === '/api/token')
    return json({ token: await exchange((await body(request)).code, env) })
  if (!local && post && path === '/api/session')
    return json({ ok: true, support: env.SUPPORT_EMAIL }, 200, {
      'Set-Cookie': await signIn(await body(request), env, request),
    })
  return routeTable(request, env, url, local, ws)
}

async function routeTable(request: Request, env: Env, url: URL, local: boolean, ws: boolean) {
  const post = request.method === 'POST'
  const path = url.pathname
  const reset = post && path === '/api/reset'
  const upload = post && path === '/api/assets'
  const asset = request.method === 'GET' && /^\/api\/assets\/[\w-]+$/.test(path)
  if (!ws && !upload && !asset && !reset) return json({ error: 'Not found.' }, 404)
  const identity = local
    ? localIdentity(url)
    : await tableIdentity(request, env, reset, ws || reset || upload)
  if (reset && !identity.owner) throw new AccessError('Only the server owner can reset appointments.')
  const headers = new Headers(request.headers)
  headers.delete('Cookie')
  headers.delete('Authorization')
  headers.set('x-table-user', encodeURIComponent(JSON.stringify(identity)))
  if (!upload) headers.delete('Content-Length')
  const id = env.TABLES.idFromName(identity.channelId)
  return env.TABLES.get(id).fetch(url.toString(), {
    method: request.method,
    headers,
    body: upload ? request.body : undefined,
  })
}

async function tableIdentity(
  request: Request,
  env: Env,
  reset: boolean,
  requireMembership: boolean,
): Promise<Identity> {
  const session = await sessionFor(request, env)
  if (!session.guildId && !session.gmSource) throw new AccessError('Launch from the original server channel.')
  if (reset && session.gmSource) throw new AccessError('Open the server channel directly for owner recovery.')
  const leftVoice = requireMembership && !(await stillInActivity(session, env))
  if (leftVoice && (session.mobile || !session.guildId || reset))
    throw new AccessError('Rejoin this Activity in Discord first.')
  if (reset) await verifyOwner((await body(request)).code, session, env)
  return {
    id: session.id,
    name: session.name,
    channelId: session.gmSource?.channelId ?? session.channelId,
    instanceId: session.instanceId,
    gmOnly: !!session.gmSource || leftVoice,
    mobile: session.mobile,
    owner: reset,
    expiresAt: session.expiresAt,
  }
}

export default {
  async fetch(request: Request, env: Env) {
    try {
      return await route(request, env)
    } catch (error) {
      if (error instanceof AccessError) return json({ error: error.message }, error.status)
      console.error('Activity service failed', error instanceof Error ? error.name : 'unknown')
      return json({ error: 'The table service is temporarily unavailable.' }, 503)
    }
  },
  async scheduled(_event: ScheduledController, env: Env) {
    const result = await env.QUOTA.get(env.QUOTA.idFromName('global')).fetch('https://quota/sweep', {
      method: 'POST',
    })
    if (!result.ok) throw new Error('Storage sweep failed')
  },
} satisfies ExportedHandler<Env>
