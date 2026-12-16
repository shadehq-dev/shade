// Verifies npm provenance for every package SHADE publishes (decision 0005): each published version on the
// registry must carry a provenance attestation (`dist.attestations` in its metadata), so `npm audit signatures`
// can verify it. The release workflow publishes with provenance (`permissions: id-token: write` and
// NPM_CONFIG_PROVENANCE=true) and runs this right after publishing; CI fails when a published package lacks one.
//
//   node scripts/release-provenance.mjs [--registry <https URL>]
//
// The registry is npm's public one unless `--registry` names another (https only). No token is needed: the
// metadata is public. `get` is injectable for the tests.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const root = fileURLToPath(new URL('..', import.meta.url))
const readJson = file => JSON.parse(readFileSync(file, 'utf8'))

/** npm's public registry. */
export const NPM_REGISTRY = 'https://registry.npmjs.org/'

/** The folders that hold workspace packages (pnpm-workspace.yaml), without the apps and tests. */
const packageFolders = repo => ['shade', 'shade/module-sdk', ...(existsSync(join(repo, 'packages')) ? readdirSync(join(repo, 'packages')).map(name => `packages/${name}`) : [])]

/** The packages SHADE publishes: those whose package.json has `publishConfig`, with their versions. */
export function publishedPackages(repo = root) {
  return packageFolders(repo)
    .filter(folder => existsSync(join(repo, folder, 'package.json')) && readJson(join(repo, folder, 'package.json')).publishConfig)
    .map((folder) => {
      const manifest = readJson(join(repo, folder, 'package.json'))
      return { name: manifest.name, version: manifest.version }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Reads a JSON document over https; throws when the registry does not answer. */
async function defaultGet(url) {
  const answer = await fetch(url, { headers: { accept: 'application/json' } })
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`)
  return answer.json()
}

/**
 * What is wrong with `name@version` on the registry (`metadata`, the package's document): the version is not
 * published, or it carries no provenance attestation (`dist.attestations`), which `npm audit signatures` needs.
 */
export function attestationProblems(name, version, metadata) {
  const dist = metadata?.versions?.[version]?.dist
  if (!dist) return [`${name}@${version} is not on the registry`]
  return dist.attestations ? [] : [`${name}@${version} has no provenance attestation (dist.attestations): publish with provenance and npm audit signatures verifies it`]
}

/**
 * The provenance problems of every package SHADE publishes, at the versions its package.json files carry:
 * each one's registry metadata read and checked for `dist.attestations`. `get` reads a URL's JSON (for tests).
 */
export async function provenanceProblems(packages, { registry = NPM_REGISTRY, get = defaultGet } = {}) {
  const problems = []
  for (const { name, version } of packages) {
    const url = `${registry}${name.replace('/', '%2f')}`
    let metadata
    try {
      metadata = await get(url)
    } catch (error) {
      problems.push(`${name}: its registry metadata could not be read (${url}): ${error instanceof Error ? error.message : error}`)
      continue
    }
    problems.push(...attestationProblems(name, version, metadata))
  }
  return problems
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values } = parseArgs({ options: { registry: { type: 'string' } } })
  const registry = values.registry ?? NPM_REGISTRY
  if (!/^https:\/\//.test(registry)) {
    console.error(`The registry must be an https:// address, not ${registry}`)
    process.exitCode = 1
  } else {
    const packages = publishedPackages()
    provenanceProblems(packages, { registry }).then((problems) => {
      if (problems.length) {
        console.error(`Published packages without verified provenance:\n- ${problems.join('\n- ')}`)
        process.exitCode = 1
      } else {
        console.log(`Every published package has a provenance attestation: ${packages.map(each => `${each.name}@${each.version}`).join(', ')}`)
      }
    }).catch((error) => {
      console.error(error instanceof Error ? error.message : error)
      process.exitCode = 1
    })
  }
}
