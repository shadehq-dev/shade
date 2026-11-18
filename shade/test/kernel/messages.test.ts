import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { coreCatalogue, fillMessage, messagesFrom, readLocales, textsIn } from '../../kernel/messages.ts'

const folders: string[] = []
const folderWith = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), 'shade-locales-'))
  folders.push(dir)
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const catalogue = {
  'en': { 'cart.free': 'free', 'cart.total': 'Total: {amount}', 'only.en': 'English only' },
  'nl': { 'cart.free': 'gratis', 'cart.total': 'Totaal: {amount}' },
  'nl-BE': { 'cart.total': 'Totaal (BE): {amount}' }
}

describe('reading locale files', () => {
  it('reads one catalogue per language file, nested keys joined with dots, other files left alone', () => {
    const dir = folderWith({
      'en.json': JSON.stringify({ cart: { free: 'free', total: 'Total' } }),
      'de.json': JSON.stringify({ 'cart.free': 'kostenlos' }),
      'pt-BR.json': JSON.stringify({ cart: { free: 'grátis' } }),
      'README.md': '# not a language',
      'labels.nl.json': '{}'
    })
    expect(readLocales(dir)).toEqual({ 'de': { 'cart.free': 'kostenlos' }, 'en': { 'cart.free': 'free', 'cart.total': 'Total' }, 'pt-BR': { 'cart.free': 'grátis' } })
  })

  it('is empty without a folder, and refuses a file that is not texts', () => {
    expect(readLocales(join(tmpdir(), 'no-such-locales-folder'))).toEqual({})
    expect(() => readLocales(folderWith({ 'en.json': '{ broken' }))).toThrow(/en\.json is not JSON/)
    expect(() => readLocales(folderWith({ 'en.json': JSON.stringify({ cart: { free: 3 } }) }))).toThrow(/cart\.free is not a text/)
    expect(() => readLocales(folderWith({ 'en.json': JSON.stringify(['free']) }))).toThrow(/not a text or an object/)
  })
})

describe('texts in a language', () => {
  it('takes the page\'s language, else its primary code, else the site\'s, else English', () => {
    expect(messagesFrom(catalogue, 'nl', 'en', 'test').t('cart.free')).toBe('gratis')
    expect(messagesFrom(catalogue, 'nl-BE', 'en', 'test').t('cart.total', { amount: '€ 5' })).toBe('Totaal (BE): € 5')
    // nl-BE has no `cart.free`: the chain goes on to the site's default, then English.
    expect(messagesFrom(catalogue, 'nl-BE', 'nl', 'test').t('cart.free')).toBe('gratis')
    expect(messagesFrom(catalogue, 'fr', 'nl', 'test')).toMatchObject({ language: 'nl' })
    expect(messagesFrom(catalogue, 'fr', 'de', 'test').t('cart.free')).toBe('free')
    expect(messagesFrom(catalogue, 'nl', 'nl', 'test').t('only.en')).toBe('English only')
    expect(messagesFrom(catalogue, 'de-DE,nl;q=0.8', 'en', 'test').language).toBe('nl')
  })

  it('fills values as plain text and throws for a key no language has', () => {
    const texts = messagesFrom(catalogue, 'en', 'en', 'the shop')
    expect(texts.t('cart.total', { amount: '{amount}' })).toBe('Total: {amount}')
    expect(texts.t('cart.total', { amount: 12 })).toBe('Total: 12')
    expect(texts.t('cart.total')).toBe('Total: {amount}')
    expect(texts.has('cart.missing')).toBe(false)
    expect(() => texts.t('cart.missing')).toThrow('No text "cart.missing" in the shop\'s locale files')
    expect(fillMessage('{a} and {b} and {c', { a: 'x', b: 'y' })).toBe('x and y and {c')
  })

  it('gives a key in each of a site\'s languages', () => {
    expect(textsIn(catalogue, 'cart.free', ['nl', 'en', 'de', 'nl-BE'], 'nl', 'test')).toEqual({ 'nl': 'gratis', 'en': 'free', 'de': 'gratis', 'nl-BE': 'gratis' })
  })

  it('needs no code for a third language: a file is enough', () => {
    const dir = folderWith({
      'en.json': JSON.stringify({ cart: { free: 'free' } }),
      'nl.json': JSON.stringify({ cart: { free: 'gratis' } })
    })
    expect(messagesFrom(readLocales(dir), 'de', 'en', 'test').t('cart.free')).toBe('free')
    writeFileSync(join(dir, 'de.json'), JSON.stringify({ cart: { free: 'kostenlos' } }))
    expect(messagesFrom(readLocales(dir), 'de-AT', 'en', 'test').t('cart.free')).toBe('kostenlos')
  })
})

describe('core\'s own catalogue', () => {
  it('has the same keys in every language file', () => {
    const core = coreCatalogue()
    expect(Object.keys(core)).toEqual(expect.arrayContaining(['en', 'nl']))
    const english = Object.keys(core.en!).sort()
    for (const [language, texts] of Object.entries(core)) expect(Object.keys(texts).sort(), language).toEqual(english)
  })
})
