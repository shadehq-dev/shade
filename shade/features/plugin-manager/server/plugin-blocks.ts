import * as z from 'zod'
import type { BlockDefinition } from '../../../blocks/define'
import { getBlock } from '../../../blocks/registry'
import { expandTemplate, templateFieldRefs } from '../../../blocks/templates'
import type { BlockNode } from '../../../blocks/types'
import { validateBlockTree } from '../../../blocks/validate'
import type { ValidationIssue } from '../../../platform/common'
import type { FieldDescriptor } from '../../entries/shared/fields'
import { ImageValue, LinkValue } from '../../entries/shared/values'
import type { UploadBlock, UploadBlockField } from '../shared/uploads'

/*
 * Blocks built from existing blocks (decision 0040, point 3): an uploaded plugin's block becomes a block definition
 * whose props are its fields, and whose `template` the site renders instead. No plugin code is involved.
 */

/** Built-in blocks a template may not use: they need data the site resolves per page (forms, data sources, visitors). */
const NOT_IN_TEMPLATES = new Set(['form'])

function propSchema(field: UploadBlockField): z.ZodType {
  switch (field.kind) {
    case 'text':
    case 'textarea': {
      const text = z.string().trim().max(field.maxLength ?? (field.kind === 'text' ? 200 : 2000))
      return field.required ? text.min(1, 'Required') : text
    }
    case 'number': {
      let number = z.number()
      if (field.min !== undefined) number = number.min(field.min)
      if (field.max !== undefined) number = number.max(field.max)
      return number
    }
    case 'toggle':
      return z.boolean()
    case 'select':
      return z.enum(field.options.map(option => option.value) as [string, ...string[]])
    case 'image':
      return field.required ? ImageValue : ImageValue.nullable()
    case 'link':
      return field.required ? LinkValue : LinkValue.nullable()
  }
}

function defaultOf(field: UploadBlockField): unknown {
  switch (field.kind) {
    case 'text':
    case 'textarea':
      return field.defaultValue ?? ''
    case 'number':
      return field.defaultValue ?? field.min ?? 0
    case 'toggle':
      return field.defaultValue ?? false
    case 'select':
      return field.defaultValue ?? field.options[0]!.value
    case 'image':
    case 'link':
      return null
  }
}

function descriptorOf(field: UploadBlockField): FieldDescriptor {
  const base = { name: field.name, label: field.label, ...(field.help ? { help: field.help } : {}), ...(field.required ? { required: true } : {}) }
  switch (field.kind) {
    case 'text':
      return { ...base, kind: 'text', ...(field.maxLength ? { maxLength: field.maxLength } : {}) }
    case 'textarea':
      return { ...base, kind: 'textarea', rows: 3, ...(field.maxLength ? { maxLength: field.maxLength } : {}) }
    case 'number':
      return { ...base, kind: 'number', ...(field.min !== undefined ? { min: field.min } : {}), ...(field.max !== undefined ? { max: field.max } : {}) }
    case 'toggle':
      return { ...base, kind: 'toggle' }
    case 'select':
      return { ...base, kind: 'select', options: field.options.map(option => ({ label: option.label, value: option.value })) }
    case 'image':
      return { ...base, kind: 'image' }
    case 'link':
      return { ...base, kind: 'link' }
  }
}

/** The block definition of an uploaded plugin's block, `<plugin>.<name>`. The template was checked on upload. */
export function pluginBlockDefinition(plugin: string, block: UploadBlock): BlockDefinition {
  return {
    type: `${plugin}.${block.name}`,
    label: block.label,
    icon: block.icon ?? 'i-lucide-puzzle',
    category: 'content',
    ...(block.description ? { description: block.description } : {}),
    props: z.strictObject(Object.fromEntries(block.fields.map(field => [field.name, propSchema(field)]))),
    fields: block.fields.map(descriptorOf),
    variants: [{ value: 'default', label: 'Default' }],
    defaultVariant: 'default',
    defaultProps: Object.fromEntries(block.fields.map(field => [field.name, defaultOf(field)])),
    template: block.template as BlockNode[]
  }
}

/**
 * Problems with a plugin's blocks, as validation issues (`blocks.<index>.…`):
 * - fields named in the template exist (`{{name}}` only for text-like fields);
 * - the template, filled in with example values, is a valid tree of built-in blocks: no other plugin's blocks, no
 *   blocks that need data the site resolves per page (forms, data sources, personal blocks).
 */
export function pluginBlockIssues(blocks: readonly UploadBlock[]): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  blocks.forEach((block, index) => {
    const at = `blocks.${index}`
    const kinds = new Map(block.fields.map(field => [field.name, field.kind]))
    const refs = templateFieldRefs(block.template as BlockNode[])
    for (const name of refs.text) {
      const kind = kinds.get(name)
      if (!kind) issues.push({ path: `${at}.template`, message: `{{${name}}} names no field of ${block.label}` })
      else if (!['text', 'textarea', 'number', 'select'].includes(kind)) issues.push({ path: `${at}.template`, message: `{{${name}}} is a ${kind} field: use { "$field": "${name}" } for its whole value` })
    }
    for (const name of refs.whole) if (!kinds.has(name)) issues.push({ path: `${at}.template`, message: `"$field": "${name}" names no field of ${block.label}` })

    // Example values: defaults, with required text filled in, and an example image and link, so every prop is checked.
    const example: Record<string, unknown> = {}
    for (const field of block.fields) {
      const value = defaultOf(field)
      example[field.name] = field.kind === 'image'
        ? { mediaId: '00000000-0000-4000-8000-000000000000' }
        : field.kind === 'link'
          ? { kind: 'url', url: 'https://example.com', newTab: false }
          : (field.kind === 'text' || field.kind === 'textarea') && !value ? 'Example' : value
    }
    const expanded = expandTemplate({ id: 'template', type: `plugin.${block.name}`, props: example } as BlockNode, block.template as BlockNode[])
    const walk = (nodes: readonly BlockNode[], path: string) => nodes.forEach((node, position) => {
      const definition = typeof node?.type === 'string' ? getBlock(node.type) : undefined
      if (!definition || node.type.includes('.') || definition.template) {
        issues.push({ path: `${path}.${position}.type`, message: `"${String(node?.type)}" is not a built-in block` })
      } else if (NOT_IN_TEMPLATES.has(node.type) || definition.itemTemplate || definition.showsFields || definition.dataSource || definition.personal) {
        issues.push({ path: `${path}.${position}.type`, message: `${definition.label} cannot be used in a block built from existing blocks` })
      }
      if (Array.isArray(node?.children)) walk(node.children, `${path}.${position}.children`)
    })
    const before = issues.length
    walk(expanded, `${at}.template`)
    // The props are checked once every block in it is one a template may use.
    if (issues.length > before) return
    const result = validateBlockTree(expanded)
    if (!result.ok) for (const issue of result.issues) issues.push({ path: `${at}.template.${issue.path}`, message: issue.message })
  })
  return issues
}
