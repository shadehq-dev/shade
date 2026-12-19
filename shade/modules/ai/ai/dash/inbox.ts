// What waits in the Inbox (DashInboxSource, apps/dash/app/utils/admin-nav.ts): the AI's changes nobody reviewed yet.
export default defineDashInbox([
  { id: 'ai-changes', label: 'app.nav.aiChanges', icon: 'i-lucide-sparkles', requires: 'content.read', count: '/api/ai-changes/count', items: '/api/ai-changes/inbox', to: '/ai-changes' }
])
