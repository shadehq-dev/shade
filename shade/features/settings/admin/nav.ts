// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { section: 'admin', order: 120, label: 'app.nav.settings', icon: 'i-lucide-settings', to: '/settings', requires: 'settings.read', shortcut: 'g-s' }
])
