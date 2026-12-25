import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { Inbox } from '@/features/support/Inbox'

export const Route = createFileRoute('/_authenticated/tickets/')({
  validateSearch: z.object({
    id: z.coerce.number().int().positive().optional(),
  }),
  component: Page,
})
function Page() {
  const { id } = Route.useSearch(),
    navigate = Route.useNavigate()
  return (
    <Inbox
      staff={false}
      id={id ?? 0}
      select={(next) => void navigate({ search: { id: next || undefined } })}
    />
  )
}
