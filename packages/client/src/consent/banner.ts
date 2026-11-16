import type { PublishedConsentCategory } from '@shadestack/core/schema'
import type { DeclaredCookie } from './cookies.ts'
import type { ConsentCategoryVersion } from './store.ts'

/*
 * The consent banner's markup (decision 0018 point 6), written once for every framework: the Astro, React, Vue and
 * Svelte wrappers put this HTML in the page as it is, and the conformance fixture (`conformance.ts`) holds each of
 * them to it. Plain strings, no DOM: rendered on the server. What it says comes from the plugins' categories, escaped.
 * - The three buttons look the same: *Only necessary* is as easy to see and reach as *Allow all*.
 * - Each category has its label and description, and below them (a disclosure) why it is asked, where it loads from,
 *   the cookies it sets and for how long, and the outside party's privacy statement.
 * - Nothing is ticked; the banner starts hidden and the runtime opens it while no choice holds.
 * - Where a category needs proof (and the site gave its configuration and the user API's address), each choice is sent
 *   as a receipt and the banner shows the choice's reference, the receipt id, for the visitor to ask about it.
 */

/** What the runtime reads from the banner: each category's key, version, declared cookies and hosts (an embed's address is checked against them). */
export interface ConsentBannerData {
  categories: (ConsentCategoryVersion & { cookies: DeclaredCookie[], hosts: string[] })[]
  /** Where a choice's receipt goes and the configuration it answers, when a category needs proof; else null. */
  receipts: { url: string, configuration: string } | null
}

/** What the banner needs for receipts: the site data's `consentConfiguration` and the user API's address. */
export interface ConsentBannerOptions {
  configuration?: string | null
  userApiUrl?: string
}

const DUTCH = {
  title: 'Jouw privacy',
  intro: 'Deze site gebruikt alleen wat nodig is. Voor de onderdelen hieronder vragen we eerst je toestemming; je kunt je keuze altijd aanpassen.',
  necessary: 'Alleen noodzakelijk',
  save: 'Keuze opslaan',
  all: 'Alles toestaan',
  settings: 'Privacy-instellingen',
  more: 'Meer over',
  why: 'Waarom',
  hosts: 'Laadt van',
  cookies: 'Cookies',
  session: 'tot je de browser sluit',
  days: (days: number) => (days === 1 ? '1 dag' : `${days} dagen`),
  firstParty: 'van deze site',
  thirdParty: 'van een andere partij',
  privacy: 'Privacyverklaring',
  receipt: 'Kenmerk van je keuze'
}

const ENGLISH: typeof DUTCH = {
  title: 'Your privacy',
  intro: 'This site only uses what it needs. For the parts below we ask your permission first; you can change your choice at any time.',
  necessary: 'Only necessary',
  save: 'Save choice',
  all: 'Allow all',
  settings: 'Privacy settings',
  more: 'More about',
  why: 'Why',
  hosts: 'Loads from',
  cookies: 'Cookies',
  session: 'until you close the browser',
  days: (days: number) => (days === 1 ? '1 day' : `${days} days`),
  firstParty: 'set by this site',
  thirdParty: 'set by another party',
  privacy: 'Privacy statement',
  receipt: 'Reference of your choice'
}

/** The banner's words in a page's language: Dutch on Dutch pages, English otherwise. */
export const consentWords = (locale: string): typeof DUTCH => (locale.toLowerCase().startsWith('nl') ? DUTCH : ENGLISH)

/** Text for HTML: `&`, `<`, `>` and `"` written as references, so it can stand in text and in a quoted attribute. */
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The data the runtime reads from the banner's `data-shade-consent-data` attribute. */
export function consentBannerData(categories: readonly PublishedConsentCategory[], options: ConsentBannerOptions = {}): ConsentBannerData {
  const proof = categories.some(category => category.needsProof) && options.configuration && options.userApiUrl
  return {
    categories: categories.map(category => ({ key: category.key, version: category.version, cookies: category.cookies.map(cookie => ({ name: cookie.name, firstParty: cookie.firstParty })), hosts: category.hosts })),
    receipts: proof ? { url: `${options.userApiUrl!.replace(/\/+$/, '')}/api/v1/user/account/consent-receipt`, configuration: options.configuration! } : null
  }
}

function categoryHtml(category: PublishedConsentCategory, index: number, words: typeof DUTCH): string {
  const cookie = (item: PublishedConsentCategory['cookies'][number]) =>
    `<li><code>${escape(item.name)}</code>, ${item.firstParty ? words.firstParty : words.thirdParty}, ${item.duration === 'session' ? words.session : words.days(item.duration.days)}</li>`
  const details = [
    `<p><strong>${words.why}:</strong> ${escape(category.purpose)}</p>`,
    category.hosts.length ? `<p><strong>${words.hosts}:</strong></p><ul>${category.hosts.map(host => `<li>${escape(host.replace(/^https:\/\//, ''))}</li>`).join('')}</ul>` : '',
    category.cookies.length ? `<p><strong>${words.cookies}:</strong></p><ul>${category.cookies.map(cookie).join('')}</ul>` : '',
    category.privacyUrl ? `<p><a href="${escape(category.privacyUrl)}" rel="noopener noreferrer" target="_blank">${words.privacy}</a></p>` : ''
  ].join('')
  return `<li><label class="shade-consent__option" for="shade-consent-${index}"><input type="checkbox" id="shade-consent-${index}" name="consent" value="${escape(category.key)}"><span><strong>${escape(category.label)}</strong><span class="shade-consent__description">${escape(category.description)}</span></span></label>`
    + `<details class="shade-consent__details"><summary>${words.more} ${escape(category.label)}</summary>${details}</details></li>`
}

/**
 * The banner's HTML for these categories in a page's language: its content, which each framework's wrapper puts in a
 * `<div class="shade-consent-root">`. Empty for no categories: the site then shows no banner.
 */
export function consentBannerHtml(categories: readonly PublishedConsentCategory[], locale: string, options: ConsentBannerOptions = {}): string {
  if (!categories.length) return ''
  const words = consentWords(locale)
  const data = consentBannerData(categories, options)
  return `<section class="shade-consent" aria-labelledby="shade-consent-title" data-shade-consent-data="${escape(JSON.stringify(data))}" hidden>`
    + `<h2 id="shade-consent-title" class="shade-consent__title">${words.title}</h2>`
    + `<p class="shade-consent__intro">${words.intro}</p>`
    + `<ul class="shade-consent__list">${categories.map((category, index) => categoryHtml(category, index, words)).join('')}</ul>`
    + '<div class="shade-consent__actions">'
    + `<button type="button" class="shade-consent__button" data-consent-action="necessary">${words.necessary}</button>`
    + `<button type="button" class="shade-consent__button" data-consent-action="save">${words.save}</button>`
    + `<button type="button" class="shade-consent__button" data-consent-action="all">${words.all}</button>`
    + '</div>'
    + (data.receipts ? `<p class="shade-consent__receipt" data-consent-receipt hidden>${words.receipt}: <code></code></p>` : '')
    + '</section>'
    + `<button type="button" class="shade-consent__reopen" data-consent-reopen hidden>${words.settings}</button>`
}

/** The class of the element each framework puts the banner's HTML in. */
export const CONSENT_ROOT_CLASS = 'shade-consent-root'

/**
 * The settings link for the site's footer (`ConsentSettingsLink` in every framework): a button that reopens the banner,
 * hidden until the runtime finds a banner on the page. While a page has one, the floating *Privacy settings* button
 * stays hidden.
 */
export function consentSettingsLinkHtml(locale: string): string {
  return `<button type="button" class="shade-consent-settings" data-shade-consent-settings hidden>${consentWords(locale).settings}</button>`
}
