import type { ServiceContext } from '../../../kernel/context.ts'
import { registerManifestPart } from '../../../kernel/modules/manifest-parts.ts'

/** What an export file of a module's own may be: text or bytes, whole or in pieces. */
export type ModuleExportBody = string | Uint8Array | Iterable<string | Uint8Array> | AsyncIterable<string | Uint8Array>

/**
 * Writes one file under the module's folder of an instance's export (`modules/<name>/<path>`). `path` is relative:
 * letters, digits, `.`, `_` and `-` in parts split by `/`, at most 120 characters. Await each write before the next.
 */
export type ModuleExportWrite = (path: string, body: ModuleExportBody) => Promise<void>

declare module '../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /**
     * The module's own shape in an instance's export (decision 0007 point 11.4): files it writes under its folder (orders
     * as CSV, say) instead of what SHADE writes for it otherwise (its settings without secrets, its tables as NDJSON
     * and what core keeps for it). Its collections are in the export either way. Trusted modules only.
     *
     * It runs as the module, in the export's read-only snapshot, twice: once to measure every file, once to stream
     * them. It must write the same files both times, which it does when it reads only through `ctx.db`; a file that
     * differs the second time ends the export with an error. Never write a secret.
     */
    export?: (ctx: ServiceContext, write: ModuleExportWrite) => Promise<void>
  }
}

registerManifestPart({
  key: 'export',
  validate: (plugin, problems) => {
    if (plugin.export !== undefined && typeof plugin.export !== 'function') problems.push('export must be a function (ctx, write)')
  }
  // An untrusted module with this part is refused (it needs no capability an untrusted module may have); its export is SHADE's default (decision 0007 point 11.4).
})
