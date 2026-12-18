import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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

// The stand-in docker. Containers are `id-<service>`, plus `id-<service>-new` once Compose was asked to scale the service,
// and any named in STUB_EXTRA (`admin-b`). STUB_SAME lists the containers that already have the settings Compose would
// give them (none by default, so every container is to be replaced), STUB_STALE_IMAGE those made from another image than
// the tag names now, STUB_STOPPED those that are not running, STUB_RESTARTS those that restarted, STUB_NO_SECOND makes a
// scale-up create nothing. STUB_MARKED_OLD and STUB_MARKED_NEW list (comma separated) the releases the operator steps of
// the old and the new image mark "needs maintenance"; STUB_MARK_FAIL lists the images (tag or id) whose steps cannot be read,
// STUB_BEFORE_ID the image id the containers were made from until the first `up` (the new image's id after it). STUB_UNHEALTHY names a container that never gets healthy, STUB_PORTS what `docker ps` lists;
// the `console/install.mjs` run writes the files the real installer would. `docker rm` takes a container off the listing.
const DOCKER = `#!/bin/sh
echo "docker $*" >> "$STUB_LOG"
if [ "$1" = compose ] && [ "$2" = --env-file ]; then first=$1; shift 3; set -- "$first" "$@"; fi
last=$(echo "$*" | awk '{ print $NF }')
full=$(echo "$*" | sed 's/.*id-//')
base=\${full%%-*}
listed() { for c in $(echo "$STUB_EXTRA" | tr ',' ' '); do [ "\${c%%-*}" != "$1" ] || echo "id-$c"; done; }
in_list() { case ",$2," in *",$1,"*) return 0 ;; esac; return 1; }
case "$1 $2" in
  'compose version') echo 2.30.0 ;;
  'compose config') case "$*" in *--hash*) echo "$last want-$last" ;; *--images*) echo "ref-$last" ;; *--services*) printf 'caddy\\npostgres\\nredis\\nadmin\\npublic\\nworker\\n' ;; esac ;;
  'compose ps') case "$*" in
    *--services*) echo caddy ;;
    *' -q'*)
      { echo "id-$last"; ! grep -q -- "--scale $last=2" "$STUB_LOG" || [ -n "$STUB_NO_SECOND" ] || echo "id-$last-new"; listed "$last"; } | while read -r c; do
        grep -qxF "$c" "$STUB_LOG.rm" 2>/dev/null && continue
        case "$*" in *' -a '*) ;; *) ! in_list "\${c#id-}" "$STUB_STOPPED" || continue ;; esac
        echo "$c"
      done ;;
  esac ;;
  'compose up') case "$*" in *--scale*) [ ! -f "$STUB_LOG.rm" ] || sed -i "/^id-$last-new$/d" "$STUB_LOG.rm" ;; esac ;;
  'compose pull') [ -z "$STUB_PULL_FAIL" ] || exit 1 ;;
  'compose run') ;;
  'compose exec') [ -z "$STUB_EXEC_FAIL" ] || case "$*" in *"$STUB_EXEC_FAIL"*) exit 1 ;; esac
    case "$*" in *'maintenance.mjs off'*) echo "env-at-off $(sed -n 's/^SHADE_IMAGE=//p' "$SHADE_DIR/.env")" >> "$STUB_LOG" ;; esac ;;
  'compose logs') [ -z "\${STUB_OWNER_BLOCK:-}" ] || printf '%s\\n' "$STUB_OWNER_BLOCK" ;;
  'image inspect') echo sha-new ;;
  'rm -f') echo "$last" >> "$STUB_LOG.rm" ;;
  'rm id-'*) echo "$last" >> "$STUB_LOG.rm" ;;
  'inspect -f') case "$*" in
    *State.Running*) if in_list "$full" "$STUB_STOPPED"; then echo false; else echo true; fi ;;
    *'{{.Image}}'*) if [ -n "$STUB_BEFORE_ID" ] && ! grep -q ' up -d' "$STUB_LOG"; then echo "$STUB_BEFORE_ID"; elif in_list "$full" "$STUB_STALE_IMAGE"; then echo sha-old; else echo sha-new; fi ;;
    *Config.Image*) image=$(echo "$STUB_RUNNING" | tr ',' ' ' | tr ' ' '\\n' | sed -n "s/^$base=//p"); echo "\${image:-$STUB_IMAGE}" ;;
    *Health.Status*) [ "$STUB_UNHEALTHY" = "$full" ] && echo starting || echo healthy ;;
    *config-hash*) if in_list "$full" "$STUB_SAME"; then echo "want-$base"; else echo old; fi ;;
    *RestartCount*) if in_list "$full" "$STUB_RESTARTS"; then echo 2; else echo 0; fi ;;
    *HostConfig.Memory*) if [ "$base" = shade ]; then echo 805306368; else echo 536870912; fi ;;
    *) echo '/x unless-stopped' ;;
  esac ;;
  'ps --format') [ -z "$STUB_PS_FAIL" ] || exit 1; printf '%s' "$STUB_PORTS" ;;
  'run --rm')
    case "$*" in
      *console/install.mjs*)
        mkdir -p "$SHADE_DIR/caddy"
        case "$*" in
          *--refresh*) cp "$STUB_CADDYFILE" "$SHADE_DIR/caddy/Caddyfile.new"; sed "s|^SHADE_IMAGE=.*|SHADE_IMAGE=$STUB_IMAGE|; s|^SHADE_PROFILE=.*|SHADE_PROFILE=\${STUB_PROFILE:-split}|" "$SHADE_DIR/.env" > "$SHADE_DIR/.env.new" ;;
          *) cp "$STUB_CADDYFILE" "$SHADE_DIR/caddy/Caddyfile"; echo "SHADE_IMAGE=$STUB_IMAGE" > "$SHADE_DIR/.env" ;;
        esac ;;
      *'node -p'*)
        # printf, not echo: dash's echo turns the backslash-n inside the node expression into a line break.
        img=$(printf '%s\\n' "$*" | sed 's/.* \\([^ ]*\\) node -p.*/\\1/')
        ! in_list "$img" "$STUB_MARK_FAIL" || exit 1
        echo ok
        case "$img" in sha-old|*:0.1.0) echo "$STUB_MARKED_OLD" ;; *) echo "$STUB_MARKED_NEW" ;; esac | tr ',' '\\n' | grep . || true ;;
      *) exit 1 ;;
    esac ;;
esac
exit 0
`

const meminfo = (availableKb: number) => `MemTotal:        4046848 kB
MemAvailable:    ${availableKb} kB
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
  writeFileSync(at(dir, 'meminfo'), meminfo(3145728))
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
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, SHADE_DIR: at(dir, 'etc'), STUB_LOG: log, STUB_CADDYFILE: at(dir, 'new-Caddyfile'), STUB_IMAGE: NEW, SHADE_MEMINFO: at(dir, 'meminfo'), ...extra }
  } as Parameters<typeof spawnSync>[2])
  return { status: result.status, out: `${result.stdout}${result.stderr}`, calls: readFileSync(log, 'utf8') }
}
const env = (file = '.env') => readFileSync(at(dir, 'etc', file), 'utf8')

// Each case starts the shell script with a stand-in docker, which takes seconds on Windows under load: more than the 5 s default.
describe.skipIf(!hasShell)('shade update', { timeout: 90_000 }, () => {
  it('reloads Caddy when the ACME directory is the same, and moves .env over only after every container runs the new image', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_SAME: 'caddy' })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('caddy reload')
    expect(result.calls).not.toContain('compose restart')
    expect(env()).toContain(`SHADE_IMAGE=${NEW}`)
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
    // Every Compose call reads the new settings while .env still holds the old ones; only the look at what runs (before
    // anything changes) asks Compose about the running containers with the old ones.
    expect(result.calls).toContain('docker compose --env-file .env.new up -d --no-deps --no-recreate --scale admin=2 admin')
    expect(result.calls).not.toMatch(/docker compose (?!--env-file)(?!version)(?!ps -q (?:admin|public|worker)\n)/)
  })

  it('does not reload the old Caddy when the release recreates Caddy anyway', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW])
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('up -d --no-deps caddy')
    expect(result.calls).not.toContain('caddy reload')
  })

  it('restarts Caddy instead of reloading it when the ACME directory changed', () => {
    server(STAGING)
    const result = run(['update', '--image', NEW], { STUB_CA: LIVE, STUB_SAME: 'caddy' })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('docker compose --env-file .env.new restart caddy')
    expect(result.calls).not.toContain('caddy reload')
    expect(readFileSync(at(dir, 'etc', 'caddy', 'Caddyfile'), 'utf8')).toContain(LIVE)
  })

  it('leaves .env naming the image that runs when the update stops, and runs again towards the new image', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW, '--timeout', '0'], { STUB_UNHEALTHY: 'admin-new' })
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
    run(['update', '--image', NEW, '--timeout', '0'], { STUB_UNHEALTHY: 'admin-new' })
    const again = run(['update'], { STUB_RUNNING: `public=${OLD},worker=${OLD}` })
    expect(again.out).toContain(`Updating to ${NEW}; running now: admin runs ${NEW}; public, worker run ${OLD}.`)
  }, 60_000)

  it('keeps a healthy container of two running ones though it restarted once, and stops the other', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_EXTRA: 'admin-b', STUB_SAME: 'admin-b', STUB_RESTARTS: 'admin-b' })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('docker stop id-admin\n')
    expect(result.calls).not.toContain('rm -f id-admin-b')
    expect(result.calls).not.toContain('docker stop id-admin-b')
  })

  const BREAKING = { STUB_MARKED_NEW: '0.2.0', STUB_BEFORE_ID: 'sha-old' }

  it('refuses a release marked "needs maintenance" without --maintenance, before anything changes', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], BREAKING)
    expect(result.status).toBe(1)
    expect(result.out).toContain('This update needs maintenance')
    expect(result.out).toContain('mark 0.2.0 as breaking')
    expect(result.out).toContain(`shade update --image ${NEW} --maintenance`)
    expect(result.out).toContain('always off at the end')
    expect(result.out).toContain('No running container was changed')
    expect(result.calls).not.toContain('console/install.mjs')
    expect(result.calls).not.toContain('maintenance.mjs')
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
  })

  it('reads the marks of the image the containers were made from, not of the tag that names the new image now', () => {
    // `shade:local` built again: .env names the very tag the update goes to, while the containers run an older image.
    writeFileSync(at(dir, 'etc', '.env'), `SHADE_IMAGE=${NEW}\nSHADE_PROFILE=split\n`)
    writeFileSync(at(dir, 'etc', 'caddy', 'Caddyfile'), caddyfile(LIVE))
    const result = run(['update', '--image', NEW], BREAKING)
    expect(result.status).toBe(1)
    expect(result.out).toContain('mark 0.2.0 as breaking')
    expect(result.calls).toContain('--pull never')
    expect(result.calls).not.toContain('console/install.mjs')
    // A container that runs the new image already carries the mark: no second request for the flag.
    const carried = run(['update', '--image', NEW], { STUB_MARKED_NEW: '0.2.0' })
    expect(carried.status, carried.out).toBe(0)
  })

  it('asks for the flag when the marks of either image cannot be read', () => {
    server(LIVE)
    for (const unreadable of ['sha-old', NEW]) {
      const result = run(['update', '--image', NEW], { ...BREAKING, STUB_MARK_FAIL: unreadable })
      expect(result.status, unreadable).toBe(1)
      expect(result.out).toContain('could not be read, so it asks for the flag to be safe')
      expect(result.calls).not.toContain('console/install.mjs')
    }
    const flagged = run(['update', '--image', NEW, '--maintenance'], { ...BREAKING, STUB_MARK_FAIL: 'sha-old' })
    expect(flagged.status, flagged.out).toBe(0)
  })

  it('updates a marked release under maintenance with --maintenance: on, the worker stopped, in place, off once every role runs', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW, '--maintenance'], BREAKING)
    expect(result.status, result.out).toBe(0)
    const on = result.calls.indexOf('exec -T admin node console/maintenance.mjs on --message')
    const stop = result.calls.indexOf('stop worker')
    const admin = result.calls.indexOf('up -d --no-deps admin')
    const worker = result.calls.indexOf('up -d --no-deps worker')
    const off = result.calls.indexOf('exec -T admin node console/maintenance.mjs off')
    expect(on).toBeGreaterThan(-1)
    expect(stop).toBeGreaterThan(on)
    expect(admin).toBeGreaterThan(stop)
    expect(worker).toBeGreaterThan(admin)
    expect(off).toBeGreaterThan(worker)
    expect(result.calls).not.toContain('stop public')
    expect(result.calls).not.toContain('--scale')
    expect(result.out).toContain('Updating admin in place (maintenance is on)')
    expect(result.out).not.toContain('earlier update left')
    // By the time it switches maintenance off, .env names the new image.
    expect(result.calls).toContain(`env-at-off ${NEW}`)
    expect(env()).toContain(`SHADE_IMAGE=${NEW}`)
  })

  it('does the same on the small profile, through the shade container, which has no worker to stop', () => {
    server(LIVE)
    writeFileSync(at(dir, 'etc', '.env'), `SHADE_IMAGE=${OLD}\nSHADE_PROFILE=small\n`)
    const result = run(['update', '--image', NEW, '--maintenance'], { ...BREAKING, STUB_PROFILE: 'small' })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('exec -T shade node console/maintenance.mjs on')
    expect(result.calls).toContain('exec -T shade node console/maintenance.mjs off')
    expect(result.calls).not.toContain('stop worker')
    expect(result.calls).not.toContain('--scale')
  })

  it('resumes a halfway update under maintenance, and a plain run then asks for the flag again', () => {
    server(LIVE)
    const stopped = run(['update', '--image', NEW, '--maintenance', '--timeout', '0'], { ...BREAKING, STUB_UNHEALTHY: 'admin' })
    expect(stopped.status).toBe(1)
    expect(env('.env.new')).toContain(`SHADE_IMAGE=${NEW}`)
    // Without the flag the pending update is still the marked release, whose running image does not carry the mark.
    writeFileSync(log, '')
    const plain = run(['update'], BREAKING)
    expect(plain.status).toBe(1)
    expect(plain.out).toContain('This update needs maintenance')
    writeFileSync(log, '')
    const resumed = run(['update', '--maintenance'], BREAKING)
    expect(resumed.status, resumed.out).toBe(0)
    expect(resumed.out).toContain(`Updating to ${NEW}; running now:`)
    expect(resumed.calls).toContain('maintenance.mjs on')
    expect(resumed.calls).toContain('maintenance.mjs off')
    expect(env()).toContain(`SHADE_IMAGE=${NEW}`)
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
  })

  it('does not ask again for a mark the running image already carries', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_MARKED_OLD: '0.1.0', STUB_MARKED_NEW: '0.1.0', STUB_BEFORE_ID: 'sha-old' })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('--scale admin=2')
    expect(result.calls).not.toContain('maintenance.mjs')
  })

  it('leaves maintenance on, and says how to roll forward with the flag, when a container does not get healthy', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW, '--maintenance', '--timeout', '0'], { ...BREAKING, STUB_UNHEALTHY: 'admin' })
    expect(result.status).toBe(1)
    expect(result.calls).toContain('maintenance.mjs on')
    expect(result.calls).not.toContain('maintenance.mjs off')
    expect(result.out).toContain(`roll forward with: shade update --image ${NEW} --maintenance`)
    expect(result.out).toContain('Maintenance stays on until then')
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
  })

  it('stops before updating any container when maintenance cannot be switched on', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW, '--maintenance'], { ...BREAKING, STUB_EXEC_FAIL: 'maintenance.mjs on' })
    expect(result.status).toBe(1)
    expect(result.out).toContain('Maintenance could not be switched on')
    expect(result.out).toContain('the new Caddyfile is already live')
    expect(result.calls).not.toContain('stop worker')
    expect(result.calls).not.toContain('up -d --no-deps admin')
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
  })

  it('warns, still replaces the script and says how to switch maintenance off by hand when it cannot', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW, '--maintenance'], { ...BREAKING, STUB_EXEC_FAIL: 'maintenance.mjs off' })
    expect(result.status).toBe(1)
    expect(result.out).toContain('maintenance could not be switched off')
    expect(result.out).toContain('docker compose exec admin node console/maintenance.mjs off')
    expect(result.out).toContain(`SHADE runs ${NEW}.`)
    expect(result.calls).toContain('docker run --rm ' + NEW + ' cat /app/deploy/shade')
    expect(env()).toContain(`SHADE_IMAGE=${NEW}`)
  })

  it('goes back when asked to: .env.new goes away and .env keeps the old image', () => {
    server(LIVE)
    run(['update', '--image', NEW, '--timeout', '0'], { STUB_UNHEALTHY: 'admin-new' })
    const back = run(['update', '--image', OLD], { STUB_IMAGE: OLD })
    expect(back.status, back.out).toBe(0)
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
    expect(existsSync(at(dir, 'etc', '.env.new'))).toBe(false)
  })

  it('takes the profile from the new settings', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_PROFILE: 'small' })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('--env-file .env.new up -d --no-deps --no-recreate --scale shade=2 shade')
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

describe.skipIf(!hasShell)('shade update, without a gap', { timeout: 90_000 }, () => {
  it('starts the new container beside the old one, stops the old one once the new is healthy, and goes on to the next role', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW])
    expect(result.status, result.out).toBe(0)
    for (const role of ['admin', 'public', 'worker']) {
      const scale = result.calls.indexOf(`--scale ${role}=2 ${role}`)
      const stop = result.calls.indexOf(`docker stop id-${role}\n`)
      expect(scale, role).toBeGreaterThan(-1)
      expect(stop, role).toBeGreaterThan(scale)
      expect(result.calls, role).toContain(`docker rm id-${role}\n`)
    }
    // One role at a time, in order: the admin's old container is gone before the public one gets a second.
    expect(result.calls.indexOf('docker stop id-admin\n')).toBeLessThan(result.calls.indexOf('--scale public=2'))
    expect(result.calls.indexOf('docker stop id-public\n')).toBeLessThan(result.calls.indexOf('--scale worker=2'))
  })

  it('recreates the container in place, with a warning, when the server lacks the memory for the role', () => {
    server(LIVE)
    writeFileSync(at(dir, 'meminfo'), meminfo(400 * 1024))
    const result = run(['update', '--image', NEW])
    expect(result.status, result.out).toBe(0)
    expect(result.out).toContain('Not enough free memory for a second admin container (about 512 MB needed, 400 MB free)')
    expect(result.calls).toContain('docker compose --env-file .env.new up -d --no-deps admin\n')
    expect(result.calls).not.toContain('--scale')
    expect(result.calls).not.toContain('docker stop')
  })

  it('wants the limit of the role: 600 MB free is enough beside the split roles and too little for the small profile', () => {
    server(LIVE)
    writeFileSync(at(dir, 'meminfo'), meminfo(600 * 1024))
    const split = run(['update', '--image', NEW])
    expect(split.status, split.out).toBe(0)
    expect(split.calls).toContain('--scale admin=2 admin')
    const small = run(['update', '--image', NEW], { STUB_PROFILE: 'small' })
    expect(small.status, small.out).toBe(0)
    expect(small.out).toContain('Not enough free memory for a second shade container (about 768 MB needed, 600 MB free)')
  })

  it('recreates in place, saying so, when free memory cannot be read', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { SHADE_MEMINFO: at(dir, 'missing') })
    expect(result.status, result.out).toBe(0)
    expect(result.out).toContain('The free memory could not be read')
    expect(result.out).not.toContain('unknown MB')
    expect(result.calls).not.toContain('--scale')
  })

  it('leaves the old container running and removes the new one when the new one does not get healthy', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW, '--timeout', '0'], { STUB_UNHEALTHY: 'admin-new' })
    expect(result.status).toBe(1)
    expect(result.calls).toContain('docker rm -f id-admin-new')
    expect(result.calls).not.toContain('docker stop')
    expect(result.calls).not.toContain('--scale public')
  })

  it('does not double a container whose settings did not change', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_SAME: 'worker' })
    expect(result.status, result.out).toBe(0)
    expect(result.out).toContain('worker already runs the new settings')
    expect(result.calls).not.toContain('--scale worker')
    expect(result.calls).toContain('--scale admin=2')
  })

  it('names the restarts of Postgres, Valkey and Caddy before it starts, and does them after the SHADE containers, Caddy last', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW])
    expect(result.status, result.out).toBe(0)
    for (const service of ['postgres', 'redis', 'caddy']) expect(result.out).toContain(`This release also restarts ${service}, after SHADE's containers`)
    expect(result.out.lastIndexOf('This release also restarts')).toBeLessThan(result.out.indexOf('Updating admin'))
    const at = (needle: string) => result.calls.lastIndexOf(needle)
    expect(at('--scale worker=2')).toBeLessThan(at('up -d --no-deps postgres'))
    expect(at('up -d --no-deps postgres')).toBeLessThan(at('up -d --no-deps redis'))
    expect(at('up -d --no-deps redis')).toBeLessThan(at('up -d --no-deps caddy'))
  })

  it('leaves Postgres, Valkey and Caddy alone when their settings did not change', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_SAME: 'postgres,redis,caddy' })
    expect(result.status, result.out).toBe(0)
    expect(result.out).not.toContain('This release also restarts')
    expect(result.calls).not.toContain('up -d --no-deps postgres')
    expect(result.calls).not.toContain('up -d --no-deps caddy')
  })
})

describe.skipIf(!hasShell)('shade update, after an update that stopped halfway', { timeout: 90_000 }, () => {
  it('removes a stopped container an earlier update left, and takes the second container as the new one', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_EXTRA: 'admin-left', STUB_STOPPED: 'admin-left' })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('docker rm -f id-admin-left')
    expect(result.out).toContain('Removing a stopped admin container an earlier update left')
    expect(result.calls.indexOf('docker rm -f id-admin-left')).toBeLessThan(result.calls.indexOf('--scale admin=2'))
    expect(result.calls).toContain('docker stop id-admin\n')
    expect(result.calls).not.toContain('docker stop id-admin-left')
  })

  it('keeps the container that is current of two running ones, and stops the other', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_EXTRA: 'admin-b', STUB_SAME: 'admin-b' })
    expect(result.status, result.out).toBe(0)
    expect(result.out).toContain('admin has 2 containers')
    expect(result.calls).toContain('docker stop id-admin\n')
    expect(result.calls).not.toContain('docker stop id-admin-b')
    expect(result.calls).not.toContain('--scale admin=2')
  })

  it('keeps the others, and removes the container that is current, when it never gets healthy', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW, '--timeout', '0'], {
      STUB_EXTRA: 'admin-b',
      STUB_SAME: 'admin-b',
      STUB_UNHEALTHY: 'admin-b'
    })
    expect(result.status).toBe(1)
    expect(result.calls).toContain('docker rm -f id-admin-b')
    expect(result.calls).not.toContain('docker stop id-admin\n')
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
  })

  it('recreates in place when two containers run and none is current', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_EXTRA: 'admin-b' })
    expect(result.status, result.out).toBe(0)
    expect(result.out).toContain('admin has 2 containers and none is current')
    expect(result.calls).toContain('up -d --no-deps admin\n')
    expect(result.calls).not.toContain('--scale admin=2')
  })
})

describe.skipIf(!hasShell)('shade update, a tag that names another image', { timeout: 90_000 }, () => {
  it('leaves a container alone when its settings and its image are the ones the tag names', () => {
    server(LIVE)
    const same = run(['update', '--image', NEW], { STUB_SAME: 'admin' })
    expect(same.out).toContain('admin already runs the new settings')
    expect(same.calls).not.toContain('--scale admin=2')
  })

  it('replaces a container whose settings match but whose image is not the one the tag names now', () => {
    server(LIVE)
    const rebuilt = run(['update', '--image', NEW], { STUB_SAME: 'admin', STUB_STALE_IMAGE: 'admin' })
    expect(rebuilt.status, rebuilt.out).toBe(0)
    expect(rebuilt.calls).toContain('--scale admin=2 admin')
  })

  it('does not claim success when a container runs another image than the tag names', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_STALE_IMAGE: 'admin-new,public-new,worker-new' })
    expect(result.status).toBe(1)
    expect(result.out).toContain('The update did not take effect')
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
  })
})

describe.skipIf(!hasShell)('shade update, a new container that goes wrong', { timeout: 90_000 }, () => {
  it('stops, with the old container kept, when the new one restarted', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_RESTARTS: 'admin-new' })
    expect(result.status).toBe(1)
    expect(result.out).toContain('The new admin container restarted (2 times)')
    expect(result.calls).not.toContain('docker stop')
    expect(result.calls).toContain('docker rm -f id-admin-new')
    expect(env()).toContain(`SHADE_IMAGE=${OLD}`)
  })

  it('stops when Compose makes no second container, leaving the old one serving', () => {
    server(LIVE)
    const result = run(['update', '--image', NEW], { STUB_NO_SECOND: '1' })
    expect(result.status).toBe(1)
    expect(result.out).toContain('admin did not get a second container')
    expect(result.calls).not.toContain('docker stop')
  })
})

describe.skipIf(!hasShell)('shade install', { timeout: 90_000 }, () => {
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

  it('prints numbered steps and writes every line to a timestamped log in SHADE_DIR', () => {
    server(STAGING)
    const result = run(install, { STUB_CA: STAGING })
    expect(result.status, result.out).toBe(0)
    expect(result.out).toContain('1/8 Checking the server')
    expect(result.out).toContain('ok 8/8 The first admin and the backup target')
    const logs = readdirSync(at(dir, 'etc')).filter(name => /^install-\d{8}-\d{6}\.log$/.test(name))
    expect(logs).toHaveLength(1)
    const text = readFileSync(at(dir, 'etc', logs[0]), 'utf8')
    expect(text).toContain('1/8 Checking the server')
    expect(text).toContain('SHADE runs.')
  })

  it('starts Caddy last, after every other container is healthy', () => {
    server(STAGING)
    const result = run(install, { STUB_CA: STAGING })
    expect(result.status, result.out).toBe(0)
    const up = result.calls.split('\n').filter(line => / up -d/.test(line))
    expect(up).toHaveLength(2)
    expect(up[0]).toMatch(/up -d postgres redis admin public worker$/)
    expect(up[1]).toMatch(/up -d caddy$/)
    expect(result.out.indexOf('worker is healthy')).toBeLessThan(result.out.indexOf('caddy is healthy'))
  })

  it('checks that each chosen domain resolves (ok when it does, a warning while it does not), before anything is written', () => {
    server(STAGING)
    const resolver = (name: string, body: string) => {
      writeFileSync(at(bin, name), `#!/bin/sh\n${body}\n`)
      chmodSync(at(bin, name), 0o755)
    }
    resolver('getent', 'echo "10.0.0.1 api.example.com"')
    const resolved = run(install, { STUB_CA: STAGING })
    expect(resolved.status, resolved.out).toBe(0)
    expect(resolved.out).toContain('ok       api.example.com resolves')
    for (const name of ['getent', 'host', 'dig', 'nslookup']) resolver(name, 'exit 1')
    const notYet = run(install, { STUB_CA: STAGING })
    expect(notYet.status, notYet.out).toBe(0)
    expect(notYet.out).toContain('DNS for api.example.com does not resolve')
    expect(notYet.out).toContain('A and AAAA records')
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

  it('prints the owner link from the admin log when no admin was made', () => {
    server(STAGING)
    const block = '===== SHADE: CREATE THE OWNER ACCOUNT =====\nOpen https://api.example.com/create-owner and enter this code: 7KQM-4XZP-93RT\n===== SHADE: CREATE THE OWNER ACCOUNT ====='
    const result = run(install, { STUB_CA: STAGING, STUB_OWNER_BLOCK: block })
    expect(result.status, result.out).toBe(0)
    expect(result.out).toContain('CREATE THE OWNER ACCOUNT')
    expect(result.out).toContain('7KQM-4XZP-93RT')
  })

  it('makes the first admin from the environment when not on a terminal (the password on stdin only)', () => {
    server(STAGING)
    const result = run(['install', '--api-domain', 'api.example.com', '--email', 'ops@example.com', '--image', NEW], {
      STUB_CA: STAGING,
      SHADE_ADMIN_EMAIL: 'owner@example.com',
      SHADE_ADMIN_NAME: 'The Owner',
      SHADE_ADMIN_PASSWORD: 'a-very-long-password'
    })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('compose exec -T admin node console/create-admin.mjs --email owner@example.com --name The Owner --password-stdin')
    expect(result.out).toContain('the first admin is owner@example.com')
    expect(result.out).not.toContain('CREATE THE OWNER ACCOUNT')
  })

  it('sets the backup target after start when --backup-url is given, the secret on stdin only', () => {
    server(STAGING)
    const result = run([...install, '--backup-url', 's3://backups/shade'], {
      STUB_CA: STAGING,
      SHADE_BACKUP_S3_ACCESS_KEY_ID: 'AKIAEXAMPLE',
      SHADE_BACKUP_S3_SECRET_ACCESS_KEY: 'secret'
    })
    expect(result.status, result.out).toBe(0)
    expect(result.calls).toContain('compose exec -T admin node console/backup-target.mjs set --url s3://backups/shade --access-key-id AKIAEXAMPLE --secret-stdin')
  })
})

describe.skipIf(!hasShell)('shade site add', { timeout: 90_000 }, () => {
  it('writes the site domain into .env, the site service into compose.override.yml, the new Caddyfile, and starts the site', () => {
    server(LIVE)
    writeFileSync(at(dir, 'etc', 'compose.override.yml'), '# Your own services beside SHADE (the site\'s container, named `site`, listening on 8080). `shade update` never\n# writes this file.\nservices: {}\n')
    const result = run(['site', 'add', '--domain', 'www.example.com', '--image', 'site:1'])
    expect(result.status, result.out).toBe(0)
    expect(env()).toContain('SHADE_SITE_DOMAIN=www.example.com')
    const override = readFileSync(at(dir, 'etc', 'compose.override.yml'), 'utf8')
    expect(override).toContain('site:')
    expect(override).toContain('image: site:1')
    expect(readFileSync(at(dir, 'etc', 'caddy', 'Caddyfile'), 'utf8')).toBe(caddyfile(LIVE))
    expect(result.calls).toContain('up -d site')
    expect(result.calls).toContain('caddy reload')
  })

  it('refuses to overwrite a compose.override.yml the operator wrote', () => {
    server(LIVE)
    writeFileSync(at(dir, 'etc', 'compose.override.yml'), 'services:\n  mine: {}\n')
    const result = run(['site', 'add', '--domain', 'www.example.com', '--image', 'site:1'])
    expect(result.status).toBe(1)
    expect(result.out).toContain('is yours')
    expect(readFileSync(at(dir, 'etc', 'compose.override.yml'), 'utf8')).toContain('mine')
  })
})
