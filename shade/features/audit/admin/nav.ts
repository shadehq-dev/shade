// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'records', order: 20, label: 'app.nav.audit', icon: 'i-lucide-scroll-text', to: '/audit', requires: 'audit.read' }
])
