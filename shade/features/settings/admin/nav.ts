// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { settings: 'site', order: 10, label: 'app.nav.general', icon: 'i-lucide-settings', to: '/settings', requires: 'settings.read', shortcut: 'g-s' }
])
