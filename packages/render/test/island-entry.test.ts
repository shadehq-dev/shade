import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * What a page's browser bundle carries for SHADE's client islands and widgets (decision 0017). Client islands are
 * interpreted in the browser, so their runtime ships there; the resolver, the embed sanitiser, the tree's schemas
 * (and zod), the type checker and the compilers must not. This follows every import a browser loads from the
 * islands' entries and the four renderers' island components (a bundler can only drop less), and holds them to a
 * budget of source.
 */

const PACKAGES = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/** The `exports` of SHADE's workspace packages, to resolve `@shadestack/<package>/<entry>`. */
function workspaceEntry(specifier: string): string | null {
  const [, name, sub] = /^@shadestack\/([a-z-]+)(\/.+)?$/.exec(specifier) ?? []
  if (!name) return null
  const folder = name === 'core' ? join(PACKAGES, '../shade') : join(PACKAGES, name)
  const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { exports: Record<string, string | Record<string, string>> }
  const target = manifest.exports[sub ? `.${sub}` : '.']
  if (!target) throw new Error(`${specifier} is not exported`)
  return join(folder, typeof target === 'string' ? target : target.default!)
}

function file(base: string): string {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  throw new Error(`No module at ${base}`)
}

/** The runtime imports of a module: static and dynamic, never `import type` or `export type`. */
function importsOf(source: string): string[] {
  const out: string[] = []
  const script = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  for (const match of script.matchAll(/(?:^|[\n;])\s*(import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/g)) {
    if (!match[2]) out.push(match[3]!)
  }
  for (const match of script.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) if (!OWN_CHUNKS.has(match[1]!)) out.push(match[1]!)
  return out
}

/**
 * Loaded on their own, only on a page that needs them (as Astro loads the interactions in a script of their own): a
 * framework's `import()` of one starts a chunk that is checked as an entry of its own below, not counted in the islands' budget.
 */
const OWN_CHUNKS = new Set(['@shadestack/interactions/runtime', '@shadestack/render/server-islands', '@shadestack/client/account', '@shadestack/client/challenge', './account', './socket.ts'])

/** Every module a browser loads from `entries`, and the packages outside SHADE they import. */
function graph(entries: readonly string[]): { files: Map<string, number>, external: Set<string> } {
  const files = new Map<string, number>()
  const external = new Set<string>()
  const stack = entries.map(entry => resolve(PACKAGES, entry))
  while (stack.length) {
    const path = stack.pop()!
    if (files.has(path)) continue
    const source = readFileSync(path, 'utf8')
    files.set(path, source.length)
    // A `.svelte` or `.astro` component: what its scripts import (an Astro component's frontmatter runs on the server).
    const scripts = path.endsWith('.svelte') ? [...source.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]!) : path.endsWith('.astro') ? [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]!) : [source]
    for (const specifier of scripts.flatMap(importsOf)) {
      if (specifier.endsWith('.css')) continue
      if (specifier.startsWith('.')) stack.push(file(resolve(dirname(path), specifier)))
      else if (specifier.startsWith('@shadestack/')) stack.push(file(workspaceEntry(specifier)!))
      else external.add(specifier)
    }
  }
  return { files, external }
}

const NEVER_IN_THE_BROWSER = [
  'render/src/resolve.ts', 'render/src/sanitize.ts', 'render/src/tokenize.ts', 'render/src/index.ts', 'render/src/conformance',
  'tree/src/index.ts', 'tree/src/validate.ts', 'tree/src/nodes.ts', 'tree/src/values.ts',
  'expressions/src/index.ts', 'expressions/src/check.ts', 'expressions/src/compile.ts', 'expressions/src/formula.ts',
  'client/src/index.ts', 'shade/exports'
]

/**
 * The most source (in characters, before minifying) the islands and widgets may bring to a browser. Raised from 200 k
 * for the account action's client (layout plan step 2, 31 October 2026), which every page with an account part needs,
 * from 210 k for the mode switch and the copy action, and from 215 k for the deferred islands' base path (7 November 2026);
 * back to 210 k, room for what comes next, once the route calls' client and the account action became chunks of their own;
 * to 215 k for the islands' stop and the one-send-at-a-time guard (11 November 2026);
 * to 216 k for the island's second look at its data when the parser hadn't reached it, and to 217 k with the tabs'
 * and menu's upgrade from their no-script markup (K5; 13 November 2026);
 * to 219.5 k for the islands' socket state and the listenSocket and sendSocket actions, which every framework's entry
 * carries (C13, merged in phase C wave 1, 17 November 2026: Nuxt's 218,427 bytes the largest, about 1 k of room);
 * to 223 k for the DOM names a bound control name is checked against (E3a, 18 November 2026: the forms plugin's Form
 * starter names its controls by field key; `sendForm`'s removal gave some back; Nuxt's 221,759 bytes the largest);
 * to 224 k for what HT1 and WS-AI added to every entry (19 November 2026: Nuxt's 223,468 and Next's 223,235 bytes were
 * over 223 k by 468 and 235; nothing in the added code was obviously avoidable, so about 500 bytes of room).
 */
const BUDGET = 224_000

describe('the client islands\' browser bundle (decision 0017)', () => {
  const entries = {
    'the islands\' runtime': ['render/src/island-entry.ts'],
    'the DOM runtime and widgets (Astro)': ['render/src/dom/index.ts', 'astro/src/tree/ShadeClientIsland.astro', 'astro/src/tree/ShadeTree.astro'],
    'Next\'s client island': ['next/src/island.tsx'],
    'Nuxt\'s components': ['nuxt/src/tree.ts'],
    'SvelteKit\'s components': ['sveltekit/src/ShadeTree.svelte', 'sveltekit/src/ShadeClientIsland.svelte'],
    // Its own chunk, loaded only on a page with interactions (`OWN_CHUNKS`); Astro's script loads the same.
    'the interactions\' runtime': ['interactions/src/runtime.ts', 'astro/src/tree/ShadeInteractions.astro'],
    // Its own chunk, loaded only on a static page with deferred server islands (Next, Nuxt, SvelteKit).
    'the deferred server islands\' loader': ['render/src/dom/server-islands.ts'],
    // Their own chunks, loaded only when an island calls a route, has an account step or listens to a socket.
    'the route calls\' client': ['client/src/account.ts'],
    'the proof-of-work solver': ['client/src/challenge.ts'],
    'the account action': ['render/src/account.ts'],
    // Its own chunk, loaded only when an island listens to a socket (decision 0011 point 21.6).
    'the sockets chunk': ['render/src/socket.ts']
  }

  for (const [name, from] of Object.entries(entries)) {
    it(`${name}: no resolver, sanitiser, schemas or compilers, within ${BUDGET / 1000} k of source`, () => {
      const { files, external } = graph(from)
      const paths = [...files.keys()].map(path => path.replaceAll('\\', '/'))
      for (const never of NEVER_IN_THE_BROWSER) expect(paths.filter(path => path.includes(`/${never}`)), never).toEqual([])
      // SvelteKit's own `$app/paths` (the base path) is the app's, not a package's.
      expect([...external].filter(name => !['react', 'vue', 'svelte', '$app/paths'].includes(name) && !name.startsWith('next/'))).toEqual([])
      expect(external.has('zod')).toBe(false)
      const size = [...files.values()].reduce((sum, length) => sum + length, 0)
      expect(size).toBeLessThan(BUDGET)
    })
  }
})
