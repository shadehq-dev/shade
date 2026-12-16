// What waits in the Inbox (AdminInboxSource, apps/admin/app/utils/admin-nav.ts): the AI's changes nobody reviewed yet.
export default defineAdminInbox([
  { id: 'ai-changes', label: 'app.nav.aiChanges', icon: 'i-lucide-sparkles', requires: 'content.read', count: '/api/ai-changes/count', items: '/api/ai-changes/inbox', to: '/ai-changes' }
])
