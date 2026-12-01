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
echo "docker $*" >> "$STUB_LOG"
if [ "$1" = compose ] && [ "$2" = --env-file ]; then first=$1; shift 3; set -- "$first" "$@"; fi
case "$1 $2" in
  'compose version') echo 2.30.0 ;;
  'compose config') case "$*" in *--services*) printf 'caddy\\npostgres\\nredis\\nadmin\\npublic\\nworker\\n' ;; esac ;;
  'compose ps') case "$*" in *--services*) echo caddy ;; *' -q'*) eval "echo id-\\$$#" ;; esac ;;
  'compose pull') [ -z "$STUB_PULL_FAIL" ] || exit 1 ;;
  'compose run') ;;
  'compose exec') ;;
  'compose logs') ;;
  'inspect -f') case "$*" in
    *Config.Image*) svc=$(echo "$*" | sed 's/.*id-//'); image=$(echo "$STUB_RUNNING" | tr ',' ' ' | tr ' ' '\n' | sed -n "s/^$svc=//p"); echo "\${image:-$STUB_IMAGE}" ;; *Health.Status*) [ "$STUB_UNHEALTHY" = "$(echo "$*" | sed 's/.*id-//')" ] && echo starting || echo healthy ;; *) echo '/x unless-stopped' ;; esac ;;
  'ps --format') [ -z "$STUB_PS_FAIL" ] || exit 1; printf '%s' "$STUB_PORTS" ;;
  'run --rm')
    case "$*" in
      *console/install.mjs*)
        mkdir -p "$SHADE_DIR/caddy"
        case "$*" in
          *--refresh*) cp "$STUB_CADDYFILE" "$SHADE_DIR/caddy/Caddyfile.new"; sed "s|^SHADE_IMAGE=.*|SHADE_IMAGE=$STUB_IMAGE|; s|^SHADE_PROFILE=.*|SHADE_PROFILE=\${STUB_PROFILE:-split}|" "$SHADE_DIR/.env" > "$SHADE_DIR/.env.new" ;;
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

// Each case starts the shell script with a stand-in docker, which takes seconds on Windows under load: more than the 5 s default.
describe.skipIf(!hasShell)('shade update', { timeout: 30_000 }, () => {
  it('reloads Caddy when the ACME directory is the same, and moves .env over only after every container runs the new image', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW])
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('caddy reload')
    expect(result.calls).not.toContain('compose restart')
    expect(env()).toContain(`SHADE_IMAGE=${NEW}`)
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
    // Every Compose call reads the new settings while .env still holds the old ones.
    expect(result.calls).toContain('docker compose --env-file .env.new up -d --no-deps admin')
    expect(result.calls).not.toMatch(/docker compose (?!--env-file)(?!version)/)
  })

  it('restarts Caddy instead of reloading it when the ACME directory changed', () => {
    server(STAGING)
    const result = run(['update', '--image', NEW], { STUB_CA: LIVE })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('docker compose --env-file .env.new restart caddy')
    expect(result.calls).not.toContain('caddy reload')
    expect(readFileSync(at(dir, 'etc', 'caddy', 'Caddyfile'), 'utf8')).toContain(LIVE)
  })

  it('leaves .env naming the image that runs when the update stops, and runs again towards the new image', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW, '--timeout', '0'], { STUB_UNHEALTHY: 'admin' })
    expect(result.status).toBe(1)
    expect(result.out).toContain(`roll forward with: shade update --image ${NEW}`)
    expect(result.out).toContain(`To go back: shade update --image ${OLD}`)
    expect(result.out).toContain('restore the backup taken before the update')
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
    expect(env('.env.new')).toContain(`SHADE_IMAGE=${NEW}`)
    expect(result.calls).not.toContain('--no-deps public')
    // Without --image it goes on with the image the stopped update was moving to, not back to the one .env names.
    const again = run(['update'])
    expect(again.status, again.out).toBe(0)
    expect(again.out).toContain(`Updating to ${NEW}; running now:`)
    expect(env()).toContain(`SHADE_IMAGE=${NEW}`)
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
  })

  it('leaves no pending update when the images cannot be pulled, so a later plain update stays on the running image', () => {
    server(LIVE)
    const failed = run(['update', '--image', NEW], { STUB_PULL_FAIL: '1' })
    expect(failed.status).toBe(1)
    expect(failed.out).toContain('could not be pulled')
    expect(failed.out).not.toContain('Go back with')
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
    expect(existsSync(at(dir, 'etc', 'caddy', 'Caddyfile.new'))).toBe(false)
    expect(run(['update'], { STUB_IMAGE: OLD }).out).toContain(`Updating from ${OLD} to ${OLD}.`)
  })

  it('does not claim success when a container does not run the target image', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_RUNNING: `worker=${OLD}` })
    expect(result.status).toBe(1)
    expect(result.out).toContain(`worker runs ${OLD}`)
    expect(result.out).toContain('The update did not take effect')
    expect(result.out).not.toContain('SHADE runs')
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
  })

  it('says what the containers run while an update is pending', () => {
    server(LIVE)
    run(['update', '--image', NEW, '--timeout', '0'], { STUB_UNHEALTHY: 'admin' })
    const again = run(['update'], { STUB_RUNNING: `public=${OLD},worker=${OLD}` })
    expect(again.out).toContain(`Updating to ${NEW}; running now: admin runs ${NEW}; public, worker run ${OLD}.`)
  }, 30_000)

  it('goes back when asked to: .env.new goes away and .env keeps the old image', () => {
    server(LIVE)
    run(['update', '--image', NEW, '--timeout', '0'], { STUB_UNHEALTHY: 'admin' })
    const back = run(['update', '--image', OLD], { STUB_IMAGE: OLD })
    expect(back.status, back.out).toBe(0)
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
  })

  it('takes the profile from the new settings', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_PROFILE: 'small' })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('--env-file .env.new up -d --no-deps shade')
    expect(result.calls).not.toContain('--no-deps admin')
  })

  it('does not leave a pending update behind when the new compose file or Caddyfile is refused', () => {
    server(LIVE)
    writeFileSync(at(bin, 'docker'), readFileSync(at(bin, 'docker'), 'utf8').replace('  \'compose run\') ;;', '  \'compose run\') exit 1 ;;'))
    const result = run(['update', '--image', NEW])
    expect(result.status).toBe(1)
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
  })
})

describe.skipIf(!hasShell)('shade install', { timeout: 30_000 }, () => {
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

  it('removes what a stopped update left, so a forced install starts clean', () => {
    server(LIVE)
    writeFileSync(at(dir, 'etc', '.env.new'), `SHADE_IMAGE=${NEW}
`)
    writeFileSync(at(dir, 'etc', 'caddy', 'Caddyfile.new'), 'x')
    expect(run([...install, '--force']).status).toBe(0)
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
    expect(existsSync(at(dir, 'etc', 'caddy', 'Caddyfile.new'))).toBe(false)
  })

  it('refuses ports that another container publishes, though docker-proxy holds them', () => {
    ss('ss')
    const other = run(install, { STUB_PORTS: `/opt/coolify/proxy|traefik|coolify-proxy|${coolify}\n` })
    expect(other.status).toBe(1)
    expect(other.out).toContain('is published by another container')
    expect(other.calls).not.toContain('console/install.mjs')
  })

  // The folder as Docker labels it: the resolved path, as the shell gives it.
  const home = () => spawnSync('sh', ['-c', 'cd "$1" && pwd -P', 'sh', at(dir, 'etc')], { encoding: 'utf8' }).stdout.trim()

  it('treats the ports Caddy of this server publishes as free', () => {
    ss('ss')
    const ours = run(install, { STUB_PORTS: `${home()}|caddy|shade-caddy-1|0.0.0.0:80->8080/tcp, 0.0.0.0:443->8443/tcp, 0.0.0.0:443->8443/udp
` })
    expect(ours.out).not.toContain('published by another container')
    expect(ours.calls).toContain('console/install.mjs')
  })

  it('accepts the folder as Compose labelled it, resolved or as given', () => {
    ss('ss')
    const ports = '|caddy|shade-caddy-1|0.0.0.0:80->8080/tcp, 0.0.0.0:443->8443/tcp, 0.0.0.0:443->8443/udp\n'
    for (const label of [`${dir}/etc`, home()]) {
      const ours = run(install, { STUB_PORTS: label + ports })
      expect(ours.out, label).not.toContain('published by another container')
    }
  })

  it('sees a port inside another container range, and none outside it', () => {
    ss('ss')
    const inside = run(install, { STUB_PORTS: '/opt/other|web|other-web-1|0.0.0.0:70-90->70-90/tcp\n' })
    expect(inside.status).toBe(1)
    expect(inside.out).toContain('published by another container')
    const outside = run(install, { STUB_PORTS: '/opt/other|web|other-web-1|0.0.0.0:8000-8100->8000-8100/tcp, [::]:4430->443/udp\n' })
    expect(outside.out).not.toContain('published by another container')
  })

  it('does not take another project caddy for its own', () => {
    ss('ss')
    const other = run(install, { STUB_PORTS: '/opt/other|caddy|other-caddy-1|0.0.0.0:80->8080/tcp\n' })
    expect(other.status).toBe(1)
    expect(other.out).toContain('published by another container')
  })

  it('stops when docker cannot list its containers', () => {
    ss('ss')
    const failed = run(install, { STUB_PS_FAIL: '1' })
    expect(failed.status).toBe(1)
    expect(failed.out).toContain('docker ps does not answer')
    expect(failed.calls).not.toContain('console/install.mjs')
  })
})
