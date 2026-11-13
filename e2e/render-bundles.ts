import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/*
 * The four renderers' pages built for a real browser (decision 0017): each framework's own server rendering and its
 * own hydration of the same resolved page, bundled from the packages' sources with esbuild. esbuild is the API's own
 * (it builds the server with it), and React, Vue and Svelte the framework packages' own: no dependency of its own.
 * Svelte components are compiled with the Svelte package's compiler, for the browser in development mode, so each framework reports
 * a hydration mismatch.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES = join(ROOT, 'packages')

interface BuildResult { outputFiles: { text: string }[] }
interface Plugin { name: string, setup: (build: PluginBuild) => void }
interface PluginBuild {
  onResolve: (options: { filter: RegExp }, callback: (args: { path: string }) => { path: string, namespace: string }) => void
  onLoad: (options: { filter: RegExp, namespace?: string }, callback: (args: { path: string }) => Promise<{ contents: string, loader: 'js', resolveDir: string }>) => void
}
interface Esbuild { build: (options: Record<string, unknown>) => Promise<BuildResult> }
interface SvelteCompiler { compile: (source: string, options: { filename: string, generate: 'client' | 'server', dev: boolean }) => { js: { code: string } } }

// esbuild from the API, which builds its server with it.
const esbuild = createRequire(join(ROOT, 'apps/api/package.json'))('esbuild') as Esbuild
async function svelteCompiler(): Promise<SvelteCompiler> {
  const loaded = await import(pathToFileURL(createRequire(join(PACKAGES, 'sveltekit/package.json')).resolve('svelte/compiler')).href) as SvelteCompiler & { default?: SvelteCompiler }
  return typeof loaded.compile === 'function' ? loaded : loaded.default!
}

/** A Svelte harness around `ShadeTree`, so a test can give it another page (as SvelteKit does between pages of a route). */
const SVELTE_HARNESS = `<script>
  import { onMount } from 'svelte'
  import ShadeTree from './ShadeTree.svelte'
  let { results } = $props()
  let index = $state(0)
  onMount(() => {
    window.renderPage = (next) => { index = next }
  })
</script>
<ShadeTree result={results[index]} />`

function sveltePlugin(generate: 'client' | 'server'): Plugin {
  return {
    name: 'svelte',
    setup(build) {
      build.onResolve({ filter: /^shade-harness$/ }, () => ({ path: join(PACKAGES, 'sveltekit/src/Harness.svelte'), namespace: 'harness' }))
      const load = async (path: string, source: string) => {
        const { compile } = await svelteCompiler()
        return { contents: compile(source, { filename: path, generate, dev: generate === 'client' }).js.code, loader: 'js' as const, resolveDir: dirname(path) }
      }
      build.onLoad({ filter: /.*/, namespace: 'harness' }, async ({ path }) => load(path, SVELTE_HARNESS))
      // SvelteKit's own `$app/paths`, there without SvelteKit: `resolve` under the base path the page set (SvelteKit 3
      // has no `base` any more).
      build.onResolve({ filter: /^\$app\/paths$/ }, ({ path }) => ({ path, namespace: 'app-paths' }))
      build.onLoad({ filter: /.*/, namespace: 'app-paths' }, async () => ({ contents: `export const resolve = pathname => ${BASE} + pathname`, loader: 'js', resolveDir: PACKAGES }))
      build.onLoad({ filter: /\.svelte$/ }, async ({ path }) => load(path, readFileSync(path, 'utf8')))
    }
  }
}

export type Framework = 'react' | 'vue' | 'svelte'

const READ_RESULTS = 'const results = JSON.parse(document.getElementById(\'results\').textContent)'
/** The site's base path a page may set (`window.shadeBase`), as each framework gives it: Next's `basePath`, Nuxt's `app.baseURL`, SvelteKit's `$app/paths`. */
const BASE = '(globalThis.shadeBase ?? \'\')'

/** Each framework's server and browser entries, and where they resolve from (the framework package's own folder). */
const ENTRIES: Record<Framework, { dir: string, server: string, client: string }> = {
  react: {
    dir: join(PACKAGES, 'next/src'),
    server: `import { createElement } from 'react'
      import { renderToString } from 'react-dom/server'
      import { ShadeTree } from './tree'
      export const html = (results) => renderToString(createElement(ShadeTree, { result: results[0] }))`,
    client: `import { createElement } from 'react'
      import { hydrateRoot } from 'react-dom/client'
      import { ShadeTree } from './tree'
      ${READ_RESULTS}
      const basePath = ${BASE}
      const root = hydrateRoot(document.getElementById('app'), createElement(ShadeTree, { result: results[0], basePath }), { onRecoverableError: error => window.hydrationErrors.push(String(error)) })
      window.renderPage = index => root.render(createElement(ShadeTree, { result: results[index], basePath }))
      window.ready = true`
  },
  vue: {
    dir: join(PACKAGES, 'nuxt/src'),
    server: `import { createSSRApp, h } from 'vue'
      import { renderToString } from 'vue/server-renderer'
      import { ShadeTree } from './tree'
      export const html = (results) => renderToString(createSSRApp({ render: () => h(ShadeTree, { result: results[0] }) }))`,
    client: `import { createSSRApp, h, shallowRef } from 'vue'
      import { SHADE_BASE, ShadeTree } from './tree'
      ${READ_RESULTS}
      const current = shallowRef(results[0])
      const app = createSSRApp({ render: () => h(ShadeTree, { result: current.value }) })
      app.provide(SHADE_BASE, ${BASE})
      app.config.warnHandler = message => window.hydrationErrors.push(message)
      app.mount('#app')
      window.renderPage = index => { current.value = results[index] }
      window.ready = true`
  },
  svelte: {
    dir: join(PACKAGES, 'sveltekit/src'),
    server: `import { render } from 'svelte/server'
      import Harness from 'shade-harness'
      export const html = (results) => render(Harness, { props: { results } }).body`,
    client: `import { hydrate } from 'svelte'
      import Harness from 'shade-harness'
      ${READ_RESULTS}
      hydrate(Harness, { target: document.getElementById('app'), props: { results } })
      window.ready = true`
  }
}

const DEFINE = {
  'process.env.NODE_ENV': '"development"',
  '__VUE_OPTIONS_API__': 'true',
  '__VUE_PROD_DEVTOOLS__': 'false',
  '__VUE_PROD_HYDRATION_MISMATCH_DETAILS__': 'true'
}

async function bundle(framework: Framework, side: 'server' | 'client'): Promise<string> {
  const entry = ENTRIES[framework]
  const result = await esbuild.build({
    stdin: { contents: entry[side], resolveDir: entry.dir, loader: 'tsx', sourcefile: `${framework}-${side}.tsx` },
    bundle: true,
    write: false,
    format: side === 'server' ? 'cjs' : 'esm',
    platform: side === 'server' ? 'node' : 'browser',
    conditions: ['svelte'],
    target: 'es2022',
    define: DEFINE,
    // Only called on a server, where the page asks for it (`shadeNoStore`).
    external: ['next/server'],
    logLevel: 'silent',
    plugins: framework === 'svelte' ? [sveltePlugin(side)] : []
  })
  return result.outputFiles[0]!.text
}

const SERVERS = new Map<Framework, Promise<(results: unknown[]) => string | Promise<string>>>()
const CLIENTS = new Map<Framework | 'dom', Promise<string>>()

/** The framework's own server rendering of the first of `results`. */
export async function serverHtml(framework: Framework, results: unknown[]): Promise<string> {
  if (!SERVERS.has(framework)) {
    SERVERS.set(framework, bundle(framework, 'server').then((code) => {
      const file = join(mkdtempSync(join(tmpdir(), 'shade-render-')), `${framework}-server.cjs`)
      writeFileSync(file, code)
      return (createRequire(file)(file) as { html: (results: unknown[]) => string | Promise<string> }).html
    }))
  }
  return (await SERVERS.get(framework)!)(results)
}

/** The framework's browser bundle: hydrates `#app` from the results in `#results`, `window.renderPage(index)` gives it another. */
export function clientBundle(framework: Framework | 'dom'): Promise<string> {
  if (!CLIENTS.has(framework)) {
    CLIENTS.set(framework, framework === 'dom'
      ? esbuild.build({
          stdin: {
            contents: `import { defineIslands, defineWidgets } from './index'
              defineWidgets()
              defineIslands({ onError: error => window.islandErrors.push(error) })
              window.ready = true`,
            resolveDir: join(PACKAGES, 'render/src/dom'),
            loader: 'ts'
          },
          bundle: true,
          write: false,
          format: 'esm',
          platform: 'browser',
          target: 'es2022',
          logLevel: 'silent'
        }).then(result => result.outputFiles[0]!.text)
      : bundle(framework, 'client'))
  }
  return CLIENTS.get(framework)!
}
