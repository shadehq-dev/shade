import { moduleCallback } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { registerModuleValues } from '../../../../kernel/modules/manifest-parts.ts'

/**
 * Where a module uses a media item outside its collections' fields (decision 0012): the website module's theme, whose
 * web fonts are files of the library. Media lists it as a use (`kind: 'package'`), so the item isn't deleted while it is
 * used and changing it rebuilds the site.
 */
export interface ModuleMediaUse {
  /** What uses it, as editors know it: "Theme". */
  title: string
  /** Where inside it: `webFonts.Inter`. */
  locations: string[]
  /** Whether what uses it is live: true for a setting the site shows (the default). */
  live?: boolean
}

export type ModuleMediaUsers = (db: DbOrTx, mediaId: string) => Promise<ModuleMediaUse[]>

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /** Where the module uses a media item beyond its collections' fields (decision 0012), for the item's usage. */
    mediaUsers?: ModuleMediaUsers
  }
}

/** The modules' answers, by module, whether they are on or off: what they keep still refers to the item. */
export function moduleMediaUsers(): [string, ModuleMediaUsers][] {
  return users.entries().map(([plugin, find]) => [plugin, moduleCallback(plugin, find)])
}

const users = registerModuleValues<ModuleMediaUsers>({
  key: 'mediaUsers',
  validate: (plugin, problems) => {
    if (plugin.mediaUsers !== undefined && typeof plugin.mediaUsers !== 'function') problems.push('mediaUsers must be a function (db, mediaId)')
  },
  of: plugin => plugin.mediaUsers
})
