import { createFileRoute, redirect } from '@tanstack/react-router'

import { SupportSettingsPage } from '@/features/support/Settings'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/support-settings/')({
  beforeLoad: () => {
    if (useAuthStore.getState().auth.user?.role !== ROLE.SUPER_ADMIN) {
      throw redirect({ to: '/tickets' })
    }
  },
  component: SupportSettingsPage,
})
