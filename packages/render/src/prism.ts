/*
 * Prism's core, global before its languages load (code.ts imports this first). Prism's language files are plain
 * scripts that extend a global `Prism`; a bundler that wraps Prism's CommonJS core to run it lazily (Rolldown, in a
 * Vite server build of a site) would otherwise run them before the core and stop with "Prism is not defined".
 */
import Prism from 'prismjs'

Object.assign(globalThis, { Prism })

export default Prism
