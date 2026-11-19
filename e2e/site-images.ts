/*
 * The site's Docker images under test (SITE_IMAGES=1): `docker build` of the `static` and `runner` targets of
 * `shade-site`'s Dockerfile, with the SHADE workspace as the build context (the site builds against SHADE's packages
 * next to it), run next to the test instance, so `shade-site`'s caddy.spec.ts can check what their Caddy configurations
 * answer. The browser tests themselves keep using `astro preview`.
 *
 * Containers reach SHADE as host.docker.internal. SHADE's media URLs must be the same for the image builds as
 * for the copy step that downloads them, so the images get an instance of their own: a second process on the same database
 * and uploads, listening on every interface, with that address as its public URL. Containers are named
 * shade-e2e-site-* and only those are removed; the images stay, so the next build is cached.
 */
import { spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { nameSuffix, portOffset } from '../scripts/test-slot.mjs'

const HOST = 'host.docker.internal'
export const STATIC_PORT = process.env.SITE_STATIC_PORT ?? String(4323 + portOffset())
export const RUNNER_PORT = process.env.SITE_RUNNER_PORT ?? String(4324 + portOffset())
const IMAGES_API_PORT = process.env.SITE_IMAGES_API_PORT ?? String(4314 + portOffset())
// Named per test slot (scripts/test-slot.mjs), so checkouts never remove or replace each other's.
const STATIC = `shade-e2e-site-static${nameSuffix(undefined, '-')}`
const RUNNER = `shade-e2e-site-runner${nameSuffix(undefined, '-')}`
const CONTAINERS = [STATIC, RUNNER]
/** The decoy secrets file put in the build context while the images build (see startSiteImages). */
export const DECOY_ENV = '.env.e2e-decoy'

function docker(args: string[], options: { env?: NodeJS.ProcessEnv, cwd?: string } = {}): void {
  const result = spawnSync('docker', args, { stdio: 'inherit', ...options })
  if (result.status !== 0) throw new Error(`docker ${args[0]} failed`)
}

/** Removes the test containers, by name. */
export function removeSiteContainers(): void {
  spawnSync('docker', ['rm', '-f', ...CONTAINERS], { stdio: 'ignore' })
}

export async function startSiteImages(options: {
  /** SHADE's site; its Dockerfile builds with the folder around it (the SHADE workspace) as context. */
  siteDir: string
  /** Starts the second instance: the same environment as the first, with these overrides. */
  startApi: (env: NodeJS.ProcessEnv) => ChildProcess
  token: string
  waitFor: (url: string, timeoutMs?: number) => Promise<void>
}): Promise<void> {
  const { siteDir, token, waitFor } = options
  const workspace = dirname(siteDir)
  const dockerfile = join(siteDir, 'Dockerfile')
  const apiUrl = `http://${HOST}:${IMAGES_API_PORT}`
  options.startApi({ HOST: '0.0.0.0', PORT: IMAGES_API_PORT, SHADE_API_URL: apiUrl, MIGRATE_ON_START: 'false' })
  await waitFor(`http://localhost:${IMAGES_API_PORT}/health`)
  removeSiteContainers()

  const hostGateway = ['--add-host', `${HOST}:host-gateway`]
  const env = { ...process.env, SHADE_API_TOKEN: token, DOCKER_BUILDKIT: '1' }
  // A decoy `.env` in the build context while the images build: the site's caddy.spec checks that neither image
  // carries it (the workspace's .dockerignore). Its own name, so a real .env is never touched.
  const decoy = join(siteDir, DECOY_ENV)
  writeFileSync(decoy, 'DECOY=this file must never reach an image\n')
  try {
    // The static site: built inside Docker against SHADE, exactly as a deployment builds it.
    docker(['build', '-f', dockerfile, '--target', 'static', ...hostGateway,
      '--build-arg', `SHADE_API_URL=${apiUrl}`,
      '--secret', 'id=shade_api_token,env=SHADE_API_TOKEN',
      '-t', STATIC, '.'], { env, cwd: workspace })
    // The runner: the code without content; it builds the site from SHADE when it starts.
    docker(['build', '-f', dockerfile, '--target', 'runner', '-t', RUNNER, '.'], { cwd: workspace })
  } finally {
    rmSync(decoy, { force: true })
  }
  docker(['run', '-d', '--name', STATIC, ...hostGateway, '-p', `${STATIC_PORT}:8080`,
    '-e', `ACCOUNT_API_URL=${apiUrl}`,
    STATIC])

  // The runner: the code without content (built above); it builds the site from SHADE when it starts.
  docker(['run', '-d', '--name', RUNNER, ...hostGateway, '-p', `${RUNNER_PORT}:8080`,
    '-e', `SHADE_API_URL=${apiUrl}`,
    '-e', 'SHADE_API_TOKEN',
    '-e', `ACCOUNT_API_URL=${apiUrl}`,
    '-e', `SITE_REBUILD_TOKEN=${randomBytes(24).toString('base64url')}`,
    RUNNER], { env })

  await waitFor(`http://localhost:${STATIC_PORT}/`)
  // The runner's first build takes a while.
  await waitFor(`http://localhost:${RUNNER_PORT}/`, 300_000)
}
