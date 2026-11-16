import type { PublishedConsentCategory } from '@shadestack/core/schema'

/*
 * An outside player or map behind the visitor's consent (decision 0018 point 6), for a page written by hand: the same
 * markup the rendering core gives the `shade:embed` widget (held to it by `@shadestack/render`'s conformance suite).
 * Until the visitor allows its category, a notice stands in the frame's place: its title, the host it loads from, the
 * provider's privacy statement, *Load this one* and *Always allow*. The banner's runtime (`startConsent`) makes the
 * frame. Plain strings: rendered on the server or in a frontend's own template.
 */

/** What an embed is: its category (`<plugin>.<key>`), the frame's address and title, and its shape. */
export interface ConsentEmbed {
  category: string
  url: string
  title: string
  /** `16:9` (the default), `4:3` or `1:1`. */
  ratio?: string
}

const RATIOS = ['16:9', '4:3', '1:1']

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** What the notice says, in a page's language: Dutch on Dutch pages, English otherwise. */
function words(locale: string) {
  return locale.toLowerCase().startsWith('nl')
    ? { notice: (host: string) => `Dit laadt van ${host}, pas als je het toestaat.`, privacy: 'Privacyverklaring', load: 'Alleen deze laden', always: (label: string) => `Altijd toestaan: ${label}` }
    : { notice: (host: string) => `This loads from ${host} only once you allow it.`, privacy: 'Privacy statement', load: 'Load this one', always: (label: string) => `Always allow: ${label}` }
}

/**
 * The origin `url` loads from when it is one of `hosts` (`https://host`, or `https://*.domain` for its subdomains):
 * `https:` only, no user name or password; null otherwise.
 */
export function embedOrigin(url: string, hosts: readonly string[]): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
  const allowed = hosts.some((host) => {
    if (!host.startsWith('https://*.')) return host === parsed.origin
    return !parsed.port && parsed.hostname.endsWith(`.${host.slice('https://*.'.length)}`)
  })
  return allowed ? parsed.origin : null
}

/**
 * The embed's notice for a page: empty when no category of a plugin that is on is `embed.category`, or the address is
 * not one of its hosts, or it has no title. Put the banner (`ConsentBanner`) on the page too: its runtime makes the
 * frame once the visitor allows it.
 */
export function consentEmbedHtml(embed: ConsentEmbed, categories: readonly PublishedConsentCategory[], locale: string): string {
  const category = categories.find(candidate => candidate.key === embed.category)
  const url = embed.url.trim()
  const origin = category ? embedOrigin(url, category.hosts) : null
  if (!category || !origin || !embed.title) return ''
  const ratio = embed.ratio && RATIOS.includes(embed.ratio) ? embed.ratio : '16:9'
  const say = words(locale)
  const privacy = category.privacyUrl
  return `<div class="shade-embed shade-embed--${ratio.replace(':', 'x')}" data-shade-embed="${escape(category.key)}" data-shade-embed-src="${escape(url)}" data-shade-embed-title="${escape(embed.title)}">`
    + '<div class="shade-embed__facade">'
    + `<p class="shade-embed__title">${escape(embed.title)}</p>`
    + `<p class="shade-embed__notice">${escape(say.notice(new URL(origin).host))}</p>`
    + (privacy ? `<p class="shade-embed__privacy"><a href="${escape(privacy)}" rel="noopener noreferrer" target="_blank">${say.privacy}</a></p>` : '')
    + '<div class="shade-embed__actions">'
    + `<button type="button" class="shade-embed__button" data-shade-embed-load="">${say.load}</button>`
    + `<button type="button" class="shade-embed__button" data-shade-embed-always="">${escape(say.always(category.label))}</button>`
    + '</div></div></div>'
}

/**
 * The frame an embed loads into, once allowed: lazy, named by the embed's title, sending only the site's origin as the
 * referrer, with what a player needs (`fullscreen`, `picture-in-picture`, `encrypted-media`) and a sandbox that lets
 * it run its own scripts, never navigate the page.
 */
export const EMBED_FRAME_ATTRIBUTES: Readonly<Record<string, string>> = {
  loading: 'lazy',
  referrerpolicy: 'strict-origin-when-cross-origin',
  allow: 'fullscreen; picture-in-picture; encrypted-media',
  sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation',
  class: 'shade-embed__frame'
}
