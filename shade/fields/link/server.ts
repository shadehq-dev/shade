import type { LinkValue } from '../../features/entries/shared/values'
import { MEDIA_TARGET, type ServerFieldType } from '../server-types'

export const linkServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => {
    const link = value as LinkValue | null | undefined
    return {
      [prop('kind')]: link?.kind ?? null,
      [prop('collection')]: link?.kind === 'entry' ? link.collection : null,
      [prop('entry_id')]: link?.kind === 'entry' ? link.id : null,
      [prop('url')]: link?.kind === 'url' ? link.url : null,
      [prop('anchor')]: link?.kind === 'entry' ? link.anchor ?? null : null,
      [prop('new_tab')]: link?.newTab ?? false
    }
  },
  fromColumns: (_field, row, { prop }) => {
    const kind = row[prop('kind')]
    const newTab = row[prop('new_tab')] === true
    if (kind === 'entry' && row[prop('collection')] && row[prop('entry_id')]) {
      const anchor = row[prop('anchor')]
      return { kind: 'entry', collection: row[prop('collection')], id: row[prop('entry_id')], ...(anchor ? { anchor } : {}), newTab }
    }
    if (kind === 'url') return { kind: 'url', url: row[prop('url')], newTab }
    return null
  },
  references: (_field, value, path, found) => {
    const link = value as LinkValue
    if (link.kind === 'entry') found.links.push({ collection: link.collection, id: link.id, path })
  },
  // Any collection's entry can be linked (entry ids are unique uuids, so the id alone finds the links to it).
  referrer: (_field, target) => target === MEDIA_TARGET ? null : { suffix: 'entry_id' }
}
