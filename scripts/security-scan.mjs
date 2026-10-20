// The scans of decision 0071 that run in containers, at the versions CI pins, so they run the same locally until CI is
// back (points 4 and 5). Docker is the only thing needed; nothing is installed on the machine.
//
//   node scripts/security-scan.mjs secrets [<repository folder>]   gitleaks over the repository's whole history
//   node scripts/security-scan.mjs image <image>                     Trivy: the image's OS and Node packages
//   node scripts/security-scan.mjs config [<folder>]                 Trivy: misconfiguration (the Dockerfile)
//
// Exit 0: nothing found; 1: a finding (a secret; a high or critical vulnerability with a fix, or misconfiguration);
// 2: the scan could not run.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The tools' images, by version and digest (the same in .github/workflows/ci.yml). */
export const GITLEAKS = 'zricethezav/gitleaks:v8.21.2@sha256:0e99e8821643ea5b235718642b93bb32486af9c8162c8b8731f7cbdc951a7f46'
export const TRIVY = 'aquasec/trivy:0.65.0@sha256:a22415a38938a56c379387a8163fcb0ce38b10ace73e593475d3658d578b2436'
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

export function scan(kind, target) {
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
  if (kind === 'config') {
    const folder = mountPath(target ?? root)
    return docker(['run', '--rm', '-v', `${folder}:/src:ro`, '-v', `${TRIVY_CACHE}:/root/.cache/`, TRIVY,
      'config', ...trivy('--severity', 'HIGH,CRITICAL', '--exit-code', '1', '--skip-dirs', '**/node_modules'), '/src'])
  }
  return usage()
}

function usage() {
  console.error('usage: node scripts/security-scan.mjs secrets [<repository>] | image <image> | config [<folder>]')
  return 2
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exit(scan(process.argv[2], process.argv[3]))
}
