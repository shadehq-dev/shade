// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { area: 'settings', group: 'people', order: 25, label: 'app.nav.contacts', icon: 'i-lucide-contact-round', to: '/people', requires: 'private.read' }
])
