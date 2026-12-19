// Its entries in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { section: 'content', order: 21, label: 'app.nav.aiChanges', icon: 'i-lucide-sparkles', to: '/ai-changes', requires: 'content.read' }
])
