import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { useSupport } from '../api'
import { Composer } from '../Composer'

vi.mock('@/lib/api', () => ({ api: { request: vi.fn() } }))

const queryClient = new QueryClient({
  defaultOptions: { mutations: { retry: false } },
})

beforeEach(() => {
  vi.mocked(api.request).mockReset()
  vi.mocked(api.request).mockResolvedValue({
    data: { success: true, data: { id: 36 } },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  queryClient.clear()
  useSupport.setState(useSupport.getInitialState(), true)
})

function renderComposer(staff = false, direct = true) {
  const onSent = vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <Composer staff={staff} direct={direct} onSent={onSent} />
    </QueryClientProvider>
  )
  return onSent
}

it('submits a ticket without crypto.randomUUID and reuses its nonce on retry', async () => {
  vi.stubGlobal('crypto', {
    getRandomValues: crypto.getRandomValues.bind(crypto),
  })
  vi.mocked(api.request).mockRejectedValueOnce(new Error('Network error'))
  const user = userEvent.setup()
  const onSent = renderComposer()
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
    target: { value: 'Invoice question' },
  })

  await user.click(screen.getByRole('button', { name: 'New ticket' }))
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(api.request).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        nonce: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        ),
      }),
    })
  )
  const originalRequest = vi.mocked(api.request).mock.calls[0][0]

  await user.click(retry)
  await waitFor(() => expect(onSent).toHaveBeenCalledWith(36))
  expect(api.request).toHaveBeenNthCalledWith(2, originalRequest)
})

it('retries a failed new ticket from the floating composer as a ticket', async () => {
  vi.mocked(api.request).mockRejectedValueOnce(new Error('Network error'))
  const user = userEvent.setup()
  const onSent = renderComposer(false, false)
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
    target: { value: 'Invoice question' },
  })

  await user.click(screen.getByRole('button', { name: 'New ticket' }))
  await user.click(await screen.findByRole('button', { name: 'Retry' }))

  await waitFor(() => expect(onSent).toHaveBeenCalledWith(36))
  expect(api.request).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      data: expect.objectContaining({ direct: true }),
    })
  )
  expect(screen.getByRole('button', { name: 'Start chat' })).toBeVisible()
})

it('lets the category controls shrink before wrapping the floating composer actions', () => {
  renderComposer(false, false)
  const category = screen.getByRole('combobox', { name: 'Issue category' })
  const shortAction = screen.getByRole('button', { name: 'New ticket' })

  expect(category).toHaveClass('min-w-0')
  expect(category.parentElement).toHaveClass('flex-[1_1_10rem]')
  expect(shortAction).toHaveClass('max-w-full', 'whitespace-normal')
})

it('opens the category listbox and submits the category selected by keyboard', async () => {
  const user = userEvent.setup()
  renderComposer()
  const category = screen.getByRole('combobox', { name: 'Issue category' })

  category.focus()
  await user.keyboard('{Enter}')
  expect(category).toHaveAttribute('aria-expanded', 'true')
  expect(
    await screen.findByRole('option', { name: 'API issues' })
  ).toHaveAttribute('aria-selected', 'true')
  await user.keyboard('{ArrowDown}{Enter}')
  expect(category).toHaveTextContent('Billing and payments')
  await user.type(
    screen.getByRole('textbox', { name: 'Message' }),
    'Invoice question'
  )
  await user.click(screen.getByRole('button', { name: 'New ticket' }))

  expect(api.request).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ category: 'billing', direct: true }),
    })
  )
})

it('inserts a quick reply and restores the placeholder so the same reply can be reused', async () => {
  const user = userEvent.setup()
  useSupport.setState({
    info: {
      enabled: true,
      staff: true,
      floating: true,
      ai: false,
      online: 1,
      unread: 0,
      waiting: 0,
      agents: [],
      welcome: {},
      translate: false,
      language: 'en',
      replies: { en: 'Thanks for contacting us' },
    },
  })
  renderComposer(true)
  const replies = screen.getByRole('combobox', { name: 'Quick replies' })
  const message = screen.getByRole('textbox', { name: 'Message' })

  await user.click(replies)
  await user.click(
    await screen.findByRole('option', { name: 'Thanks for contacting us' })
  )
  expect(message).toHaveValue('Thanks for contacting us')
  expect(replies).toHaveTextContent('Quick replies')
  expect(replies).toHaveAttribute('aria-expanded', 'false')

  await user.clear(message)
  await user.click(replies)
  await user.click(
    await screen.findByRole('option', { name: 'Thanks for contacting us' })
  )
  expect(message).toHaveValue('Thanks for contacting us')
})

it.each(['metaKey', 'ctrlKey'] as const)(
  'submits a direct ticket and cancels the default Enter action with %s',
  async (modifier) => {
    const onSent = renderComposer()
    const message = screen.getByRole('textbox', { name: 'Message' })
    fireEvent.change(message, { target: { value: 'Payment issue' } })
    const enter = createEvent.keyDown(message, {
      key: 'Enter',
      [modifier]: true,
    })

    fireEvent(message, enter)

    expect(enter.defaultPrevented).toBe(true)
    await waitFor(() => expect(onSent).toHaveBeenCalledOnce())
  }
)

it('keeps the default Enter action and does not submit during IME composition', () => {
  const onSent = renderComposer()
  const message = screen.getByRole('textbox', { name: 'Message' })
  fireEvent.change(message, { target: { value: '付款問題' } })
  const enter = createEvent.keyDown(message, {
    key: 'Enter',
    ctrlKey: true,
    isComposing: true,
  })

  fireEvent(message, enter)

  expect(enter.defaultPrevented).toBe(false)
  expect(api.request).not.toHaveBeenCalled()
  expect(onSent).not.toHaveBeenCalled()
})
