import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile, optimize } from '@tailwindcss/node'
import { Scanner } from '@tailwindcss/oxide'
import { build, type Plugin } from 'esbuild'
import * as Vue from 'vue'
import { compileScript, compileStyle, compileTemplate, parse, rewriteDefault } from 'vue/compiler-sfc'
import { ADMIN_HOST_GLOBAL, ADMIN_HOST_IMPORTS, ADMIN_STYLE_PATH, ADMIN_VUE_IMPORTS, adminModulePath } from '../../features/plugin-manager/shared/admin-host'

/*
 * Compiling a plugin's admin pages for a package (decision 0044, roadmap 15.3). Each page becomes an ES module the
 * admin imports at runtime. It brings no Vue, Nuxt UI or composables of its own:
 * - `vue` is a module that reads the admin's Vue from the host global (shared/admin-host.ts), so the page and the
 *   admin share one Vue; its `resolveComponent` finds the admin's components (Nuxt UI's, SHADE's) by name;
 * - the auto-imported names (ADMIN_VUE_IMPORTS, ADMIN_HOST_IMPORTS) become reads from that host too, only where a
 *   page uses them without declaring them itself (esbuild's `inject`);
 * - everything else a page imports (its own components, its shared part, zod) is bundled.
 * Its CSS: the Tailwind classes its files use, compiled against the admin's theme (admin-theme.css) without the theme
 * itself, and the pages' own <style> blocks, in one stylesheet.
 */

const HOST = 'shade-admin-host'
const toolsDir = dirname(fileURLToPath(import.meta.url))

/** Vue's exports, as the facade module re-exports them (named, plus the namespace as default). */
const vueNames = Object.keys(Vue).filter(name => /^[A-Za-z_$][\w$]*$/.test(name) && name !== 'default' && name !== 'resolveComponent')

const hostModules: Record<string, string> = {
  vue: [
    `const V = globalThis.${ADMIN_HOST_GLOBAL}.vue`,
    `export const { ${vueNames.join(', ')} } = V`,
    `export const resolveComponent = globalThis.${ADMIN_HOST_GLOBAL}.resolveComponent`,
    'export default V'
  ].join('\n'),
  [HOST]: `export const { ${ADMIN_HOST_IMPORTS.join(', ')} } = globalThis.${ADMIN_HOST_GLOBAL}.imports`
}

/** `vue`, `#imports` and the host itself resolve to the modules above. */
const hostPlugin: Plugin = {
  name: 'shade-admin-host',
  setup(b) {
    b.onResolve({ filter: /^(vue|#imports|shade-admin-host)$/ }, args => ({ path: args.path === '#imports' ? HOST : args.path, namespace: HOST }))
    b.onLoad({ filter: /.*/, namespace: HOST }, args => ({ contents: hostModules[args.path], loader: 'js' }))
  }
}

/**
 * Compiles single-file components: script (setup or not) with its template, scoped styles collected apart. A scope id
 * is the hash of the plugin's name and the file's path in it: the same for every build, apart for every plugin.
 */
function vuePlugin(plugin: { name: string, dir: string }, styles: string[]): Plugin {
  return {
    name: 'shade-vue',
    setup(b) {
      b.onLoad({ filter: /\.vue$/ }, (args) => {
        const source = readFileSync(args.path, 'utf8')
        const { descriptor, errors } = parse(source, { filename: args.path })
        if (errors.length) return { errors: errors.map(error => ({ text: String(error instanceof Error ? error.message : error) })) }
        const id = createHash('sha256').update(`${plugin.name}/${relative(plugin.dir, args.path).split(sep).join('/')}`).digest('hex').slice(0, 8)
        const scoped = descriptor.styles.some(style => style.scoped)
        if (descriptor.styles.some(style => style.module)) return { errors: [{ text: 'CSS modules (<style module>) are not supported in plugin admin pages' }] }
        const fs = { fileExists: existsSync, readFile: (file: string) => readFileSync(file, 'utf8') }
        let code: string
        let lang = 'js'
        if (descriptor.script || descriptor.scriptSetup) {
          const script = compileScript(descriptor, { id, inlineTemplate: true, fs, templateOptions: { scoped, compilerOptions: { scopeId: scoped ? `data-v-${id}` : undefined } } })
          lang = script.lang ?? (descriptor.scriptSetup ?? descriptor.script)!.lang ?? 'js'
          code = rewriteDefault(script.content, '__sfc__', lang === 'ts' ? ['typescript'] : [])
          if (!descriptor.scriptSetup && descriptor.template) {
            const template = compileTemplate({ source: descriptor.template.content, filename: args.path, id, scoped, compilerOptions: { scopeId: scoped ? `data-v-${id}` : undefined } })
            code += `\n${template.code.replace('export function render', 'function __render')}\n__sfc__.render = __render`
          }
        } else {
          const template = compileTemplate({ source: descriptor.template?.content ?? '', filename: args.path, id, scoped, compilerOptions: { scopeId: scoped ? `data-v-${id}` : undefined } })
          code = `${template.code}\nconst __sfc__ = { render }`
        }
        if (scoped) code += `\n__sfc__.__scopeId = 'data-v-${id}'`
        code += '\nexport default __sfc__'
        for (const style of descriptor.styles) {
          const compiled = compileStyle({ source: style.content, filename: args.path, id: `data-v-${id}`, scoped: !!style.scoped })
          if (compiled.errors.length) return { errors: compiled.errors.map(error => ({ text: error.message })) }
          styles.push(compiled.code)
        }
        return { contents: code, loader: lang === 'ts' ? 'ts' : 'js', resolveDir: dirname(args.path) }
      })
    }
  }
}

/**
 * The Tailwind classes used in `files`, compiled against the admin's theme, in a sub-layer of the admin's utilities
 * (`utilities.plugins`, decision 0056). The package's stylesheet is linked into every screen once the admin starts, so
 * its classes must never change the admin's own: in a sub-layer they lose to the admin's utilities of the same
 * specificity (a package's `w-full`, coming later, would otherwise beat the admin's `lg:w-[35rem]` on the admin's own
 * panels). A class the admin does not have still applies to the plugin's markup.
 */
async function tailwindCss(files: string[]): Promise<string> {
  const scanner = new Scanner({})
  const candidates = scanner.scanFiles(files.map(file => ({ content: readFileSync(file, 'utf8'), extension: extname(file).slice(1) })))
  const input = [
    '@import "tailwindcss/theme.css" theme(reference);',
    '@import "tailwindcss/utilities.css" layer(utilities.plugins);',
    '@import "./admin-theme.css";'
  ].join('\n')
  const compiler = await compile(input, { base: toolsDir, onDependency: () => {} })
  return compiler.build(candidates)
}

/**
 * Compiles the admin pages of the plugin `name` in `dir` (`admin.pages[].file`, relative to it), and its other screen
 * parts the same way (widgets, panels, settings sections: `adminFilesOf`, decision 0056). Returns the package files:
 * one module per page (at `adminModulePath(file)`), the chunks they share, and the stylesheet (ADMIN_STYLE_PATH).
 */
export async function compileAdminPages(dir: string, name: string, pageFiles: readonly string[]): Promise<Record<string, string>> {
  if (!pageFiles.length) return {}
  const styles: string[] = []
  // `inject` takes a file: the auto-imported names, re-exported from the host.
  const shimDir = mkdtempSync(join(tmpdir(), 'shade-admin-'))
  const shim = join(shimDir, 'auto-imports.js')
  writeFileSync(shim, `export { ${ADMIN_VUE_IMPORTS.join(', ')} } from 'vue'\nexport { ${ADMIN_HOST_IMPORTS.join(', ')} } from '${HOST}'\n`)
  try {
    const outdir = join(dir, '.admin-dist')
    const result = await build({
      entryPoints: Object.fromEntries(pageFiles.map(file => [adminModulePath(file).slice('admin-dist/'.length, -'.mjs'.length), join(dir, file)])),
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      splitting: true,
      chunkNames: 'chunks/[name]-[hash]',
      outExtension: { '.js': '.mjs' },
      outdir,
      absWorkingDir: dir,
      write: false,
      metafile: true,
      minify: true,
      legalComments: 'none',
      inject: [shim],
      define: { '__VUE_OPTIONS_API__': 'true', '__VUE_PROD_DEVTOOLS__': 'false', '__VUE_PROD_HYDRATION_MISMATCH_DETAILS__': 'false', 'process.env.NODE_ENV': '"production"' },
      plugins: [hostPlugin, vuePlugin({ name, dir }, styles)],
      logLevel: 'silent'
    })
    const files: Record<string, string> = {}
    const css: string[] = []
    for (const output of result.outputFiles) {
      const path = `admin-dist/${relative(outdir, output.path).split(sep).join('/')}`
      if (path.endsWith('.css')) css.push(output.text)
      else if (!path.endsWith('.map')) files[path] = output.text
    }
    // The classes of every file the pages are made of (their own, not the libraries they bundle).
    const sources = Object.keys(result.metafile.inputs)
      .filter(input => !input.startsWith(`${HOST}:`) && !input.includes('node_modules') && /\.(vue|ts|js|mjs)$/.test(input))
      .map(input => join(dir, input))
      .filter(file => existsSync(file))
    const stylesheet = [await tailwindCss(sources), ...css, ...styles].join('\n')
    files[ADMIN_STYLE_PATH] = optimize(stylesheet, { minify: true }).code
    return files
  } finally {
    rmSync(shimDir, { recursive: true, force: true })
  }
}
