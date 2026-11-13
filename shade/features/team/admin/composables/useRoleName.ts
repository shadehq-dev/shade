/**
 * A custom role's name as a person reads it. A plugin's role (plugin roles) is named by the plugin's title and its
 * label, "Commerce: Shop manager": the label is a translation key of the plugin's admin texts until an admin renames
 * it, then the admin's own words. An admin's own role is its name.
 */
export function useRoleName() {
  const { t, te } = useI18n()
  const text = (value: string) => (te(value) ? t(value) : value)
  return (role: { name: string, plugin?: string | null }): string => {
    if (!role.plugin) return role.name
    const title = `${role.plugin.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.title`
    return `${te(title) ? t(title) : role.plugin}: ${text(role.name)}`
  }
}
