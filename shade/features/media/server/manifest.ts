import type { DbOrTx } from '../../../kernel/db'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts'

/**
 * Where a plugin uses a media item outside its collections' fields (decision 0013): the website plugin's theme, whose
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
    /** Where the plugin uses a media item beyond its collections' fields (decision 0013), for the item's usage. */
    mediaUsers?: PluginMediaUsers
  }
}

const users = new Map<string, PluginMediaUsers>()

/** The plugins' answers, by plugin, whether they are on or off: what they keep still refers to the item. */
export function pluginMediaUsers(): [string, PluginMediaUsers][] {
  return [...users]
}

registerManifestPart({
  key: 'mediaUsers',
  validate: (plugin, problems) => {
    if (plugin.mediaUsers !== undefined && typeof plugin.mediaUsers !== 'function') problems.push('mediaUsers must be a function (db, mediaId)')
  },
  reset: () => users.clear(),
  register: (plugin) => {
    if (plugin.mediaUsers) users.set(plugin.name, plugin.mediaUsers)
  }
})
