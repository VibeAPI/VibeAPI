import { ReactQueryDevtools } from '@tanstack/react-query-devtools/production'
import { TanStackRouterDevtoolsInProd } from '@tanstack/react-router-devtools'

import { useAuthStore } from '@/stores/auth-store'

export default function DebugDevTools() {
  const authenticated = useAuthStore((state) => Boolean(state.auth.user))

  if (!authenticated) return null

  return (
    <>
      <ReactQueryDevtools buttonPosition='bottom-left' />
      <TanStackRouterDevtoolsInProd position='top-right' />
    </>
  )
}
