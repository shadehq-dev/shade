// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { section: 'inbox', order: 21, label: 'app.nav.aiChanges', icon: 'i-lucide-sparkles', to: '/ai-changes', requires: 'content.read' }
])
