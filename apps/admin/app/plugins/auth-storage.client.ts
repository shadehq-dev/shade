import { keepSessionOutOfLocalStorage } from '../../../../shade/modules/team/team/admin/utils/auth-storage.ts'

/**
 * Runs before any Better Auth client is created: the session lives in the HttpOnly cookie only, never in
 * localStorage (decision 0010 point 14). Also removes a `better-auth.message` key an older build may have left.
 */
export default defineNuxtPlugin(() => {
  keepSessionOutOfLocalStorage()
})
