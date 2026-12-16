import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The delivery module's permissions (decision 0010): rebuilds and builds. */
export const deliveryPermissions = defineModulePermissions('delivery', {
  namespaces: ['rebuild', 'build'],
  actions: {
    'rebuild.read': ['never-package', 'never-ai'],
    'rebuild.trigger': ['never-package', 'never-ai'],
    /** The site builder reports how a build went. Only a build API token holds it (`tokenOnly`), within its owner's role. */
    'build.report': ['never-package', 'never-ai'],
    /**
     * A module's own actor asks for a rebuild of the frontends after a change of its own (`requestRebuild`, decision
     * 0012), only when its manifest's `uses` lists it. An editor's changes ask without it.
     */
    'rebuild.request': ['never-ai']
  },
  grants: { editor: ['rebuild.read', 'rebuild.trigger', 'build.report'] },
  tokenOnly: { 'build.report': 'build' }
})
