import { LanguageCode, urlProblem, WEB_SCHEMES } from '@shadecms/tree'

/*
 * Head data (decision 0063, editor plan "What the web packages own"): a page's title, description, canonical address,
 * its addresses in the other languages (`hreflang`) and Open Graph, checked once here and written by each framework
 * through its own head API (Astro's `<head>`, Next's `Metadata`, Nuxt's `useHead`, Svelte's `<svelte:head>`). Text is
 * plain text (the frameworks escape it); every address is an absolute http(s) URL, or left out and reported.
 */

export interface HeadInput {
  title: string
  description?: string
  /** The page's own address, absolute. */
  canonical?: string
  /** The page's address in each language it has, absolute: `{ nl: 'https://…/over', en: 'https://…/en/about' }`. */
  alternates?: Readonly<Record<string, string>>
  /** The language `x-default` points at (the site's default). */
  defaultLanguage?: string
  /** The page's language (`lang` on `<html>`, `og:locale`). */
  language?: string
  siteName?: string
  /** Open Graph's type. Default `website`. */
  type?: 'website' | 'article'
  image?: { url: string, alt?: string, width?: number, height?: number }
  /** Keep search engines out (a preview, a page for signed-in visitors). */
  noindex?: boolean
}

export interface HeadMeta {
  name?: string
  property?: string
  content: string
}

export interface HeadLink {
  rel: 'canonical' | 'alternate'
  href: string
  hreflang?: string
}

export interface HeadData {
  title: string
  language?: string
  meta: HeadMeta[]
  links: HeadLink[]
  /** What was left out, and why. */
  issues: string[]
}

/** Text for the head: no control characters, whitespace collapsed, at most `max` characters. */
function plain(text: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

/** `nl-BE` as Open Graph writes a locale: `nl_BE`. */
const ogLocale = (language: string) => language.replace('-', '_')

/** The head data of a page, every address checked (see the top of this file). */
export function headData(input: HeadInput): HeadData {
  const issues: string[] = []
  const address = (url: string | undefined, what: string): string | null => {
    if (url === undefined) return null
    const trimmed = url.trim()
    if (urlProblem(trimmed, WEB_SCHEMES) || !/^https?:\/\//i.test(trimmed)) {
      issues.push(`${what} is not an absolute http(s) address`)
      return null
    }
    return trimmed
  }
  const language = (code: string | undefined, what: string): string | null => {
    if (code === undefined) return null
    if (!LanguageCode.safeParse(code).success) {
      issues.push(`${what} is not a language code`)
      return null
    }
    return code
  }

  const title = plain(input.title, 300)
  const description = input.description === undefined ? '' : plain(input.description, 1000)
  const canonical = address(input.canonical, 'The canonical address')
  const lang = language(input.language, 'The page\'s language')
  const meta: HeadMeta[] = []
  const links: HeadLink[] = []
  if (description) meta.push({ name: 'description', content: description })
  if (input.noindex) meta.push({ name: 'robots', content: 'noindex' })
  if (canonical) links.push({ rel: 'canonical', href: canonical })
  for (const [code, url] of Object.entries(input.alternates ?? {})) {
    const hreflang = language(code, `The language ${code.slice(0, 20)}`)
    const href = address(url, `The address in ${code.slice(0, 20)}`)
    if (hreflang && href) links.push({ rel: 'alternate', hreflang, href })
  }
  const fallback = language(input.defaultLanguage, 'The default language')
  if (fallback && input.alternates && Object.hasOwn(input.alternates, fallback)) {
    const href = links.find(link => link.hreflang === fallback)?.href
    if (href) links.push({ rel: 'alternate', hreflang: 'x-default', href })
  }

  meta.push({ property: 'og:title', content: title })
  meta.push({ property: 'og:type', content: input.type ?? 'website' })
  if (description) meta.push({ property: 'og:description', content: description })
  if (canonical) meta.push({ property: 'og:url', content: canonical })
  if (input.siteName) meta.push({ property: 'og:site_name', content: plain(input.siteName, 200) })
  if (lang) meta.push({ property: 'og:locale', content: ogLocale(lang) })
  const image = input.image ? address(input.image.url, 'The image') : null
  if (image && input.image) {
    if (!image.startsWith('https:')) {
      issues.push('The image is not an https address')
    } else {
      meta.push({ property: 'og:image', content: image })
      if (input.image.alt) meta.push({ property: 'og:image:alt', content: plain(input.image.alt, 400) })
      for (const side of ['width', 'height'] as const) {
        const value = input.image[side]
        if (Number.isInteger(value) && value! > 0) meta.push({ property: `og:image:${side}`, content: String(value) })
      }
      meta.push({ name: 'twitter:card', content: 'summary_large_image' })
    }
  }
  return { title, ...(lang ? { language: lang } : {}), meta, links, issues }
}
