import { ShadeApiError, type PublishedEntry, type PublishedMedia, type PublishedSiteData } from '@shadestack/client'
import { cached, shade } from './shade.ts'

/*
 * The site's content: one collection of articles, read by its slug. It comes from the client's own plugin (README:
 * "The articles collection"); change the slug and the fields here when the site's collection is another.
 */

/** The collection's slug. Its *Public API* must be on. */
export const ARTICLES = 'articles'

/**
 * An article's fields as the read API gives them (rich text as the editor's document; an image by its media id). A
 * type, not an interface: a published entry's data is a record of fields.
 */
export type Article = {
  title: string
  slug: string
  excerpt?: string | null
  body?: unknown
  date?: string | null
  image?: { mediaId: string } | null
}

/** Whether a preview's entry is an article: of the articles collection, with its title and slug. */
export function isArticle(entry: PublishedEntry): entry is PublishedEntry<Article> {
  return entry.collection === ARTICLES && typeof entry.data.title === 'string' && typeof entry.data.slug === 'string'
}

/** Articles per page in a list. */
export const PER_PAGE = 10

/** The site's settings and what its plugins need (the consent banner), in a language. */
export const siteIn = (locale?: string): Promise<PublishedSiteData> => cached(`site:${locale ?? ''}`, () => shade.site(locale))

/** The site's visible languages, the default first. */
export async function languages(): Promise<{ default: string, all: string[] }> {
  const { settings } = await siteIn()
  return { default: settings.languages.default, all: [settings.languages.default, ...settings.languages.others.map(other => other.code)] }
}

/** Whether `lang` is one of the site's visible languages: the routes answer 404 for any other. */
export const isLanguage = async (lang: string | undefined): Promise<boolean> => !!lang && (await languages()).all.includes(lang)

/** A page of articles in a language, newest first. */
export const articlesPage = (locale: string, page: number) =>
  cached(`list:${locale}:${page}`, () => shade.collection<Article>(ARTICLES).list({ locale, page, perPage: PER_PAGE, sort: '-date' }))

/** One article by its slug in a language (or its id), or null when there is none. */
export async function article(slugOrId: string, locale: string) {
  try {
    return await cached(`article:${locale}:${slugOrId}`, () => shade.collection<Article>(ARTICLES).get(slugOrId, locale))
  } catch (error) {
    if (error instanceof ShadeApiError && error.isNotFound) return null
    throw error
  }
}

/** Every published article, in a language (the sitemap). */
export const allArticles = (locale: string) => cached(`all:${locale}`, () => shade.collection<Article>(ARTICLES).all({ locale, sort: '-date' }))

/** An article's address in a language. */
export const articlePath = (locale: string, slug: string): string => `/${locale}/articles/${encodeURIComponent(slug)}`

/** An article's image, with the media the read API gave beside it. */
export function imageOf(entry: { data: Article, media: Record<string, PublishedMedia> }): PublishedMedia | null {
  const id = entry.data.image?.mediaId
  return (id && entry.media[id]) || null
}

/** An article's date in the page's language (`3 November 2026`), or nothing. */
export function dateIn(locale: string, date: string | null | undefined): string {
  if (!date) return ''
  return new Date(`${date.slice(0, 10)}T00:00:00Z`).toLocaleDateString(locale, { dateStyle: 'long', timeZone: 'UTC' })
}
