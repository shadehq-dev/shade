import { defineModulePermissions } from '../../../../kernel/module.ts'

/** The AI module's permissions (decision 0010 point 4): no actions of its own, one step. */
export const aiPermissions = defineModulePermissions('ai', {
  namespaces: ['ai'],
  actions: {},
  /** Undoing an AI change (with the entry's update): a person's decision. */
  steps: { 'ai.changes.revert': ['never-ai'] }
})
