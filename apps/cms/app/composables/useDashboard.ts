import { createSharedComposable } from '@vueuse/core'

const _useDashboard = () => {
  const router = useRouter()

  // Keyboard shortcuts: `g` then a letter jumps to a section.
  defineShortcuts({
    'g-h': () => router.push('/'),
    'g-p': () => router.push('/pages'),
    'g-m': () => router.push('/media'),
    'g-t': () => router.push('/theme'),
    'g-u': () => router.push('/users'),
    'g-s': () => router.push('/settings')
  })

  return {}
}

export const useDashboard = createSharedComposable(_useDashboard)
