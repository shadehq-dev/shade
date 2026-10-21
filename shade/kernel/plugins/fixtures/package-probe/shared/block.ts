import * as z from 'zod'
import { defineBlock } from '@shadestack/plugin-sdk/shared'

/** A block with one line of text, rendered by the site from the package's site part. */
export const helloBlock = defineBlock({
  type: 'dev-probe.hello',
  label: 'Hello',
  icon: 'i-lucide-flask-conical',
  category: 'content',
  description: 'One line of text.',
  props: z.strictObject({ text: z.string().trim().max(120) }),
  fields: [{ kind: 'text', name: 'text', label: 'Text', maxLength: 120 }],
  variants: [{ value: 'plain', label: 'Plain' }],
  defaultVariant: 'plain',
  defaultProps: { text: 'Hello from a package' }
})

/** Its one permission; the loader registers it (manifest `permissions`). */
export const ACTIONS = ['dev-probe.read'] as const

declare module '@shadestack/plugin-sdk/shared' {
  interface ActionRegistry {
    'dev-probe.read': true
  }
}
