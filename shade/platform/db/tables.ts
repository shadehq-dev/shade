// Every feature's Drizzle tables, re-exported so `createDb` sees them all (drizzle-kit globs the *.sql.ts files).
export * from '../../features/audit/server/audit.sql'
export * from '../../features/entries/server/collection-columns.sql'
export * from '../../features/entries/server/collections.generated.sql'
export * from '../../features/media/server/media.sql'
export * from '../../features/publishing/server/deploys.sql'
export * from '../../features/settings/server/settings.sql'
export * from '../../features/users/server/users.sql'
export * from '../protection/protection.sql'
