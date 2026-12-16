import { setEntryLinks } from '../../entries/server/index.ts'
import { readSiteSettings } from '../../../modules/settings/settings/server/index.ts'
import { entryPaths, hasAddresses, languagesOf } from './addresses.ts'

// Entries link to what has an address, and their public reads resolve those links to paths here (decision 0003:
// paths registers, entries asks), through the address sources modules give (decision 0012).
setEntryLinks({
  linkable: hasAddresses,
  paths: async (ctx, links, locale) => {
    if (!links.length) return new Map()
    const languages = languagesOf(await readSiteSettings(ctx))
    return entryPaths(ctx, languages, links, locale ?? languages.default)
  }
})
