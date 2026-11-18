import type { InjectionKey, Ref } from 'vue'
import type { ValidationIssue } from '../../../../kernel/common.ts'

/*
 * Server VALIDATION issues shown next to the fields they belong to. A form (EntryForm) provides the
 * issues once; every FieldRenderer below it looks up its own dotted path (`seo.title`, `items.2.label`).
 * The form also provides its current values, so a slug field can follow its `from` field, whether its entry is
 * published (a slug then keeps the value it has), and, when the editor works in another language than the default,
 * which language that is (decision 0005).
 */

/** Editing the text of one of the site's other languages. */
export interface FieldTranslating {
  /** Name of the language being edited ("Engels"). */
  language: string
  /** Name of the default language, which untranslated text falls back to. */
  defaultLanguage: string
  /** Paths of text that is not translated yet and shows the default language. */
  missing: ReadonlySet<string>
  /** The default language's value at a path (`fields.2.options`), for fields translated line by line. */
  defaultAt?: (path: string) => unknown
  /**
   * Paths of translated text that is out of date: the default language's text changed after it was translated
   * (decision 0005 point 7.1). Each shows that text, and `markDone` when the member may mark it as done.
   */
  outdated?: ReadonlySet<string>
  /** The default language's text at a path as plain text, for an out-of-date field. */
  sourceTextAt?: (path: string) => string
  markDone?: (path: string) => Promise<void>
}

/** The value at a dotted path (`items.2.label`) in plain data. */
export function valueAt(data: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((value, segment) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[segment] : undefined), data)
}

interface FieldContext {
  /** Issue messages by field path, relative to the form's root. */
  issues: Ref<Map<string, string>>
  /** The form's values at its root level. */
  values: Ref<Record<string, unknown>>
  translating: Ref<FieldTranslating | null>
  /** The entry has a published version: what others know it by (a slug with `from`) stays as it is. */
  published: Ref<boolean>
}

const key: InjectionKey<FieldContext> = Symbol('shade:field-context')

/**
 * Provides issues and values to the fields of a form. `prefix` is stripped from issue paths
 * (`data` for entries: `data.seo.title` → `seo.title`).
 */
export function provideFieldContext(
  issues: Ref<readonly ValidationIssue[] | undefined>,
  values: Ref<Record<string, unknown>>,
  prefix = '',
  translating: Ref<FieldTranslating | null | undefined> = ref(null),
  published: Ref<boolean | undefined> = ref(false)
): void {
  const byPath = computed(() => {
    const map = new Map<string, string>()
    for (const issue of issues.value ?? []) {
      const path = prefix ? (issue.path.startsWith(`${prefix}.`) ? issue.path.slice(prefix.length + 1) : null) : issue.path
      if (path !== null && !map.has(path)) map.set(path, issue.message)
    }
    return map
  })
  provide(key, { issues: byPath, values, translating: computed(() => translating.value ?? null), published: computed(() => !!published.value) })
}

/** The issue message for `path`, if the server reported one. */
export function useFieldIssue(path: Ref<string>) {
  const context = inject(key, null)
  return computed(() => context?.issues.value.get(path.value))
}

/** Whether the enclosing form's entry is published (false outside an entry's form). */
export function useFieldPublished() {
  return inject(key, null)?.published ?? ref(false)
}

/** The enclosing form's root values (empty outside a form). */
export function useFormValues() {
  return inject(key, null)?.values ?? ref<Record<string, unknown>>({})
}

/**
 * The language being edited when it is not the default, else null. Fields that are the same in every language are
 * locked then, and lists keep their items (add, remove and reorder happen in the default language).
 */
export function useFieldTranslating() {
  return inject(key, null)?.translating ?? ref<FieldTranslating | null>(null)
}
