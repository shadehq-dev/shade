/** An action id as an admin reads it: the area it belongs to and what it allows or records. */
export interface ActionName {
  /** The area's key, for grouping: `media`, `collections.website-posts`, `commerce`. */
  area: string
  areaLabel: string
  verbLabel: string
  /** "Media: Upload". */
  label: string
}

/** Where `nameAction` finds its words: the admin's texts and the collections' names. */
export interface ActionTexts {
  has: (key: string) => boolean
  text: (key: string) => string
  collection: (slug: string) => string | undefined
}

/** "orders.refund" → "Orders refund": words, for an action no text names yet. */
export function actionWords(text: string): string {
  // "AI" stays an acronym: "acme.ai.read" is "AI read", not "Ai read".
  const words = text.replace(/[.-]+/g, ' ').trim().replace(/\bai\b/gi, 'AI')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * Names an action id (`media.upload`, `collections.website-posts.publish`, `commerce.orders.read`) the way an admin
 * reads it (UI review 5c):
 * - a collection's actions by the collection's name and `app.permissions.verbs.<verb>`;
 * - SHADE's own areas by `app.permissions.areas.<area>` and `app.permissions.verbs.<rest>`;
 * - a module's by its title (`<camelName>.plugin.title`) and its own text `<camelName>.actions.<rest>`;
 * - anything without a text as words ("Orders refund"), so a new action still reads as language, never as its id.
 */
export function nameAction(action: string, texts: ActionTexts): ActionName {
  const or = (key: string, fallback: string) => (texts.has(key) ? texts.text(key) : fallback)
  const verb = (rest: string) => or(`app.permissions.verbs.${rest}`, actionWords(rest))
  const [first = '', ...parts] = action.split('.')
  let area = first
  let areaLabel: string
  let verbLabel: string
  if (first === 'collections' && parts.length >= 2) {
    const [slug = '', ...rest] = parts
    area = `collections.${slug}`
    areaLabel = texts.collection(slug) ?? actionWords(slug)
    verbLabel = verb(rest.join('.'))
  } else if (texts.has(`app.permissions.areas.${first}`)) {
    areaLabel = texts.text(`app.permissions.areas.${first}`)
    verbLabel = verb(parts.join('.'))
  } else {
    const plugin = first.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())
    areaLabel = or(`${plugin}.plugin.title`, actionWords(first))
    verbLabel = or(`${plugin}.actions.${parts.join('.')}`, verb(parts.join('.')))
  }
  return { area, areaLabel, verbLabel, label: `${areaLabel}: ${verbLabel}` }
}

/**
 * `nameAction` with the admin's texts in its language and the collections' names: for the role picker, the token
 * list and the audit log, so the admin never shows a raw action id where a person reads.
 */
export function useActionLabel() {
  const { t, te } = useI18n()
  const collections = computed(() => useCollections().bySlug)
  const texts: ActionTexts = { has: key => te(key), text: key => t(key), collection: slug => collections.value.get(slug)?.labels.plural }
  return (action: string): ActionName => nameAction(action, texts)
}
