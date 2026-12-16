import type { MaybeRefOrGetter } from 'vue'
import type { FieldRule } from '../../../../kernel/permissions.ts'
import { roleView } from '../../../../modules/team/team/shared/index.ts'

/**
 * The signed-in team member's field rules for a collection (decision 0010 point 18), by top-level field name: `read`
 * (shown disabled) or `hidden` (left out); a field not listed is editable. Only an editor with a custom role has any.
 * A convenience for the screens: the API leaves hidden fields out and refuses changes to the others.
 */
export function useFieldRules(collection: MaybeRefOrGetter<string>) {
  const { teamMember } = useSession()
  return computed<Readonly<Record<string, FieldRule>>>(() => {
    const current = teamMember.value
    const grants = current?.role === 'editor' ? current.customRole?.grants : undefined
    return grants ? roleView(grants).fieldRules[toValue(collection)] ?? {} : {}
  })
}

/** `data` without the fields the rules lock (read only or hidden): what a save sends, so the server keeps them as stored. */
export function withoutLocked(data: Record<string, unknown>, rules: Readonly<Record<string, FieldRule>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([name]) => !rules[name]))
}
