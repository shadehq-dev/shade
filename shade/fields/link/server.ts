import type { LinkValue } from '../../features/entries/shared/values'
import type { ServerFieldType } from '../server-types'

export const linkServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => {
    const link = value as LinkValue | null | undefined
    return {
      [prop('kind')]: link?.kind ?? null,
      [prop('page_id')]: link?.kind === 'page' ? link.pageId : null,
      [prop('url')]: link?.kind === 'url' ? link.url : null,
      [prop('anchor')]: link?.kind === 'page' ? link.anchor ?? null : null,
      [prop('new_tab')]: link?.newTab ?? false
    }
  },
  fromColumns: (_field, row, { prop }) => {
    const kind = row[prop('kind')]
    const newTab = row[prop('new_tab')] === true
    if (kind === 'page' && row[prop('page_id')]) {
      const anchor = row[prop('anchor')]
      return { kind: 'page', pageId: row[prop('page_id')], ...(anchor ? { anchor } : {}), newTab }
    }
    if (kind === 'url') return { kind: 'url', url: row[prop('url')], newTab }
    return null
  },
  references: (_field, value, path, found) => {
    if ((value as { kind: string }).kind === 'page') found.pages.push({ id: (value as { pageId: string }).pageId, path })
  },
  referrer: (_field, target) => target === 'pages' ? { suffix: 'page_id' } : null
}
