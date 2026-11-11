// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  // A tab of Reviews (navigation rework N1: the same queue), not a sidebar entry of its own; found by search.
  { area: 'work', group: 'inbox', order: 21, label: 'app.nav.aiChanges', icon: 'i-lucide-sparkles', to: '/ai-changes', requires: 'content.read', inSidebar: false }
])
