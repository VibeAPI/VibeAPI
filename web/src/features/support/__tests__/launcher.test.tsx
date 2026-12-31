import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { statusQueryOptions } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { openSupport, type SupportInfo } from '../api'
import { SupportLauncher } from '../Launcher'
import '../PanelContent'

vi.mock('@/lib/api', () => ({ api: { request: vi.fn() } }))
vi.mock('@/lib/auth-session', () => ({
  getFreshAuthHeaders: vi.fn().mockRejectedValue(new Error('Offline')),
}))

beforeEach(() => {
  vi.mocked(api.request).mockResolvedValue({
    data: { success: true, data: [] },
  })
})

const info: SupportInfo = {
  enabled: true,
  staff: true,
  floating: true,
  ai: false,
  online: 1,
  unread: 0,
  waiting: 0,
  agents: [],
  welcome: {},
  replies: {},
  translate: false,
  language: 'en',
}

async function renderLauncher(staff: boolean, width: number) {
  vi.stubGlobal('innerWidth', width)
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    query === '(max-width: 640px)' && width <= 640
      ? { ...matchMedia(query), matches: true }
      : matchMedia(query)
  )
  useAuthStore.getState().auth.setUser({ id: 9, username: 'support', role: 1 })
  const cache = new QueryClient()
  cache.setQueryData(statusQueryOptions.queryKey, {})
  cache.setQueryData(['support', 9, 'info'], info)
  cache.setQueryData(
    ['support', 9, `/threads?staff=${staff ? 1 : 0}&scope=&q=&state=&offset=0`],
    []
  )
  openSupport({ staff, id: 0 })

  const router = createRouter({
    history: createMemoryHistory(),
    routeTree: createRootRoute({ component: SupportLauncher }),
  })
  await router.load()
  render(
    <QueryClientProvider client={cache}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return cache
}

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  useAuthStore.getState().auth.reset()
  vi.unstubAllGlobals()
})

it('aligns the window actions beside the heading and omits the open-page action from the collapsed pill', async () => {
  const user = userEvent.setup()
  const cache = await renderLauncher(false, 1024)
  const panel = await screen.findByRole('complementary', {
    name: 'Online support',
  })
  const category = await within(panel).findByRole('combobox', {
    name: 'Issue category',
  })
  await user.click(category)
  await user.click(await screen.findByRole('option', { name: 'Tasks' }))
  expect(category).toHaveTextContent('Tasks')
  const heading = within(panel).getByRole('heading', { name: 'Online support' })
  const view = within(panel).getByRole('button', { name: 'View ticket' })
  const collapse = within(panel).getByRole('button', { name: 'Collapse panel' })
  const close = within(panel).getByRole('button', { name: 'Close panel' })
  expect(heading).not.toContainElement(view)
  expect(view.parentElement).toBe(collapse.parentElement)
  expect(view.parentElement).toBe(close.parentElement)
  expect(view.parentElement).toHaveClass('items-center')
  expect(view).toHaveClass('size-6')
  expect(collapse).toHaveClass('size-6')
  expect(close).toHaveClass('size-6')

  await user.click(collapse)

  const expand = screen.getByRole('button', { name: 'Expand panel' })
  expect(expand).toHaveTextContent('Online support')
  expect(expand.querySelector('button')).toBeNull()
  expect(
    screen.queryByRole('button', { name: 'Close panel' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'View ticket' })
  ).not.toBeInTheDocument()
  await user.click(expand)
  expect(
    screen.getByRole('complementary', { name: 'Online support' })
  ).toBeVisible()
  cleanup()
  cache.clear()
})

it.each([
  {
    staff: true,
    width: 1024,
    title: 'Support inbox',
    field: 'Status',
    option: 'Resolved',
  },
  {
    staff: false,
    width: 390,
    title: 'Online support',
    field: 'Issue category',
    option: 'Tasks',
  },
])(
  'keeps $field options interactive within the $title sheet at $width px',
  async (scenario) => {
    const user = userEvent.setup()
    const cache = await renderLauncher(scenario.staff, scenario.width)
    const dialog = await screen.findByRole('dialog', { name: scenario.title })
    const view = within(dialog).getByRole('button', { name: 'View ticket' })
    const close = within(dialog).getByRole('button', { name: 'Close panel' })
    expect(view.parentElement).toBe(close.parentElement)
    expect(view.parentElement).toHaveClass('items-center')
    expect(
      within(dialog).getByRole('heading', { name: scenario.title })
    ).not.toContainElement(view)

    const trigger = await within(dialog).findByRole('combobox', {
      name: scenario.field,
    })
    await user.click(trigger)
    await user.click(
      await within(dialog).findByRole('option', { name: scenario.option })
    )

    expect(trigger).toHaveTextContent(scenario.option)
    expect(dialog).toBeVisible()
    await user.click(close)
    expect(
      screen.queryByRole('dialog', { name: scenario.title })
    ).not.toBeInTheDocument()
    cache.clear()
  }
)
