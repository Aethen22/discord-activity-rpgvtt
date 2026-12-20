import { existsSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { pathToFileURL } from 'node:url'

const slash = {
  type: 1,
  name: 'join-as-gm',
  description: 'Open this channel’s Waystone table as GM.',
  contexts: [0], // Guild channels only, even when installed to a user.
}
const usage = 'Use --status, --enable https://YOUR-WORKER.workers.dev or --restore.'

// Keep stdin out of the terminal display, shell history and command arguments.
async function promptToken() {
  if (!process.stdin.isTTY) throw new Error('Use an interactive terminal or set DISCORD_BOT_TOKEN.')
  const hidden = new Writable({ write: (_, __, done) => done() })
  const reader = createInterface({ input: process.stdin, output: hidden, terminal: true, historySize: 0 })
  process.stderr.write('Discord bot token (hidden) > ')
  try {
    return await new Promise((resolve) => {
      reader.once('close', () => resolve(''))
      reader.once('SIGINT', () => reader.close())
      reader.question('', resolve)
    })
  } finally {
    reader.close()
    process.stderr.write('\n')
  }
}

function parseOptions(args, clientId) {
  const [mode = '--status', origin] = args
  if (!['--status', '--enable', '--restore'].includes(mode) || args.length > (mode === '--enable' ? 2 : 1))
    throw new Error(usage)
  if (!/^\d{15,22}$/.test(clientId ?? '')) throw new Error('Set the public DISCORD_CLIENT_ID first.')
  if (mode === '--enable' && !/^https:\/\/[a-z\d-]+\.[a-z\d-]+\.workers\.dev\/?$/.test(origin ?? ''))
    throw new Error(usage)
  return { mode, origin }
}

export async function configureEntry(args, { clientId, token, request = fetch }) {
  const { mode, origin } = parseOptions(args, clientId)
  const secret = (token ?? (await promptToken())).trim()
  if (!secret || /\s/.test(secret)) throw new Error('Supply only the bot token.')

  async function discord(path, method, body) {
    const response = await request('https://discord.com/api/v10/applications/' + path, {
      method,
      redirect: 'error',
      headers: { Authorization: 'Bot ' + secret, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    }).catch(() => {
      throw new Error('Could not reach Discord. Check --status before trying again.')
    })
    if (!response.ok) throw new Error('Discord returned HTTP ' + response.status + '. Check --status.')
    return response.status === 204 ? undefined : response.json()
  }
  const app = await discord('@me', 'GET')
  if (app.id !== clientId) throw new Error('The bot token belongs to a different application.')
  if (mode === '--enable' && app.interactions_endpoint_url !== new URL('/api/interactions', origin).href)
    throw new Error('Save this Worker’s /api/interactions URL in the Discord Developer Portal first.')

  const path = clientId + '/commands'
  const commands = await discord(path, 'GET')
  return applyEntry(mode, discord, path, commands)
}

async function applyEntry(mode, discord, path, commands) {
  const entries = commands.filter((c) => c.type === 4)
  const entry = entries[0]
  if (entries.length !== 1 || ![1, 2].includes(entry.handler))
    throw new Error('Expected one Activity entry point. Check that Activities are enabled.')
  const command = commands.find((c) => c.type === slash.type && c.name === slash.name)
  const managed =
    command?.description === slash.description &&
    command.contexts?.length === 1 &&
    command.contexts[0] === 0 &&
    !command.options?.length
  if (mode === '--status') {
    const handler = entry.handler === 1 ? 'Waystone' : 'Discord'
    let state = 'absent'
    if (command) state = managed ? 'enabled' : 'custom'
    return handler + ' handles Launch. /join-as-gm is ' + state + '.'
  }

  return updateCommands(mode === '--enable', discord, path, command, managed, entry)
}

async function updateCommands(enable, discord, path, command, managed, entry) {
  // POST overwrites same-name commands. Never replace or delete a custom command.
  if (enable && command && !managed) throw new Error('An unrelated /join-as-gm already exists.')
  if (enable && !command) await discord(path, 'POST', slash)
  const handler = enable ? 1 : 2
  if (entry.handler !== handler) {
    const changed = await discord(path + '/' + entry.id, 'PATCH', { handler })
    if (changed.handler !== handler) throw new Error('Could not verify the new handler. Check --status.')
  }
  if (!enable && managed) await discord(path + '/' + command.id, 'DELETE')
  return enable
    ? 'Waystone handles Launch. /join-as-gm is enabled for server channels.'
    : 'Discord handles Launch. Any custom commands were left intact.'
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const file = new URL('../waystone.local.json', import.meta.url)
    const clientId =
      process.env.DISCORD_CLIENT_ID ||
      (existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).DISCORD_CLIENT_ID)
    console.log(
      await configureEntry(process.argv.slice(2), { clientId, token: process.env.DISCORD_BOT_TOKEN }),
    )
  } catch (error) {
    console.error(
      error instanceof SyntaxError ? 'Invalid JSON in local settings or Discord reply.' : error.message,
    )
    process.exitCode = 1
  }
}
