import { satisfiesVersion } from '../../../../kernel/modules/compat.ts'
import { DASH_STYLE_PATH, MODULE_ROOT_ATTRIBUTE } from '../shared/dash-host.ts'
import { packageCapabilities, packageUses, PackedModulePackage } from '../shared/packages.ts'
import type { AdvisoryList, ApprovalChecks, ApprovalFinding } from '../shared/trust.ts'
import { importedModules, unpackPackage } from './packages.ts'

/*
 * The approval flow's checks of a server package (decision 0011 point 6; module platform design §2.3 step 2), worked
 * out from the package alone: the source isn't on the instance, and nothing in the package runs. Information for the
 * admin, not a gate: they catch mistakes and show what the code says it does, they do not stop code that sets out to
 * do more. Pure.
 */

/** The `node:` built-ins flagged as risky on the approval screen. */
export const RISKY_NODE_MODULES = ['child_process', 'worker_threads', 'fs', 'net', 'http', 'https', 'http2', 'tls', 'dgram', 'vm', 'module', 'process', 'inspector'] as const

/** The SDK's testing entries, as `shade-module build` refuses them (`TEST_ENTRY_IMPORT` in module-sdk/tools/package.ts). */
const TEST_ENTRY_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`](@shadestack\/module-sdk\/(?:testing|test-database))(?:\.[jt]s)?["'`]/g

/** `process.env`, `process['env']` and `process["env"]`, as the build's environment check reads them. */
const ENVIRONMENT_READ = /\bprocess\s*(?:\.\s*env\b|\[\s*["'`]env["'`]\s*\])/g

/**
 * Calls of the global `fetch` (`fetch(`, `globalThis.fetch(`, `globalThis['fetch'](`), not a method of the same name
 * (`client.fetch(`): a trusted module's outgoing calls go through `moduleFetch` (decision 0011 point 13), and these
 * don't. Its own code and its dependencies alike.
 */
const DIRECT_FETCH = /(?:(?<![\w$.])|\bglobalThis\s*\.\s*)fetch\s*\(|\bglobalThis\s*\[\s*["'`]fetch["'`]\s*\]\s*\(/g

/** Host names in `http://` and `https://` literals. */
const URL_HOST = /\bhttps?:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)/gi

/** The built-in a `node:` (or bare built-in) import names, without a subpath: `node:fs/promises` is `fs`. */
function builtinOf(module: string): string | null {
  const name = module.startsWith('node:') ? module.slice('node:'.length) : module
  const base = name.split('/')[0]!
  return (RISKY_NODE_MODULES as readonly string[]).includes(base) ? base : null
}

/** Whether `host` is one of `declared`: the same name, or under a `*.` wildcard's domain. */
function isDeclared(host: string, declared: readonly string[]): boolean {
  return declared.some(entry => entry === host || (entry.startsWith('*.') && host.endsWith(entry.slice(1))))
}

/** `name@version` (scoped names keep their `@`): the name and the version, or null. */
function splitBundled(entry: string): { name: string, version: string } | null {
  const at = entry.lastIndexOf('@')
  if (at <= 0) return null
  return { name: entry.slice(0, at), version: entry.slice(at + 1) }
}

/** A selector list split at its top-level commas (not those inside `:is(…)`, `:where(…)` or `[…]`). */
function selectors(list: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let index = 0; index < list.length; index++) {
    const char = list[index]
    if (char === '(' || char === '[') depth++
    else if (char === ')' || char === ']') depth--
    else if (char === ',' && depth === 0) {
      parts.push(list.slice(start, index))
      start = index + 1
    }
  }
  parts.push(list.slice(start))
  return parts.map(part => part.trim()).filter(Boolean)
}

/** At-rules whose blocks hold style rules; the others (`@keyframes`, `@font-face`, `@property`…) hold none. */
const GROUPING = new Set(['media', 'supports', 'layer', 'container', 'document', 'starting-style'])

/**
 * The style rules of a stylesheet that reach outside the module's own markup: every selector of every style rule
 * must be under `[data-shade-module="<name>"]`, as `shade-module build` scopes them. `@import` and `@scope` are never
 * scoped. Strings and comments are stepped over.
 */
export function unscopedRules(css: string, plugin: string): string[] {
  const markers = [`[${MODULE_ROOT_ATTRIBUTE}="${plugin}"]`, `[${MODULE_ROOT_ATTRIBUTE}='${plugin}']`, `[${MODULE_ROOT_ATTRIBUTE}=${plugin}]`]
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const found: string[] = []
  const stack: ('rules' | 'other')[] = ['rules']
  let prelude = ''
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    if (char === '"' || char === '\'') {
      const end = text.indexOf(char, index + 1)
      const stop = end < 0 ? text.length : end
      prelude += text.slice(index, stop + 1)
      index = stop
      continue
    }
    if (char === '{') {
      const rule = prelude.trim()
      prelude = ''
      if (stack.at(-1) !== 'rules') {
        stack.push('other')
      } else if (rule.startsWith('@')) {
        const name = /^@([-\w]+)/.exec(rule)?.[1]?.toLowerCase() ?? ''
        if (name === 'scope') found.push(rule)
        stack.push(GROUPING.has(name) ? 'rules' : 'other')
      } else {
        if (!selectors(rule).every(selector => markers.some(marker => selector.includes(marker)))) found.push(rule)
        // Nested rules (`&:hover`) sit under a scoped one.
        stack.push('other')
      }
    } else if (char === '}') {
      if (stack.length > 1) stack.pop()
      prelude = ''
    } else if (char === ';') {
      if (stack.at(-1) === 'rules' && /^@import\b/i.test(prelude.trim())) found.push(prelude.trim())
      prelude = ''
    } else {
      prelude += char
    }
  }
  return found
}

/**
 * The checks of one server package (its files, `bundled` list and declaration) against the shipped advisory list
 * (decision 0011 point 6; module platform design §2.3 step 2, its seven checks):
 * 1. imports: the modules `module.mjs` imports (`importedModules`), risky `node:` built-ins flagged;
 * 2. what it declares it does (capabilities, uses, admin places), which every start holds the code to;
 * 3. known-vulnerable dependencies: `bundled` against the advisory list, "unknown" without `bundled`;
 * 4. outbound hosts: those `network` declares, and those in `https?://` literals of `module.mjs` that it doesn't;
 * 5. no testing entries: imports of the SDK's testing entries in `module.mjs` and its admin files;
 * 6. environment reads: `process.env` anywhere in `module.mjs`, dependencies included; and calls of the global
 *    `fetch`, which `moduleFetch`'s rules don't bound (decision 0011 point 13);
 * 7. stylesheet scoped: every rule of `dash-dist/style.css` under the module's own markup.
 * Every finding the admin must acknowledge is in `findings`, with an id that stays the same for the same package.
 */
export function approvalChecks(pkg: Readonly<Record<string, unknown>>, advisories: AdvisoryList): ApprovalChecks {
  // The input is either a packed envelope (from upload) or a full unpacked package (from storage). Read the fields
  // from whichever form it is; if neither parses, the checks run without code or declaration to read.
  let content: Record<string, unknown> = {}
  let files: Record<string, string> = {}
  const isPacked = 'encoding' in pkg && 'data' in pkg
  if (isPacked) {
    try {
      const unpacked = unpackPackage(PackedModulePackage.parse(pkg))
      content = unpacked as unknown as Record<string, unknown>
      files = unpacked.files
    } catch {
      // A file that doesn't unpack leaves the checks without code to read.
    }
  } else {
    content = pkg
    files = (pkg.files && typeof pkg.files === 'object' ? pkg.files : {}) as Record<string, string>
  }
  const name = typeof content.name === 'string' ? content.name : ''
  const code = files['module.mjs'] ?? ''
  const findings: ApprovalFinding[] = []

  const imports = importedModules(code).map(module => ({ module, risky: builtinOf(module) !== null }))
  for (const { module, risky } of imports) if (risky) findings.push({ id: `import:${module}`, kind: 'import', subject: module })

  const capabilities = packageCapabilities(content)
  const dashPlaces = content.dashPlaces && typeof content.dashPlaces === 'object'
    ? Object.entries(content.dashPlaces as Record<string, unknown>).flatMap(([kind, list]) => Array.isArray(list) ? list.map(item => `${kind}: ${String(item)}`) : [])
    : []
  const declared = {
    capabilities: Object.entries(capabilities).map(([capability, resolved]) => ({ name: capability, need: resolved!.need, lines: [...resolved!.lines] })),
    uses: packageUses(content),
    dashPlaces
  }

  let vulnerable: ApprovalChecks['vulnerable'] = null
  if (Array.isArray(content.bundled)) {
    const bundled = content.bundled.filter((entry): entry is string => typeof entry === 'string')
    const matches: NonNullable<ApprovalChecks['vulnerable']>['advisories'] = []
    for (const entry of bundled) {
      const parts = splitBundled(entry)
      if (!parts) continue
      for (const advisory of advisories.advisories) {
        if (advisory.package === parts.name && satisfiesVersion(parts.version, advisory.versions)) matches.push({ ...advisory, bundled: entry })
      }
    }
    vulnerable = { advisories: matches, asOf: advisories.asOf, bundled: bundled.length }
    for (const match of matches) findings.push({ id: `advisory:${match.bundled}:${match.id}`, kind: 'advisory', subject: match.bundled, detail: match.id })
  } else {
    findings.push({ id: 'bundled-unknown:', kind: 'bundled-unknown', subject: '' })
  }

  const network = capabilities.network?.params as { hosts?: unknown } | undefined
  const declaredHosts = Array.isArray(network?.hosts) ? network.hosts.filter((host): host is string => typeof host === 'string').sort() : []
  const found = new Set([...code.matchAll(URL_HOST)].map(match => match[1]!.toLowerCase()))
  const undeclared = [...found].filter(host => !isDeclared(host, declaredHosts)).sort()
  for (const host of undeclared) findings.push({ id: `host:${host}`, kind: 'host', subject: host })

  const scripts = Object.entries(files).filter(([path]) => path === 'module.mjs' || /^dash-dist\/.*\.m?js$/.test(path))
  const testEntries = [...new Set(scripts.flatMap(([, text]) => [...text.matchAll(TEST_ENTRY_IMPORT)].map(match => match[1]!)))].sort()
  for (const entry of testEntries) findings.push({ id: `test-entry:${entry}`, kind: 'test-entry', subject: entry })

  const environmentReads = [...code.matchAll(ENVIRONMENT_READ)].length
  if (environmentReads) findings.push({ id: `environment:${environmentReads}`, kind: 'environment', subject: String(environmentReads) })
  const directFetches = [...code.matchAll(DIRECT_FETCH)].length
  if (directFetches) findings.push({ id: `fetch:${directFetches}`, kind: 'fetch', subject: String(directFetches) })

  const style = files[DASH_STYLE_PATH]
  const stylesheetScoped = style != null ? unscopedRules(style, name).length === 0 : null
  if (stylesheetScoped === false) findings.push({ id: 'stylesheet:', kind: 'stylesheet', subject: DASH_STYLE_PATH })

  return { imports, declared, vulnerable, hosts: { declared: declaredHosts, undeclared }, testEntries, environmentReads, stylesheetScoped, findings }
}
