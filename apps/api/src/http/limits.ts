/*
 * The API's own rate-limit budgets (review API 12), in one place so they can be read and compared together. Each says
 * how many requests per window, and who counts (`key`); a route names its own counter (`name`). Plugin routes declare
 * theirs in their manifest (`PluginRoute.rateLimit`, with SHADE's defaults in `kernel/plugins/define.ts`).
 */

const MINUTE = 60_000
const QUARTER_HOUR = 15 * MINUTE
const HOUR = 60 * MINUTE

export const LIMITS = {
  // ── The team's sign-in (routes/api.ts, controllers/auth.ts; decision 0006) ──
  /** Sign-in and its steps, per IP: 10 a quarter hour. */
  teamSignIn: { limit: 10, windowMs: QUARTER_HOUR, key: 'ip', audit: 'admin' },
  /**
   * Per account, however many addresses ask: 20 sign-ins a quarter hour (guessing one editor's password from many
   * addresses), higher than the per-IP budget, so one person's typos never lock their colleague out.
   */
  teamSignInAccount: { limit: 20, windowMs: QUARTER_HOUR },
  /** Reset emails per account: 3 an hour (flooding one inbox). */
  teamResetAccount: { limit: 3, windowMs: HOUR },

  // ── Users on the frontends (routes/user.ts, controllers/users.ts; decisions 0006, 0011) ──
  /** Reading Better Auth's endpoints (the session), per IP. */
  userAuthRead: { limit: 120, windowMs: MINUTE, key: 'ip', name: 'user.auth.read' },
  /** Changing anything through them (sign-in, sign-up, resets), per IP and action. */
  userAuthWrite: { limit: 10, windowMs: MINUTE, key: 'ip', audit: 'api' },
  /** Per account, on top of the per-IP budgets (a /48 holds 65,536 /64s): sign-ins. */
  userSignInAccount: { name: 'user.auth.sign-in-account', limit: 20, windowMs: QUARTER_HOUR },
  /** Sign-up and the confirmation again share one email budget per account. */
  userEmailAccount: { name: 'user.auth.email-account', limit: 3, windowMs: HOUR },
  /** A reset link has its own, so sign-up and resend requests never keep the owner from choosing a password. */
  userResetAccount: { name: 'user.auth.reset-account', limit: 3, windowMs: HOUR },
  /** Confirming an address, per IP. */
  userConfirm: { limit: 10, windowMs: MINUTE, key: 'ip', name: 'user.account.confirm', audit: 'api' },
  /** Confirming an address, per link, however many addresses ask: guessing the password with one token stays slow. */
  userConfirmLink: { name: 'user.account.confirm-link', limit: 10, windowMs: QUARTER_HOUR, audit: 'api' },
  /** A user's own data as JSON, per IP. */
  userData: { limit: 10, windowMs: HOUR, key: 'ip', name: 'user.data' },

  // ── Visitors and providers (routes/user.ts) ──
  /** Sending a form, per visitor: the spam check's limit that plugins' public forms declare too (`SPAM_CHECK_RATE_LIMIT`, `kernel/spam.ts`). */
  formSubmit: { limit: 5, windowMs: 10 * MINUTE, key: 'ip', name: 'forms.submit' },
  /** Browser errors from the site's own pages, per IP. */
  siteErrors: { limit: 30, windowMs: 10 * MINUTE, key: 'ip', name: 'errors.report' },
  /** Consent receipts from the site's banner (decision 0018 point 6), per IP: 20 choices in ten minutes. */
  consentReceipt: { limit: 20, windowMs: 10 * MINUTE, key: 'ip', name: 'consent.receipt' },
  /** Opening a signed link (decision 0055 point 7.8), per IP: SHADE's page or a frontend's peek. */
  linkView: { limit: 30, windowMs: 10 * MINUTE, key: 'ip', name: 'links.view' },
  /** Using a signed link, per IP. */
  linkUse: { limit: 10, windowMs: 10 * MINUTE, key: 'ip', name: 'links.use' },
  /** The payment provider's webhook, per IP. */
  paymentsWebhook: { limit: 300, windowMs: MINUTE, key: 'ip', name: 'payments.webhook' },
  // Brevo's bounce webhook (decision 0010 point 29): far above what bounces need, so a flood never reaches Brevo's API.
  emailEvents: { limit: 300, windowMs: MINUTE, key: 'ip', name: 'email.events' },

  // ── The team's tools ──
  /** A plugin's admin part reporting its errors, per account (controllers/errors.ts). */
  pluginPartErrors: { limit: 30, windowMs: 10 * MINUTE, name: 'errors.plugin-part' },
  /**
   * An open entry editor's heartbeat (who else has it open, controllers/presence.ts), per account: one every 10 seconds
   * per tab, so a few tabs fit and a script can't churn the cache.
   */
  entryPresence: { limit: 30, windowMs: MINUTE, name: 'entries.presence' },
  /** The content API's search, per token (routes/content.ts; decision 0005 point 12.5). */
  contentSearch: { limit: 120, windowMs: MINUTE, key: 'token', name: 'content.search' },
  /** A core frontend's builder reporting a build, per token (routes/api.ts; decision 0017 point 11.2), as the website's. */
  buildReport: { limit: 30, windowMs: MINUTE, key: 'token', name: 'frontends.build-report' },
  /** MCP, per token (routes/mcp.ts). */
  mcp: { limit: 120, windowMs: MINUTE, key: 'token', name: 'mcp' }
} as const
