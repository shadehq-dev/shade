import { describe, expect, it } from 'vitest'
import { checkPage, el, lit, issuesOf, prop, rulesOf, txt, use } from './testing/helpers.ts'

const languages = { default: 'nl', others: ['en'] }
const page = (...nodes: Parameters<typeof el>[2] & object) => [el('main', {}, [el('h1', {}, [txt({ nl: 'Titel', en: 'Title' })]), ...nodes])]

describe('the language of parts', () => {
  it('passes texts translated into every language', () => {
    expect(rulesOf(checkPage({ page: page(el('p', {}, [txt({ nl: 'Welkom', en: 'Welcome' })])), languages }))).toEqual([])
  })

  it('warns about a text that falls back to the default language on another language\'s page', () => {
    const report = checkPage({ page: page(el('p', {}, [txt({ nl: 'Alleen Nederlands' }, 'dutch')])), languages })
    expect(report.errors).toEqual([])
    const [issue] = issuesOf(report, 'lang-fallback')
    expect(issue).toMatchObject({ severity: 'warning', nodeId: 'dutch', language: 'en' })
    expect(issue!.message).toContain('"Alleen Nederlands"')
  })

  it('passes a fallback text the tree marks with the default language', () => {
    expect(issuesOf(checkPage({ page: page(el('p', { lang: 'nl' }, [txt({ nl: 'Gezellig' })])), languages }), 'lang-fallback')).toEqual([])
    expect(issuesOf(checkPage({ page: page(el('p', { lang: 'nl-BE' }, [txt({ nl: 'Goesting' })])), languages }), 'lang-fallback')).toEqual([])
  })

  it('checks attributes too: an alt text without its English', () => {
    const report = checkPage({ page: page(el('img', { src: { mediaId: '7d0c8d6e-3f3a-4c55-9a6e-0d6a8f1f2b3c' }, alt: lit({ nl: 'Een fiets' }) } as never, undefined, { id: 'bike' })), languages })
    expect(issuesOf(report, 'lang-fallback')).toMatchObject([{ nodeId: 'bike', language: 'en' }])
  })

  it('warns about a mark that contradicts the text: lang="fr" on a text translated per language', () => {
    const report = checkPage({ page: page(el('p', { lang: 'fr' }, [txt({ nl: 'Hallo', en: 'Hello' }, 'marked')])), languages })
    expect(issuesOf(report, 'lang-mismatch').map(issue => [issue.nodeId, issue.language])).toEqual([['marked', 'nl'], ['marked', 'en']])
    // The same French phrase in every language is French, as marked.
    expect(issuesOf(checkPage({ page: page(el('p', { lang: 'fr' }, [txt({ nl: 'Bonjour', en: 'Bonjour' })])), languages }), 'lang-mismatch')).toEqual([])
  })

  it('checks texts inside components and their properties', () => {
    const components = { quote: { nodes: [el('blockquote', {}, [el('p', {}, [txt(prop('text'), 'quote-text')])])] } }
    const report = checkPage({ page: page(use('quote', { props: { text: lit({ nl: 'Een citaat' }) } }, 'q')), components, languages })
    expect(issuesOf(report, 'lang-fallback')).toMatchObject([{ nodeId: 'quote-text', component: 'quote', instances: [{ nodeId: 'q' }] }])
  })

  it('checks nothing without the site\'s languages', () => {
    expect(rulesOf(checkPage(page(el('p', {}, [txt({ nl: 'Alleen Nederlands' })]))))).toEqual([])
  })
})
