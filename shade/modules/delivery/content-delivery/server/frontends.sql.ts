import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { createdAt, id, markSecret } from '../../../../kernel/db/columns.ts'

/**
 * Frontends besides SHADE's own site (decision 0016): their origin for CORS, their build hook. Each call of the build
 * hook is kept in the build hooks' one delivery log (`build-hooks.sql.ts`).
 */
export const frontends = pgTable('frontends', {
  id: id(),
  name: text('name').notNull(),
  origin: text('origin').notNull().unique(),
  buildHookUrl: text('build_hook_url'),
  /**
   * Its preview route's path (`/preview`, C14): core's preview links of entries and releases go to
   * `<origin><previewPath>?token=…`. Null: no previews on this frontend.
   */
  previewPath: text('preview_path'),
  /**
   * Its page for signed links (`/links`, decision 0002 point 21.8): SHADE's links land on
   * `<origin><linksPath>?owner=…&purpose=…&token=…`, which shows them through the account API's `/links/peek` and
   * `/links/redeem`. Null: links land on SHADE's own page.
   */
  linksPath: text('links_path'),
  /** The builder's last report (decision 0016 point 11.2: `POST /api/frontends/:id/builds/report` with a build token). */
  lastBuildAt: timestamp('last_build_at', { withTimezone: true }),
  lastBuildOk: boolean('last_build_ok'),
  lastBuildError: text('last_build_error'),
  createdAt: createdAt(),
  /**
   * When an admin last changed it (name, address, build hook), which a change sends back to be checked against. Set by
   * `updateFrontend` only: a rebuild's outcome is not a change to it.
   */
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})
markSecret(frontends, ['buildHookUrl'])
