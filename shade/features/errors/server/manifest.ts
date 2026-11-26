import type { ServiceContext } from '../../../kernel/context.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import type { ReportedError } from '../../../kernel/ports.ts'
import { registerErrorForwarder, unregisterErrorForwarder, type ErrorForwardAnswer } from './forwarding.ts'
import { burst, registerAlertRule, unregisterPluginAlertRule } from './alerts.ts'
import type { AlertRuleText } from '../shared/errors.ts'

/** What a trusted plugin offers to forward errors (decision 0018 point 11.5): one plugin per instance. */
export interface PluginErrorForwarding {
  /**
   * Called for each error stored, with a time limit of 5 seconds, before core sends it itself. Send the scrubbed error
   * where the plugin's rules say and answer `'sent'`; answer `'kept'` when the plugin's settings keep it in the instance
   * (core sends nothing either); answer `'declined'` to let core send it to `SHADE_ERROR_REPORTING_DSN` (when set). A throw or a timeout counts as declined. Send no more than the fields of
   * `error`, and a browser's text (`error.reported === 'browser'`) as the browser's.
   */
  forward: (ctx: ServiceContext, error: ReportedError) => Promise<ErrorForwardAnswer>
}

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /** Forwards errors to a server the client chose, before core's own error reporting (trusted plugins only; one per instance). */
    errorForwarding?: PluginErrorForwarding
  }
}

/** The plugin this feature part registered, so a new load can forget it. */
let registered: string | null = null

registerManifestPart({
  key: 'errorForwarding',
  validate: (plugin, problems) => {
    if (plugin.errorForwarding && typeof plugin.errorForwarding.forward !== 'function') problems.push('errorForwarding.forward must be a function')
  },
  validateAll: (plugins, problems) => {
    const names = plugins.filter(plugin => plugin.errorForwarding).map(plugin => plugin.name)
    if (names.length > 1) problems.push(`Only one plugin may forward errors, these do: ${names.join(', ')}`)
  },
  reset: () => {
    if (registered) unregisterErrorForwarder(registered)
    registered = null
  },
  register: (plugin) => {
    if (!plugin.errorForwarding) return
    registerErrorForwarder(plugin.name, plugin.errorForwarding.forward)
    registered = plugin.name
  }
  // An untrusted plugin with this part is refused: it needs no capability an untrusted plugin may have.
})

/**
 * A plugin's security alert rule (plan F2; experimental): a burst of one of its own audit actions, such as the
 * refusals it records with `recordPluginRefusal`. Registered as `<plugin>:<name>`, emailed and switched like core's.
 */
export interface PluginAlertRule {
  /** Lowercase letters, digits and hyphens: `webhook-refused`. */
  name: string
  /** The alert's and the email's title, and what makes it fire, in English and Dutch. */
  title: AlertRuleText
  help: AlertRuleText
  /** Fires when `count` entries of `action` (one of the plugin's own, `<plugin>.…`) fall within `windowMinutes`. */
  burst: { action: string, count: number, windowMinutes: number }
}

declare module '../../../kernel/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /** Its security alert rules (plan F2; experimental): bursts of its own audit actions (trusted plugins only). */
    alerts?: { rules: readonly PluginAlertRule[] }
  }
}

const ALERT_NAME = /^[a-z][a-z0-9-]{0,63}$/
const textProblem = (text: unknown) => !text || typeof text !== 'object' || typeof (text as AlertRuleText).en !== 'string' || typeof (text as AlertRuleText).nl !== 'string' || !(text as AlertRuleText).en || !(text as AlertRuleText).nl

/** The rules this feature part registered, so a new load can forget them. */
let alertRules: string[] = []

registerManifestPart({
  key: 'alerts',
  validate: (plugin, problems) => {
    if (plugin.alerts === undefined) return
    const rules = (plugin.alerts as { rules?: unknown } | null)?.rules
    if (!Array.isArray(rules) || !rules.length) {
      problems.push('alerts must be { rules: [...] } with at least one rule')
      return
    }
    const names = new Set<string>()
    for (const rule of rules as Partial<PluginAlertRule>[]) {
      const name = typeof rule?.name === 'string' ? rule.name : ''
      if (!ALERT_NAME.test(name)) problems.push(`alerts: "${String(rule?.name)}" is not a rule name (lowercase letters, digits and hyphens)`)
      if (names.has(name)) problems.push(`alerts: the rule "${name}" is declared twice`)
      names.add(name)
      if (textProblem(rule?.title) || textProblem(rule?.help)) problems.push(`alerts "${name}": title and help each need an English (en) and a Dutch (nl) text`)
      const burst = rule?.burst
      if (!burst || typeof burst.action !== 'string' || !burst.action.startsWith(`${plugin.name}.`)) problems.push(`alerts "${name}": burst.action must be one of the plugin's own audit actions (${plugin.name}.…)`)
      if (!burst || !Number.isSafeInteger(burst.count) || burst.count < 1) problems.push(`alerts "${name}": burst.count is a whole number from 1`)
      if (!burst || !Number.isSafeInteger(burst.windowMinutes) || burst.windowMinutes < 1 || burst.windowMinutes > 1440) problems.push(`alerts "${name}": burst.windowMinutes is a whole number from 1 to 1440`)
    }
  },
  reset: () => {
    for (const name of alertRules) unregisterPluginAlertRule(name)
    alertRules = []
  },
  register: (plugin) => {
    for (const rule of plugin.alerts?.rules ?? []) {
      const name = `${plugin.name}:${rule.name}`
      const { action, count, windowMinutes } = rule.burst
      registerAlertRule({
        name,
        mode: 'checked',
        title: rule.title,
        help: rule.help,
        check: burst(action, { count, windowMs: windowMinutes * 60_000 }, total => `The ${plugin.name} plugin recorded ${total} × ${action} in the last ${windowMinutes} minutes`, 'target')
      })
      alertRules.push(name)
    }
  }
  // An untrusted plugin with this part is refused: it needs no capability an untrusted plugin may have.
})
