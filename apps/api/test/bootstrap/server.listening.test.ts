import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type Server } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

/*
 * src/server.ts itself, started as a process with SHADE_HEALTH_PORT: what listens when (decision 0004 point 13.4). The
 * database and Redis addresses lead nowhere, which is all these runs need: one waits in start-up for a database that
 * accepts connections and never answers, the other skips start-up.
 */

const entry = fileURLToPath(new URL('../../src/server.ts', import.meta.url))
let child: ChildProcess | undefined
let silent: Server | undefined
afterEach(() => {
  child?.kill()
  silent?.close()
})

/** Two free ports, found by asking the system and giving them back. */
async function freePorts(): Promise<[number, number]> {
  const found: number[] = []
  for (let i = 0; i < 2; i++) {
    const probe = createServer()
    await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve))
    found.push((probe.address() as { port: number }).port)
    probe.close()
  }
  return [found[0]!, found[1]!]
}

function start(api: number, health: number, extra: Record<string, string>): ChildProcess {
  const databaseUrl = extra.DATABASE_URL ?? 'postgres://nobody:nothing@127.0.0.1:1/none'
  // The owner's address names the same database as DATABASE_URL, as another role, so the config's same-database check
  // passes. Both are pinned so the repository's .env cannot leak into the child (NODE_ENV is not 'production'): the
  // defaults, as on a machine without one.
  const owner = new URL(databaseUrl)
  owner.username = 'owner'
  return spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      MIGRATE_ON_START: 'false',
      DATABASE_URL: databaseUrl,
      DATABASE_OWNER_URL: owner.href,
      REDIS_URL: 'redis://:nothing@127.0.0.1:1',
      APP_SECRET: 'x'.repeat(40),
      SHADE_API_URL: `http://127.0.0.1:${api}`,
      PORT: String(api),
      HOST: '127.0.0.1',
      SHADE_HEALTH_PORT: String(health),
      ...extra
    },
    stdio: 'ignore'
  })
}

const status = (port: number, path: string) => fetch(`http://127.0.0.1:${port}${path}`).then(response => response.status, () => 0)

describe('src/server.ts with SHADE_HEALTH_PORT', () => {
  it('opens the API port at once in maintenance mode, which skips start-up, and answers only health on the other', async () => {
    const [api, health] = await freePorts()
    child = start(api, health, { SHADE_MAINTENANCE: 'true' })
    await expect.poll(() => status(health, '/health/live'), { timeout: 20_000, interval: 200 }).toBe(200)
    await expect.poll(() => status(api, '/health/live'), { timeout: 20_000, interval: 200 }).toBe(200)
    expect(await status(health, '/')).toBe(404)
  }, 30_000)

  it('keeps the API port closed while start-up is not done, with the health port answering not ready', async () => {
    const [api, health] = await freePorts()
    // A database that takes the connection and never speaks: start-up waits.
    silent = createServer(socket => void socket.on('error', () => {}))
    await new Promise<void>(resolve => silent!.listen(0, '127.0.0.1', resolve))
    const database = (silent.address() as { port: number }).port
    child = start(api, health, { DATABASE_URL: `postgres://nobody:nothing@127.0.0.1:${database}/none` })
    await expect.poll(() => status(health, '/health/live'), { timeout: 20_000, interval: 200 }).toBe(200)
    expect(await status(health, '/health')).toBe(503)
    expect(await status(api, '/health/live')).toBe(0)
  }, 30_000)
})
