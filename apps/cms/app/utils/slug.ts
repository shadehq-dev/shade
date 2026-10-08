/**
 * Turns a title into a slug segment the `Slug` schema accepts: lowercase ASCII letters and digits joined by single
 * dashes. Accents are dropped (`Über café` → `uber-cafe`), everything else becomes a separator.
 */
export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200)
}
