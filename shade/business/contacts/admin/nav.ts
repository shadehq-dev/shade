// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { section: 'customers', order: 25, label: 'app.nav.contacts', icon: 'i-lucide-contact-round', to: '/contacts', requires: 'private.read', keywords: ['app.search.keywords.contacts'] }
])
