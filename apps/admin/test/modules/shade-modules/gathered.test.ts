import { describe, expect, it } from 'vitest'
import { gatheredList } from '../../../modules/shade-modules/gathered.ts'

describe('a gathered list of core features’ admin files', () => {
  it('imports each file and marks its items with their feature, with forward slashes on every system', () => {
    const contents = gatheredList('inbox', [{ file: 'C:\\shade\\modules\\ai\\ai\\admin\\inbox.ts', feature: 'ai' }, { file: '/shade/features/forms/admin/inbox.ts', feature: 'forms' }])
    expect(contents).toBe([
      'import inbox0 from "C:/shade/modules/ai/ai/admin/inbox.ts"',
      'import inbox1 from "/shade/features/forms/admin/inbox.ts"',
      'export const inbox = [...inbox0.map(item => ({ ...item, feature: "ai" })), ...inbox1.map(item => ({ ...item, feature: "forms" }))]',
      ''
    ].join('\n'))
  })

  it('is an empty list when no feature has the file', () => {
    expect(gatheredList('inbox', [])).toBe('export const inbox = []\n')
  })

  it('gives what it gathers to the admin as the items with their feature', async () => {
    const contents = gatheredList('inbox', [{ file: 'data:text/javascript,export default [{ "id": "a" }, { "id": "b" }]', feature: 'ai' }])
    const module = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(contents)}`) as { inbox: unknown[] }
    expect(module.inbox).toEqual([{ id: 'a', feature: 'ai' }, { id: 'b', feature: 'ai' }])
  })
})
