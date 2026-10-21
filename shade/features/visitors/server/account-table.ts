import { registerAccountTable } from '../../privacy/server'
import { visitors } from './visitors.sql'

/*
 * Visitors' accounts are people's own accounts (decision 0011): a plugin table referring to one (`visitorReference`)
 * holds that visitor's data, and the plugin loads only when its personal data covers the table. Loaded with every
 * manifest part (exports/manifest-parts.ts), so the check runs wherever plugins load.
 */
registerAccountTable(visitors)
