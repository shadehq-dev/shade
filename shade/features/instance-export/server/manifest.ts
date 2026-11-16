import type { ServiceContext } from '../../../kernel/context.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'

/** What an export file of a plugin's own may be: text or bytes, whole or in pieces. */
export type PluginExportBody = string | Uint8Array | Iterable<string | Uint8Array> | AsyncIterable<string | Uint8Array>

/**
 * Writes one file under the plugin's folder of an instance's export (`plugins/<name>/<path>`). `path` is relative:
 * letters, digits, `.`, `_` and `-` in parts split by `/`, at most 120 characters. Await each write before the next.
 */
export type PluginExportWrite = (path: string, body: PluginExportBody) => Promise<void>

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * The plugin's own shape in an instance's export (decision 0003 point 11.4): files it writes under its folder (orders
     * as CSV, say) instead of what SHADE writes for it otherwise (its settings without secrets, its tables as NDJSON
     * and what core keeps for it). Its collections are in the export either way. Trusted plugins only.
     *
     * It runs as the plugin, in the export's read-only snapshot, twice: once to measure every file, once to stream
     * them. It must write the same files both times, which it does when it reads only through `ctx.db`; a file that
     * differs the second time ends the export with an error. Never write a secret.
     */
    export?: (ctx: ServiceContext, write: PluginExportWrite) => Promise<void>
  }
}

registerManifestPart({
  key: 'export',
  validate: (plugin, problems) => {
    if (plugin.export !== undefined && typeof plugin.export !== 'function') problems.push('export must be a function (ctx, write)')
  }
  // An untrusted plugin with this part is refused (it needs no capability an untrusted plugin may have); its export is SHADE's default (decision 0003 point 11.4).
})
