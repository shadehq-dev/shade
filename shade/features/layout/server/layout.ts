import { LayoutPart, LayoutSchemas, type LayoutContent } from '../shared/layout'
import type { ServiceContext } from '../../../platform/context'
import { parseInput } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { uncheckedEntries } from '../../entries/server/collections'
import { applyTranslation } from '../../entries/server/translations'
import { getCollection } from '../../entries/shared'

/*
 * The site layout: header navigation and footer, stored as the built-in singleton collections `navigation` and
 * `footer` (shade/features/entries/shared/builtin/layout.ts). They are edited like any entry, through the collection
 * service with `collections.navigation.*` / `collections.footer.*` (in the visual builder, see ADR 0008). This
 * module only reads the published layout for the site and MCP.
 *
 * The public shape (`NavigationContent`, `FooterContent`) differs slightly from the stored entry data: an empty
 * navigation CTA is `null` publicly and `{ label: null, link: null }` in storage; an empty footer copyright is
 * `''` publicly and `null` in storage. `toContent` translates.
 */

const SINGLETON_ID = '1'

type Data = Record<string, unknown>

/** Stored entry data → public content (`LayoutSchemas[part]`). */
function toContent<K extends LayoutPart>(part: K, data: Data): LayoutContent<K> {
  if (part === 'navigation') {
    const cta = data.cta as { label: string | null, link: unknown } | null
    return LayoutSchemas.navigation.parse({
      items: data.items,
      cta: cta && cta.label && cta.link ? { label: cta.label, link: cta.link } : null
    }) as LayoutContent<K>
  }
  return LayoutSchemas.footer.parse({
    columns: ((data.columns ?? []) as { title: string | null, links: unknown[] }[]).map(column => ({ title: column.title ?? '', links: column.links })),
    social: data.social,
    copyright: data.copyright ?? ''
  }) as LayoutContent<K>
}

/**
 * Published navigation or footer, for the site and MCP.
 * - Permission: `pages.read` (the layout is part of every published page).
 * - Never published → the schema defaults (`LayoutSchemas[part].parse({})`), so the site always renders.
 * - `locale`: another language than the default (the caller checked it); untranslated text falls back.
 */
export async function getPublishedLayout<K extends LayoutPart>(ctx: ServiceContext, part: K, locale?: string): Promise<LayoutContent<K>> {
  assertCan(ctx.actor, 'pages.read')
  const layoutPart = parseInput(LayoutPart, part) as K
  const entry = await uncheckedEntries.getSingleton(ctx, layoutPart)
  if (!entry.meta.publishedVersionId) return LayoutSchemas[layoutPart].parse({}) as LayoutContent<K>
  const version = await uncheckedEntries.getVersion(ctx, layoutPart, SINGLETON_ID, entry.meta.publishedVersionId)
  const data = locale ? applyTranslation(getCollection(layoutPart)!.fields, version.data, version.translations[locale]).data : version.data
  return toContent(layoutPart, data)
}
