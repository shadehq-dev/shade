import type { InjectionKey, Ref } from 'vue'
import type { ValidationIssue } from '../../../../platform/common'

/*
 * Server VALIDATION issues shown next to the fields they belong to. A form (EntryForm, BlockForm) provides the
 * issues once; every FieldRenderer below it looks up its own dotted path (`seo.title`, `items.2.label`).
 * The form also provides its current values, so a slug field can follow its `from` field.
 */

interface FieldContext {
  /** Issue messages by field path, relative to the form's root. */
  issues: Ref<Map<string, string>>
  /** The form's values at its root level. */
  values: Ref<Record<string, unknown>>
}

const key: InjectionKey<FieldContext> = Symbol('shade:field-context')

/**
 * Provides issues and values to the fields of a form. `prefix` is stripped from issue paths
 * (`data` for entries: `data.seo.title` → `seo.title`; `3.props` for the fourth block).
 */
export function provideFieldContext(issues: Ref<readonly ValidationIssue[] | undefined>, values: Ref<Record<string, unknown>>, prefix = ''): void {
  const byPath = computed(() => {
    const map = new Map<string, string>()
    for (const issue of issues.value ?? []) {
      const path = prefix ? (issue.path.startsWith(`${prefix}.`) ? issue.path.slice(prefix.length + 1) : null) : issue.path
      if (path !== null && !map.has(path)) map.set(path, issue.message)
    }
    return map
  })
  provide(key, { issues: byPath, values })
}

/** The issue message for `path`, if the server reported one. */
export function useFieldIssue(path: Ref<string>) {
  const context = inject(key, null)
  return computed(() => context?.issues.value.get(path.value))
}

/** The enclosing form's root values (empty outside a form). */
export function useFormValues() {
  return inject(key, null)?.values ?? ref<Record<string, unknown>>({})
}
