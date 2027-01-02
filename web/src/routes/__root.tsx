/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import {
  createRootRouteWithContext,
  Outlet,
  redirect,
  useNavigate,
} from '@tanstack/react-router'
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools'
import { lazy, Suspense, useEffect } from 'react'

import { NavigationProgress } from '@/components/navigation-progress'
import { Toaster } from '@/components/ui/sonner'
import { ThemeCustomizationProvider } from '@/context/theme-customization-provider'
import {
  captureAffiliateCodeFromSearch,
  captureSignupAttribution,
  consumeStagedInitialDocumentEntry,
  formatHashSuffix,
  hasCapturedInitialDocumentEntry,
  isOAuthCallbackPath,
  markDocumentReferrerConsumed,
  markInitialDocumentEntryCaptured,
  sameNormalizedPath,
  stageInitialDocumentEntry,
} from '@/features/auth/lib/storage'
import { GeneralError } from '@/features/errors/general-error'
import { NotFoundError } from '@/features/errors/not-found-error'
import { getSetupStatus } from '@/features/setup/api'
import { useSystemConfig } from '@/hooks/use-system-config'
import {
  bootstrapAuthentication,
  clearAuthenticatedClientState,
  clearAuthentication,
} from '@/lib/auth-session'
import { subscribeAuthSessionEvents } from '@/lib/auth-session-sync'
import { resolveLegacyRoute } from '@/lib/legacy-route'
import { useAuthStore } from '@/stores/auth-store'

const DebugDevTools = import.meta.env.VIBEAPI_DEBUG_BUILD
  ? lazy(() => import('@/components/debug-devtools'))
  : null

function RootComponent() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  // Load system configuration (logo, system name, etc.) from backend
  useSystemConfig({ autoLoad: true })

  useEffect(() => {
    const pathname = window.location.pathname
    if (useAuthStore.getState().auth.user || isOAuthCallbackPath(pathname)) {
      markDocumentReferrerConsumed()
      return
    }
    if (!hasCapturedInitialDocumentEntry()) {
      markInitialDocumentEntryCaptured()
      captureAffiliateCodeFromSearch()
      captureSignupAttribution()
    }
  }, [])

  useEffect(
    () =>
      useAuthStore.subscribe((state, previousState) => {
        const sid = state.auth.session?.sid
        const previousSID = previousState.auth.session?.sid
        if (sid !== previousSID) {
          queryClient.clear()
        }
      }),
    [queryClient]
  )

  useEffect(
    () =>
      subscribeAuthSessionEvents((event) => {
        const currentSID = useAuthStore.getState().auth.session?.sid

        if (event.kind === 'authenticated') {
          if (event.sid === currentSID) return
          if (currentSID) {
            clearAuthentication(false)
          }
          window.location.reload()
          return
        }

        if (currentSID && event.sid === currentSID) {
          clearAuthenticatedClientState(queryClient, false)
          void navigate({ to: '/sign-in', replace: true })
        }
      }),
    [navigate, queryClient]
  )

  return (
    <ThemeCustomizationProvider>
      <NavigationProgress />
      <Outlet />
      <Toaster closeButton duration={5000} position='top-center' richColors />
      {import.meta.env.MODE === 'development' && (
        <>
          <ReactQueryDevtools buttonPosition='bottom-left' />
          <TanStackRouterDevtools position='bottom-right' />
        </>
      )}
      {DebugDevTools && (
        <Suspense fallback={null}>
          <DebugDevTools />
        </Suspense>
      )}
    </ThemeCustomizationProvider>
  )
}

// 同一页面会话内避免重复检查；刷新后重新校验当前服务实例。
let setupStatusChecked = false

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient
}>()({
  // 应用初始化与路由解析前统一校验会话
  beforeLoad: async ({ location, preload }) => {
    // Snapshot the raw landing location before legacy or child route guards strip/re-serialize
    // query parameters (e.g., /login, /console, /register, /dashboard/, /pricing/<utf8>, or
    // disabled public modules redirecting to '/').
    const rawMatchesWindow =
      typeof window !== 'undefined' &&
      sameNormalizedPath(window.location.pathname, location.pathname)
    const initialRawSearch =
      rawMatchesWindow && window.location.search
        ? window.location.search
        : location.searchStr
    const initialPathname = location?.pathname || ''
    const initialOrigin =
      typeof window !== 'undefined' ? window.location.origin : ''
    const initialReferrer =
      typeof document !== 'undefined' ? document.referrer : ''
    const initialRawHref = rawMatchesWindow
      ? `${window.location.pathname}${initialRawSearch}${window.location.hash}`
      : `${location.pathname}${initialRawSearch}${formatHashSuffix(location.hash)}`

    if (!preload && typeof window !== 'undefined') {
      stageInitialDocumentEntry(
        initialPathname,
        initialRawSearch,
        initialOrigin,
        initialReferrer
      )
    }

    const legacyTarget = resolveLegacyRoute(initialRawHref)
    if (legacyTarget) {
      throw redirect({ href: legacyTarget, replace: true })
    }

    const pathname = initialPathname
    const needsSetupCheck =
      !setupStatusChecked && !pathname.startsWith('/setup')
    const authBootstrap = bootstrapAuthentication()

    // 只检查 setup 状态（如果需要）
    if (needsSetupCheck) {
      const [status] = await Promise.all([
        getSetupStatus().catch((error) => {
          if (import.meta.env.DEV) {
            // eslint-disable-next-line no-console
            console.warn('[root.beforeLoad] setup status check failed', error)
          }
          return null
        }),
        authBootstrap,
      ])

      if (status?.success && status.data) {
        if (!status.data.status) {
          throw redirect({ to: '/setup' })
        }
        setupStatusChecked = true
      }
    } else {
      await authBootstrap
    }

    if (
      !preload &&
      typeof window !== 'undefined' &&
      !hasCapturedInitialDocumentEntry()
    ) {
      const staged = consumeStagedInitialDocumentEntry() ?? {
        pathname: initialPathname,
        search: initialRawSearch,
        origin: initialOrigin,
        referrer: initialReferrer,
      }
      markInitialDocumentEntryCaptured()
      if (
        useAuthStore.getState().auth.user ||
        isOAuthCallbackPath(staged.pathname) ||
        isOAuthCallbackPath(initialPathname)
      ) {
        markDocumentReferrerConsumed()
      } else {
        captureAffiliateCodeFromSearch(
          staged.search,
          staged.origin,
          staged.pathname,
          undefined,
          true
        )
        captureSignupAttribution(
          staged.search,
          staged.referrer,
          staged.origin,
          staged.pathname
        )
      }
    }
  },
  component: RootComponent,
  notFoundComponent: NotFoundError,
  errorComponent: GeneralError,
})
