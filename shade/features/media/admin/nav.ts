// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { section: 'content', order: 20, label: 'app.nav.media', icon: 'i-lucide-image', to: '/media', requires: 'media.read', shortcut: 'g-m', keywords: ['app.search.keywords.media'] }
])
