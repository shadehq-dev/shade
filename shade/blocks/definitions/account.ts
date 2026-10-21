import * as z from 'zod'
import { defineBlock } from '../define'
import { shortText } from './_shared'

/**
 * Who is signed in (decisions 0006, 0017): a signed-in visitor sees a greeting and a link to their account, anyone
 * else a link to sign in or create one. Personal: rendered per visitor as a server island, around a static page.
 * Needs visitor accounts to be on.
 */
export const accountBlock = defineBlock({
  type: 'account',
  label: 'Account',
  icon: 'i-lucide-circle-user-round',
  category: 'content',
  description: 'Greets signed-in visitors and links to their account; invites others to sign in.',
  props: z.strictObject({
    /** `{name}` is replaced with the visitor's name. */
    signedIn: shortText(120),
    signedOut: shortText(200),
    accountLabel: shortText(40),
    signInLabel: shortText(40)
  }),
  fields: [
    { kind: 'text', name: 'signedIn', label: 'Text for signed-in visitors', help: '{name} is replaced with their name.', maxLength: 120 },
    { kind: 'text', name: 'signedOut', label: 'Text for everyone else', maxLength: 200 },
    { kind: 'text', name: 'accountLabel', label: 'Link to the account', maxLength: 40 },
    { kind: 'text', name: 'signInLabel', label: 'Link to sign in', maxLength: 40 }
  ],
  variants: [
    { value: 'bar', label: 'Bar' },
    { value: 'card', label: 'Card' }
  ],
  defaultVariant: 'bar',
  defaultProps: { signedIn: 'Welcome back, {name}.', signedOut: 'Have an account? Sign in to see your details.', accountLabel: 'My account', signInLabel: 'Sign in' },
  personal: true
})
