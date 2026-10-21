import { setEntryLinks } from '../../entries/server'
import { readSiteSettings } from '../../settings/server'
import { entryPaths, hasAddresses, languagesOf } from './addresses'

// Entries link to what has an address, and their public reads resolve those links to paths here (decision 0004:
// paths registers, entries asks), through the address sources plugins give (decision 0013).
setEntryLinks({
  linkable: hasAddresses,
  paths: async (ctx, links, locale) => {
    if (!links.length) return new Map()
    const languages = languagesOf(await readSiteSettings(ctx.db))
    return entryPaths(ctx, languages, links, locale ?? languages.default)
  }
})
