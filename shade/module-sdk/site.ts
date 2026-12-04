/*
 * The module SDK, site part (`@shadestack/module-sdk/site`, decision 0012): the browser-safe names of the shared part
 * and the props SHADE gives a site part. The Astro components a site part renders are the frontend kit's
 * (`@shadestack/astro/site`, in shade-frontend), which the module SDK does not depend on (decision 0016 point 12).
 */
export * from './shared.ts'

/**
 * What a site part's `head` component (decision 0012) receives: rendered in every page's `<head>` while the module
 * is on, also in the editors' preview (`preview`), where most head parts render nothing.
 */
export interface SiteHeadProps {
  /** Where visitors' browsers reach the account API's routes, without trailing slash (`/api/v1/account/<module>/…`). */
  accountApiUrl: string
  /** The page's language. */
  locale: string
  /** True in the editors' preview of drafts. */
  preview: boolean
}
