import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/*
 * `shade` (deploy/server/shade), the script on a server of one's own, run against a stand-in `docker` that writes down
 * what it was asked and answers as a healthy server would. What is checked is the order of its steps and what it leaves
 * in /etc/shade; the real thing runs in the release's own checks (docs: Run on your own server).
 */

const script = fileURLToPath(new URL('../../deploy/server/shade', import.meta.url))
const hasShell = spawnSync('sh', ['-c', 'true']).status === 0

const OLD = 'ghcr.io/shadehq-dev/shade:0.1.0'
const NEW = 'ghcr.io/shadehq-dev/shade:0.2.0'
const STAGING = 'https://acme-staging-v02.api.letsencrypt.org/directory'
const LIVE = 'https://acme-v02.api.letsencrypt.org/directory'
const caddyfile = (ca: string) => `{\n\temail ops@example.com\n\tacme_ca ${ca}\n}\n`

// The stand-in docker. STUB_UNHEALTHY names a service whose container never gets healthy, STUB_PORTS what `docker ps`
// lists; the `console/install.mjs` run writes the files the real installer would.
const DOCKER = `#!/bin/sh
echo "SHADE_IMAGE=\${SHADE_IMAGE:-} docker $*" >> "$STUB_LOG"
case "$1 $2" in
  'compose version') echo 2.30.0 ;;
  'compose config') case "$*" in *--services*) printf 'caddy\\npostgres\\nredis\\nadmin\\npublic\\nworker\\n' ;; esac ;;
  'compose ps') case "$*" in *--services*) echo caddy ;; *' -q'*) eval "echo id-\\$$#" ;; esac ;;
  'compose run') ;;
  'compose exec') ;;
  'compose logs') ;;
  'inspect -f') case "$*" in *Health.Status*) [ "$STUB_UNHEALTHY" = "$(echo "$*" | sed 's/.*id-//')" ] && echo starting || echo healthy ;; *) echo '/x unless-stopped' ;; esac ;;
  'ps --format') printf '%s' "$STUB_PORTS" ;;
  'run --rm')
    case "$*" in
      *console/install.mjs*)
        mkdir -p "$SHADE_DIR/caddy"
        case "$*" in
          *--refresh*) cp "$STUB_CADDYFILE" "$SHADE_DIR/caddy/Caddyfile.new"; sed "s|^SHADE_IMAGE=.*|SHADE_IMAGE=$STUB_IMAGE|" "$SHADE_DIR/.env" > "$SHADE_DIR/.env.new" ;;
          *) cp "$STUB_CADDYFILE" "$SHADE_DIR/caddy/Caddyfile"; echo "SHADE_IMAGE=$STUB_IMAGE" > "$SHADE_DIR/.env" ;;
        esac ;;
      *) exit 1 ;;
    esac ;;
esac
exit 0
`

const at = (...parts: string[]) => parts.join('/')
let dir: string
let bin: string
let log: string

beforeEach(() => {
  dir = mkdtempSync(at(tmpdir(), 'shade-script-')).replaceAll(String.fromCharCode(92), '/')
  bin = at(dir, 'bin')
  log = at(dir, 'docker.log')
  mkdirSync(bin)
  mkdirSync(at(dir, 'etc', 'caddy'), { recursive: true })
  for (const [name, text] of [['docker', DOCKER], ['id', '#!/bin/sh\necho 0\n'], ['sleep', '#!/bin/sh\nexit 0\n']] as const) {
    writeFileSync(at(bin, name), text)
    chmodSync(at(bin, name), 0o755)
  }
  writeFileSync(log, '')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function server(ca: string): void {
  writeFileSync(at(dir, 'etc', '.env'), `SHADE_IMAGE=${OLD}\nSHADE_PROFILE=split\n`)
  writeFileSync(at(dir, 'etc', 'caddy', 'Caddyfile'), caddyfile(ca))
}

function run(args: string[], extra: Record<string, string> = {}) {
  writeFileSync(at(dir, 'new-Caddyfile'), caddyfile(extra.STUB_CA ?? LIVE))
  const result = spawnSync('sh', [script, ...args], {
    encoding: 'utf8',
    stdin: 'ignore',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, SHADE_DIR: at(dir, 'etc'), STUB_LOG: log, STUB_CADDYFILE: at(dir, 'new-Caddyfile'), STUB_IMAGE: NEW, ...extra }
  } as Parameters<typeof spawnSync>[2])
  return { status: result.status, out: `${result.stdout}${result.stderr}`, calls: readFileSync(log, 'utf8') }
}
const env = (file = '.env') => readFileSync(at(dir, 'etc', file), 'utf8')

describe.skipIf(!hasShell)('shade update', () => {
  it('reloads Caddy when the ACME directory is the same, and moves .env over only after every container runs the new image', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW])
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('caddy reload')
    expect(result.calls).not.toContain('compose restart')
    expect(env()).toContain(`SHADE_IMAGE=${NEW}`)
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
    // Compose gets the new image from the environment while .env still holds the old one.
    expect(result.calls).toContain(`SHADE_IMAGE=${NEW} docker compose up -d --no-deps admin`)
  })

  it('restarts Caddy instead of reloading it when the ACME directory changed', () => {
    server(STAGING)
    const result = run(['update', '--image', NEW], { STUB_CA: LIVE })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('docker compose restart caddy')
    expect(result.calls).not.toContain('caddy reload')
    expect(readFileSync(at(dir, 'etc', 'caddy', 'Caddyfile'), 'utf8')).toContain(LIVE)
  })

  it('leaves .env naming the image that runs when the update stops at a container', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW, '--timeout', '0'], { STUB_UNHEALTHY: 'admin' })
    expect(result.status).toBe(1)
    expect(result.out).toContain(`go back with: shade update --image ${OLD}`)
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
    expect(result.calls).not.toContain('docker compose up -d --no-deps public')
  })
})

describe.skipIf(!hasShell)('shade install', () => {
  const install = ['install', '--api-domain', 'api.example.com', '--email', 'ops@example.com', '--image', NEW, '--no-admin']
  const coolify = '0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp'
  const ss = (name: string) => {
    writeFileSync(at(bin, name), `#!/bin/sh
echo 'LISTEN 0 4096 0.0.0.0:80 0.0.0.0:* users:(("docker-proxy",pid=1,fd=4))'
`)
    chmodSync(at(bin, name), 0o755)
  }

  it('reloads the running Caddy after a forced install, and restarts it when the ACME directory changed', () => {
    server(STAGING)
    expect(run([...install, '--force'], { STUB_CA: STAGING }).calls).toContain('caddy reload')
    const changed = run([...install, '--force'], { STUB_CA: LIVE })
    expect(changed.calls).toContain('docker compose restart caddy')
  })

  it('refuses ports that another container publishes, though docker-proxy holds them', () => {
    ss('ss')
    const other = run(install, { STUB_PORTS: `/opt/coolify/proxy|traefik|coolify-proxy|${coolify}\n` })
    expect(other.status).toBe(1)
    expect(other.out).toContain('is published by another container')
    expect(other.calls).not.toContain('console/install.mjs')
  })

  it('treats the ports Caddy of this server publishes as free', () => {
    ss('ss')
    const ours = run(install, { STUB_PORTS: `${dir}/etc|caddy|shade-caddy-1|0.0.0.0:80->8080/tcp, 0.0.0.0:443->8443/tcp, 0.0.0.0:443->8443/udp\n` })
    expect(ours.out).not.toContain('published by another container')
    expect(ours.calls).toContain('console/install.mjs')
  })
})
