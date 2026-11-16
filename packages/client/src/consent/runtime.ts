import type { ConsentBannerData } from './banner.ts'
import { cookiesToExpire, expiringAssignments } from './cookies.ts'
import { EMBED_FRAME_ATTRIBUTES, embedOrigin } from './embed.ts'
import { CONSENT_STORAGE_KEY, makeChoice, readChoice, receiptBody, withdrawnKeys, type ConsentChoice } from './store.ts'

/*
 * The consent banner in the browser (decision 0018 point 6), one module for every framework: each wrapper renders the
 * banner's HTML (`consentBannerHtml`) and calls `startConsent()` once the page is in the browser.
 * - Opens the banner while no choice holds for the page's categories (and their versions); the choice stays in the
 *   visitor's browser (`store.ts`), never sent anywhere.
 * - Activates what waits for consent: each `<template data-shade-consent="<plugin>.<key>">` (a plugin's site head part,
 *   rendered inert) is cloned into the page once its category is allowed. Its inline scripts were hashed with the rest
 *   of the head when the page was built, so they run under the page's policy without `'unsafe-inline'`.
 * - Where a category needs proof, each choice is sent as a receipt (its random id, the configuration, each category and
 *   whether it was allowed; the browser's cookie for a signed-in user, nothing else), and the banner's settings show the
 *   id. A receipt that cannot be sent is not retried: the choice holds all the same.
 * - Taking consent back expires the withdrawn categories' declared first-party cookies and reloads the page, so nothing
 *   that was activated keeps running.
 * - Plugins' scripts ask `window.shadeConsent.has(key)` and hear the `shade:consent` event on `document`.
 * - Embeds (`[data-shade-embed]`: the `shade:embed` widget, or `consentEmbedHtml`) get their frame once their category
 *   is allowed: on load, when the visitor chooses, or when one appears later in the page. *Load this one* makes that
 *   frame only, keeping nothing; *Always allow* grants the category (`shadeConsent.grant`). The address is checked
 *   against the category's hosts again before the frame is made.
 * - The footer's settings link (`[data-shade-consent-settings]`) reopens the banner; the floating *Privacy settings*
 *   button shows only while the page has no such link, so the choice can always be changed.
 */

/** What `window.shadeConsent` gives a plugin's scripts. */
export interface ShadeConsent {
  /** True once the visitor allowed this category (`<plugin>.<key>`). */
  has: (key: string) => boolean
  /** Opens the banner. */
  open: () => void
  /** Allows a category as ticking it in the banner would (an embed's *Always allow*), kept in the visitor's choice. */
  grant: (key: string) => void
}

declare global {
  interface Window {
    shadeConsent?: ShadeConsent
  }
}

const STARTED = 'shadeConsentStarted'

/** The stored choice, or null when storage is blocked or holds none for these categories. */
function loadChoice(data: ConsentBannerData): ConsentChoice | null {
  try {
    return readChoice(localStorage.getItem(CONSENT_STORAGE_KEY), data.categories)
  } catch {
    return null
  }
}

/** Clones each waiting template whose category is allowed into the page, once. */
function activate(doc: Document, granted: readonly string[]): void {
  for (const template of doc.querySelectorAll<HTMLTemplateElement>('template[data-shade-consent]')) {
    if (template.dataset.shadeConsentActive !== undefined || !granted.includes(template.dataset.shadeConsent ?? '')) continue
    template.dataset.shadeConsentActive = ''
    template.after(doc.importNode(template.content, true))
  }
}

/** Makes an embed's frame in place of its notice, once: only from one of its category's hosts. */
function loadEmbed(doc: Document, embed: HTMLElement, data: ConsentBannerData): void {
  if (embed.dataset.shadeEmbedLoaded !== undefined) return
  const category = data.categories.find(candidate => candidate.key === embed.dataset.shadeEmbed)
  const src = embed.dataset.shadeEmbedSrc ?? ''
  if (!category || !embedOrigin(src, category.hosts)) return
  embed.dataset.shadeEmbedLoaded = ''
  const frame = doc.createElement('iframe')
  for (const [name, value] of Object.entries(EMBED_FRAME_ATTRIBUTES)) frame.setAttribute(name, value)
  frame.title = embed.dataset.shadeEmbedTitle ?? ''
  frame.src = src
  embed.replaceChildren(frame)
}

/** Makes the frames of the embeds in `root` whose category is allowed. */
function activateEmbeds(doc: Document, root: ParentNode, granted: readonly string[], data: ConsentBannerData): void {
  for (const embed of root.querySelectorAll<HTMLElement>('[data-shade-embed]')) {
    if (granted.includes(embed.dataset.shadeEmbed ?? '')) loadEmbed(doc, embed, data)
  }
}

/**
 * Starts the banner on the page: reads its data and the stored choice, wires its buttons, activates what is allowed and
 * sets `window.shadeConsent`. Does nothing on a page without a banner, and nothing the second time.
 */
export function startConsent(doc: Document = document): void {
  const banner = doc.querySelector<HTMLElement>('[data-shade-consent-data]')
  const reopen = doc.querySelector<HTMLButtonElement>('[data-consent-reopen]')
  if (!banner || !reopen || banner.dataset[STARTED] !== undefined) return
  banner.dataset[STARTED] = ''
  const data = JSON.parse(banner.dataset.shadeConsentData ?? '{"categories":[]}') as ConsentBannerData
  const boxes = [...banner.querySelectorAll<HTMLInputElement>('input[name="consent"]')]
  const links = () => [...doc.querySelectorAll<HTMLButtonElement>('[data-shade-consent-settings]')]
  let choice = loadChoice(data)

  /** `focus`: when the visitor opened it; on page load it waits its turn after the skip link. */
  const show = (open: boolean, focus = true) => {
    banner.hidden = !open
    for (const link of links()) link.hidden = false
    reopen.hidden = open || !choice || links().length > 0
    for (const box of boxes) box.checked = choice?.granted.includes(box.value) ?? false
    const receipt = banner.querySelector<HTMLElement>('[data-consent-receipt]')
    if (receipt && choice?.receiptId) {
      receipt.querySelector('code')!.textContent = choice.receiptId
      receipt.hidden = false
    }
    if (open && focus) banner.querySelector<HTMLElement>('input, button')?.focus()
  }

  const decide = (granted: string[]) => {
    const before = choice
    choice = makeChoice(data.categories, granted, new Date(), data.receipts ? (before?.receiptId ?? crypto.randomUUID()) : before?.receiptId)
    try {
      localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(choice))
    } catch {
      // Storage blocked: the choice holds for this page only.
    }
    doc.dispatchEvent(new CustomEvent('shade:consent', { detail: { granted: choice.granted } }))
    if (data.receipts) {
      // Kept alive, so a withdrawal's reload does not cut it off; with the cookie, so a signed-in user's is theirs.
      void fetch(data.receipts.url, { method: 'POST', credentials: 'include', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify(receiptBody(choice, data.receipts.configuration)) }).catch(() => {})
    }
    const withdrawn = withdrawnKeys(before, choice)
    if (withdrawn.length) {
      const declared = data.categories.filter(category => withdrawn.includes(category.key)).flatMap(category => category.cookies)
      for (const name of cookiesToExpire(declared, doc.cookie)) for (const assignment of expiringAssignments(name, doc.location.hostname)) doc.cookie = assignment
      doc.location.reload()
      return
    }
    activate(doc, choice.granted)
    activateEmbeds(doc, doc, choice.granted, data)
    show(false)
    ;(links()[0] ?? reopen).focus()
  }

  /** Allows one category more, keeping the rest of the choice. */
  const grant = (key: string) => {
    if (!data.categories.some(category => category.key === key)) return
    decide([...(choice?.granted ?? []), key])
  }
  banner.addEventListener('click', (event) => {
    const action = (event.target as HTMLElement).closest<HTMLElement>('[data-consent-action]')?.dataset.consentAction
    if (action === 'all') decide(data.categories.map(category => category.key))
    else if (action === 'necessary') decide([])
    else if (action === 'save') decide(boxes.filter(box => box.checked).map(box => box.value))
  })
  reopen.addEventListener('click', () => show(true))
  doc.addEventListener('click', (event) => {
    const target = event.target as HTMLElement
    if (target.closest('[data-shade-consent-settings]')) show(true)
    const embed = target.closest<HTMLElement>('[data-shade-embed]')
    if (embed && target.closest('[data-shade-embed-load]')) loadEmbed(doc, embed, data)
    if (embed && target.closest('[data-shade-embed-always]')) grant(embed.dataset.shadeEmbed ?? '')
  })
  // Embeds a page adds later (a framework's next page without a reload) get their frame once allowed too.
  new MutationObserver((records) => {
    if (!choice) return
    for (const record of records) for (const node of record.addedNodes) if (node instanceof HTMLElement) activateEmbeds(doc, node.parentElement ?? node, choice.granted, data)
  }).observe(doc.body, { childList: true, subtree: true })

  window.shadeConsent = {
    has: (key: string) => choice?.granted.includes(key) ?? false,
    open: () => show(true),
    grant
  }
  if (choice) {
    activate(doc, choice.granted)
    activateEmbeds(doc, doc, choice.granted, data)
  }
  show(!choice, false)
}
