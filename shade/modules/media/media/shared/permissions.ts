import { defineModulePermissions } from '../../../../kernel/module.ts'

/**
 * The media module's permissions (decision 0010). The AI role's `media.update` is limited to alt texts by the step
 * `media.edit`: changing an item beyond its alt texts (with `media.update`): its focal point, its name, its file; and
 * the alt texts of an item published content uses, which reach the site without anyone publishing them.
 */
export const mediaPermissions = defineModulePermissions('media', {
  namespaces: ['media'],
  actions: {
    'media.read': [],
    'media.upload': ['never-ai'],
    'media.update': [],
    'media.delete': ['never-package', 'never-ai']
  },
  grants: {
    editor: ['media.read', 'media.upload', 'media.update', 'media.delete'],
    ai: ['media.read', 'media.update']
  },
  // Reading the site's public addresses and their titles.
  system: ['media.read'],
  steps: { 'media.edit': ['never-ai'] }
})
