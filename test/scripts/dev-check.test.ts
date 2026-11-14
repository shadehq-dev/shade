import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { devCheck } from '../../scripts/dev-check.mjs'

const fixture = fileURLToPath(new URL('../testing/fixtures/dev-server.mjs', import.meta.url))
const servers: Server[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise(resolve => server.close(resolve))))
})

/** A server answering 200, here in the test. */
async function listen(port = 0): Promise<number> {
  const server = createServer((_, response) => response.end('ok'))
  servers.push(server)
  await new Promise<void>(resolve => server.listen(port, 'localhost', resolve))
  return (server.address() as AddressInfo).port
}

/** A port nothing listens on. */
async function freePort(): Promise<number> {
  const port = await listen()
  await new Promise(resolve => servers.pop()!.close(resolve))
  return port
}

const answers = async (url: string) => fetch(url).then(() => true, () => false)
const quiet = () => {}

describe('pnpm dev:check (scripts/dev-check.mjs)', () => {
  it('fails when one app never answers, naming it, and stops what it started', async () => {
    const api = await freePort()
    const admin = await freePort()
    const result = await devCheck({
      command: `node "${fixture}" ${api} 200`,
      apps: [{ name: 'api', url: `http://localhost:${api}/health`, mustBeOk: true }, { name: 'admin', url: `http://localhost:${admin}/`, mustBeOk: false }],
      timeoutMs: 1000,
      pollMs: 100,
      log: quiet
    })
    expect(result.ok).toBe(false)
    expect(result.message).toMatch(/^Not up: admin \(no answer within 1s\)/)
    expect(result.message).toContain(`listening on ${api}`)
    expect(await answers(`http://localhost:${api}/health`)).toBe(false)
  })

  it('passes when the command brings every app up, and leaves nothing running', async () => {
    const port = await freePort()
    const url = `http://localhost:${port}/`
    const result = await devCheck({ command: `node "${fixture}" ${port} 404`, apps: [{ name: 'admin', url, mustBeOk: false }], timeoutMs: 20_000, pollMs: 100, log: quiet })
    expect(result).toEqual({ ok: true, message: `node "${fixture}" ${port} 404 starts every app.` })
    expect(await answers(url)).toBe(false)
  })

  it('counts an app that must be healthy as up only on a 200', async () => {
    const port = await freePort()
    const result = await devCheck({ command: `node "${fixture}" ${port} 500`, apps: [{ name: 'api', url: `http://localhost:${port}/health`, mustBeOk: true }], timeoutMs: 1500, pollMs: 100, log: quiet })
    expect(result.ok).toBe(false)
    expect(result.message).toMatch(/^Not up: api \(no answer within 1\.5s\)\. Last output:\n.*listening on/s)
  })

  it('fails at once when the command exits, with its last output', async () => {
    const port = await freePort()
    const result = await devCheck({ command: `node "${fixture}" exit 3`, apps: [{ name: 'api', url: `http://localhost:${port}/`, mustBeOk: false }], timeoutMs: 20_000, pollMs: 100, log: quiet })
    expect(result.ok).toBe(false)
    expect(result.message).toMatch(/exited \(code 3\)\)\. Last output:\ndev server failed to start/)
  })

  it('refuses to run while something already answers, which would pass without testing anything', async () => {
    const port = await listen()
    const url = `http://localhost:${port}/`
    const result = await devCheck({ command: `node "${fixture}" exit 0`, apps: [{ name: 'api', url, mustBeOk: true }], log: quiet })
    expect(result).toEqual({ ok: false, message: `Something already answers on ${url}. Stop your running \`pnpm dev\` first.` })
  })
})
