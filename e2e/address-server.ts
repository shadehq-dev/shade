import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { E2E_ADDRESS_SERVER, e2eBaseUrl, e2ePort } from './servers'

/*
 * The server whose admin has an address of its own (servers.ts), started by the one spec that uses it
 * (admin-address.spec.ts) rather than by Playwright for the whole run: a fifth API beside the workers' own slowed
 * them enough that other specs timed out now and then.
 */

const here = fileURLToPath(new URL('.', import.meta.url))

/** Starts the server (server.ts), waits until it answers, and gives back how to stop it. */
export async function startAddressServer(timeoutMs = 180_000): Promise<() => void> {
  const port = e2ePort(E2E_ADDRESS_SERVER)
  const server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: here,
    // Its own process group on Linux and macOS, so stopping it stops the API it starts too.
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, E2E_SERVER: String(E2E_ADDRESS_SERVER), E2E_SERVER_PORT: String(port), E2E_ADMIN_ADDRESS: '1' }
  })
  let output = ''
  const keep = (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-8000)
  }
  server.stdout.on('data', keep)
  server.stderr.on('data', keep)
  let exited: number | null | undefined
  server.on('exit', (code) => {
    exited = code
  })

  const stop = () => {
    if (exited !== undefined || server.pid === undefined) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(-server.pid, 'SIGTERM')
  }

  const health = `${e2eBaseUrl(E2E_ADDRESS_SERVER)}/health`
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (exited !== undefined) throw new Error(`The address server stopped (exit code ${exited}) before it answered:\n${output}`)
    try {
      if ((await fetch(health)).ok) return stop
    } catch {
      // Not listening yet.
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  stop()
  throw new Error(`The address server did not answer within ${timeoutMs / 1000} seconds:\n${output}`)
}
