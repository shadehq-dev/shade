import { moduleData } from '../../../../kernel/data/module-data.ts'

/** The operations module's way to its own rows (decision 0019 point 8.1): `db(ctx)` runs the statements as the module. */
export const { db, own } = moduleData('operations')
