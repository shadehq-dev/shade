// The scans of decision 0018 that run in containers, at the versions CI pins, so they run the same locally until CI is
// back (points 4 and 5). Docker is the only thing needed; nothing is installed on the machine.
//
//   node scripts/security-scan.mjs secrets [<repository folder>]   gitleaks over the repository's whole history
//   node scripts/security-scan.mjs image <image>                     Trivy: the image's OS and Node packages
//   node scripts/security-scan.mjs sbom <image> <file>               Trivy: the image's bill of materials (CycloneDX)
//   node scripts/security-scan.mjs config [<folder>]                 Trivy: misconfiguration (the Dockerfile)
//   node scripts/security-scan.mjs deps [<folder>]                   OSV-Scanner: known vulnerabilities in every lockfile
//   node scripts/security-scan.mjs code [<folder>]                   Semgrep: unsafe code patterns (TypeScript, Node)
//   node scripts/security-scan.mjs dockerfile [<folder>]             hadolint: every Dockerfile the repository tracks
//   node scripts/security-scan.mjs changed [<base>]                  which of deps, code and dockerfile a change needs
//                                                                    (CI's pull requests; every one without a base)
//
// Exit 0: nothing found; 1: a finding (a secret; a high or critical vulnerability with a fix, or misconfiguration; any
// known vulnerability in a lockfile not in osv-scanner.toml; a Semgrep rule of ERROR severity; any hadolint
// finding); 2: the scan could not run.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The tools' images, by version and digest (the same in .github/workflows/ci.yml). */
export const GITLEAKS = 'zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f'
export const TRIVY = 'aquasec/trivy:0.76.2@sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb'
export const OSV_SCANNER = 'ghcr.io/google/osv-scanner:v2.7.1@sha256:a70ffffc2bfd33482953e5d6b64c6fcdb30239717a07b0f0d3ab2859ce3e4cde'
export const SEMGREP = 'semgrep/semgrep:1.185.0@sha256:67518c174185a2043fdbed16c70631b79209499b3671178e7194379b48295a0d'
export const HADOLINT = 'hadolint/hadolint:v2.15.1@sha256:32dac94127fd60b7b7e3fbfc65e1383b9b5e25c9bfd7b8536de7a539fe68a12d'
/** Semgrep's registry rulesets: there is none for Vue, and Semgrep doesn't read .vue files. */
export const SEMGREP_RULES = ['p/javascript', 'p/typescript', 'p/nodejs', 'p/xss', 'p/jwt']
/** Trivy's vulnerability database, kept between runs. */
const TRIVY_CACHE = 'shade-trivy-cache'

const root = fileURLToPath(new URL('..', import.meta.url))

/** A host path as Docker takes it in a bind mount (forward slashes, also on Windows). */
const mountPath = path => resolve(path).replaceAll('\\', '/')

function docker(args) {
  // Git Bash on Windows would rewrite the container's paths; Docker gets them as written.
  const result = spawnSync('docker', args, { stdio: 'inherit', env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
  if (result.error) {
    console.error(`Docker could not run: ${result.error.message}`)
    return 2
  }
  return result.status === 0 ? 0 : result.status === 1 ? 1 : 2
}

const trivy = (...args) => ['--disable-telemetry', '--skip-version-check', ...args]

/** Semgrep's arguments: no metrics, the rulesets, and a finding only of an ERROR rule fails. */
export const semgrep = () => ['semgrep', 'scan', '--metrics=off', '--disable-version-check', ...SEMGREP_RULES.flatMap(rules => ['--config', rules]),
  '--severity', 'ERROR', '--error']

/** A Dockerfile by its name: `Dockerfile`, `Dockerfile.<name>` or `<name>.Dockerfile`, in any folder. */
export const isDockerfile = path => /(^|\/)(Dockerfile(\.[^/]+)?|[^/]+\.Dockerfile)$/.test(path)

/** The scans a change to `paths` needs (CI runs only those on a pull request). */
export function affected(paths) {
  // A change to the scans themselves runs them all.
  const all = paths.some(path => path === 'scripts/security-scan.mjs' || path.startsWith('.github/workflows/'))
  return {
    deps: all || paths.some(path => /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|osv-scanner\.toml)$/.test(path)),
    code: all || paths.some(path => /\.(ts|mts|cts|js|mjs|cjs)$/.test(path) || path === '.semgrepignore'),
    dockerfile: all || paths.some(path => isDockerfile(path) || path === '.hadolint.yaml')
  }
}

const git = (folder, ...args) => spawnSync('git', ['-C', folder, ...args], { encoding: 'utf8' })

export function scan(kind, target, file) {
  if (kind === 'secrets') {
    const repository = mountPath(target ?? root)
    if (!existsSync(`${repository}/.git`)) {
      console.error(`${repository} is not a git repository`)
      return 2
    }
    // A submodule's .git is a file pointing into its workspace's .git/modules: then the workspace is mounted.
    let mount = repository
    let inside = '/repo'
    if (statSync(`${repository}/.git`).isFile()) {
      const gitdir = mountPath(resolve(repository, readFileSync(`${repository}/.git`, 'utf8').replace(/^gitdir:\s*/, '').trim()))
      const at = gitdir.indexOf('/.git/modules/')
      if (at < 0) {
        console.error(`${repository}/.git points to ${gitdir}, which is no workspace's submodule`)
        return 2
      }
      mount = gitdir.slice(0, at)
      inside = `/repo/${relative(mount, repository).replaceAll('\\', '/')}`
    }
    return docker(['run', '--rm', '-v', `${mount}:/repo:ro`, '-w', inside, GITLEAKS, 'git', '--redact', '--no-banner', '--exit-code', '1', inside])
  }
  if (kind === 'image') {
    if (!target) return usage()
    return docker(['run', '--rm', '-v', '/var/run/docker.sock:/var/run/docker.sock', '-v', `${TRIVY_CACHE}:/root/.cache/`, TRIVY,
      'image', ...trivy('--scanners', 'vuln', '--severity', 'HIGH,CRITICAL', '--ignore-unfixed', '--exit-code', '1'), target])
  }
  if (kind === 'sbom') {
    // The image's software bill of materials, as CycloneDX, for the release (the release gates' `sbom`).
    if (!target || !file) return usage()
    const out = resolve(file)
    mkdirSync(dirname(out), { recursive: true })
    return docker(['run', '--rm', '-v', '/var/run/docker.sock:/var/run/docker.sock', '-v', `${TRIVY_CACHE}:/root/.cache/`,
      '-v', `${mountPath(dirname(out))}:/out`, TRIVY, 'image', ...trivy('--format', 'cyclonedx', '--output', `/out/${basename(out)}`), target])
  }
  if (kind === 'config') {
    const folder = mountPath(target ?? root)
    return docker(['run', '--rm', '-v', `${folder}:/src:ro`, '-v', `${TRIVY_CACHE}:/root/.cache/`, TRIVY,
      'config', ...trivy('--severity', 'HIGH,CRITICAL', '--exit-code', '1', '--skip-dirs', '**/node_modules'), '/src'])
  }
  if (kind === 'deps') {
    // osv-scanner.toml beside a lockfile holds the advisories that don't reach SHADE, each with its reason.
    const folder = mountPath(target ?? root)
    return docker(['run', '--rm', '-v', `${folder}:/src:ro`, OSV_SCANNER, 'scan', 'source', '--recursive', '/src'])
  }
  if (kind === 'code') {
    const folder = mountPath(target ?? root)
    return docker(['run', '--rm', '-v', `${folder}:/src:ro`, '-w', '/src', SEMGREP, ...semgrep()])
  }
  if (kind === 'dockerfile') {
    const folder = mountPath(target ?? root)
    const listed = git(folder, 'ls-files')
    if (listed.status !== 0) {
      console.error(`${folder} is not a git repository`)
      return 2
    }
    const dockerfiles = listed.stdout.split('\n').filter(isDockerfile)
    if (dockerfiles.length === 0) return 0
    return docker(['run', '--rm', '-v', `${folder}:/src:ro`, '-w', '/src', HADOLINT, 'hadolint', ...dockerfiles])
  }
  if (kind === 'changed') {
    // For CI's step output (`name=true`): every scan without a base, otherwise those the change since it needs.
    let kinds = { deps: true, code: true, dockerfile: true }
    if (target) {
      const changed = git(root, 'diff', '--name-only', `${target}...HEAD`)
      if (changed.status !== 0) {
        console.error(changed.stderr.trim())
        return 2
      }
      kinds = affected(changed.stdout.split('\n').filter(Boolean))
    }
    for (const [name, needed] of Object.entries(kinds)) console.log(`${name}=${needed}`)
    return 0
  }
  return usage()
}

function usage() {
  console.error('usage: node scripts/security-scan.mjs secrets [<repository>] | image <image> | sbom <image> <file> | config [<folder>] | deps [<folder>]'
    + ' | code [<folder>] | dockerfile [<folder>] | changed [<base>]')
  return 2
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exit(scan(process.argv[2], process.argv[3], process.argv[4]))
}
