import { pluginCallback } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { registerPluginValues } from '../../../kernel/plugins/manifest-parts.ts'

/**
 * Where a plugin uses a media item outside its collections' fields (decision 0012): the website plugin's theme, whose
 * web fonts are files of the library. Media lists it as a use (`kind: 'plugin'`), so the item isn't deleted while it is
 * used and changing it rebuilds the site.
 */
export interface PluginMediaUse {
  /** What uses it, as editors know it: "Theme". */
  title: string
  /** Where inside it: `webFonts.Inter`. */
  locations: string[]
  /** Whether what uses it is live: true for a setting the site shows (the default). */
  live?: boolean
}

export type PluginMediaUsers = (db: DbOrTx, mediaId: string) => Promise<PluginMediaUse[]>

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /** Where the plugin uses a media item beyond its collections' fields (decision 0012), for the item's usage. */
    mediaUsers?: PluginMediaUsers
  }
}

/** The plugins' answers, by plugin, whether they are on or off: what they keep still refers to the item. */
export function pluginMediaUsers(): [string, PluginMediaUsers][] {
  return users.entries().map(([plugin, find]) => [plugin, pluginCallback(plugin, find)])
}

const users = registerPluginValues<PluginMediaUsers>({
  key: 'mediaUsers',
  validate: (plugin, problems) => {
    if (plugin.mediaUsers !== undefined && typeof plugin.mediaUsers !== 'function') problems.push('mediaUsers must be a function (db, mediaId)')
  },
  of: plugin => plugin.mediaUsers
})
