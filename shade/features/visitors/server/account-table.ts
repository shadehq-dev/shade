import { registerAccountTable } from '../../privacy/server'
import { visitors } from './visitors.sql'

/*
 * Visitors' accounts are people's own accounts (decision 0053): a plugin table referring to one (`visitorReference`)
 * holds that visitor's data, and the plugin loads only when its personal data covers the table. Loaded with every
 * plugin slot (exports/plugin-slots.ts), so the check runs wherever plugins load.
 */
registerAccountTable(visitors)
