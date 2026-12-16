import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../../../', import.meta.url))

function vueFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', '.nuxt', '.output'].includes(entry.name)) return []
    const path = join(dir, entry.name)
    return entry.isDirectory() ? vueFiles(path) : entry.name.endsWith('.vue') ? [path] : []
  })
}

/** Each `<UForm …>` opening tag of the admin's own screens and core's parts. */
function formTags(): { file: string, tag: string }[] {
  const files = [...vueFiles(join(root, 'apps/admin/app')), ...vueFiles(join(root, 'shade/features')), ...vueFiles(join(root, 'shade/business')), ...vueFiles(join(root, 'shade/modules'))]
  return files.flatMap(file => [...readFileSync(file, 'utf8').matchAll(/<UForm(?=[\s>])[^>]*>/g)]
    .map(match => ({ file: relative(root, file).split(sep).join('/'), tag: match[0] })))
}

describe('admin forms', () => {
  // Nuxt UI validates a field on blur by default, so focusing an empty field and leaving it showed an error before
  // anything was typed. A field is checked once it changes, while typing after that, and on submit.
  it('validate on input and change, not on blur', () => {
    const tags = formTags()
    expect(tags.length).toBeGreaterThan(5)
    expect(tags.filter(({ tag }) => !tag.includes(':validate-on="[\'input\', \'change\']"')).map(({ file }) => file)).toEqual([])
  })
})
