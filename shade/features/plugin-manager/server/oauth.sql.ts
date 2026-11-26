import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, markSecret, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../team/server/index.ts'

/**
 * Accounts a trusted plugin is connected to at an OAuth2 provider (decision 0049 point 9.9, batch C2): one row per
 * plugin, provider (a key of its manifest part `oauth`) and account (the plugin's name for it, `default` unless it
 * keeps several). The tokens are sealed with the vault (kernel/vault.ts), sealed again by `rotate-secrets`, never
 * returned to the browser or a plugin's settings, never in a plugin's backup or export, and revoked at the provider
 * when the plugin is uninstalled.
 */
export const pluginOauthGrants = pgTable('plugin_oauth_grants', {
  id: id(),
  plugin: text('plugin').notNull(),
  provider: text('provider').notNull(),
  account: text('account').notNull(),
  accessTokenSealed: text('access_token_sealed').notNull(),
  /** Null when the provider gave none: the connection ends with the access token. */
  refreshTokenSealed: text('refresh_token_sealed'),
  /** When the access token ends; null when the provider did not say. */
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  scope: text('scope'),
  /**
   * Until when one container's refresh holds the refresh token (set in a short transaction before it calls the provider,
   * cleared by its write): a fence that outlasts a lost lease, so a rotating refresh token is never sent twice.
   */
  refreshingUntil: timestamp('refreshing_until', { withTimezone: true }),
  /** `connected`, or `broken`: the provider refused the refresh token, so an admin connects again. */
  status: text('status', { enum: ['connected', 'broken'] }).notNull().default('connected'),
  /** Why it broke: the provider's error code (`invalid_grant`), never a token. */
  lastError: text('last_error'),
  connectedBy: uuid('connected_by').references(() => teamMembers.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, t => [
  uniqueIndex('plugin_oauth_grants_account_idx').on(t.plugin, t.provider, t.account)
])
markSecret(pluginOauthGrants, ['accessTokenSealed', 'refreshTokenSealed'])

/**
 * Connections started and not yet finished: the `state` sent to the provider, kept only as a keyed hash, bound to
 * the team member's session (also a keyed hash) and to the PKCE verifier (sealed). Taken once by the callback, and
 * gone after `OAUTH_STATE_TTL_MS` (deleted when the next connection starts).
 */
export const pluginOauthStates = pgTable('plugin_oauth_states', {
  stateHash: text('state_hash').primaryKey(),
  plugin: text('plugin').notNull(),
  provider: text('provider').notNull(),
  account: text('account').notNull(),
  verifierSealed: text('verifier_sealed').notNull(),
  sessionHash: text('session_hash').notNull(),
  teamMemberId: uuid('team_member_id').notNull().references(() => teamMembers.id, { onDelete: 'cascade' }),
  returnTo: text('return_to').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt()
}, t => [
  index('plugin_oauth_states_expires_at_idx').on(t.expiresAt)
])
markSecret(pluginOauthStates, ['stateHash', 'verifierSealed', 'sessionHash'])
