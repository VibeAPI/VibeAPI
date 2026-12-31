import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { useAgentPresence, useSupport } from './api'
import { Composer } from './Composer'
import { useReadReceipt } from './use-read-receipt'

vi.mock('@/lib/api', () => ({ api: { request: vi.fn() } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (v: string) => v, i18n: { language: 'zhTW' } }),
}))
function Receipt() {
  const marker = useReadReceipt(10, false, 8, 2, 0)
  return <div ref={marker} />
}

beforeEach(() => {
  useAuthStore.getState().auth.setUser({ id: 9, username: 'support', role: 1 })
  vi.mocked(api.request).mockResolvedValue({
    data: { success: true, data: { id: 36 } },
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  useSupport.setState({ drafts: {}, status: 'offline', idle: false })
  useAuthStore.getState().auth.reset()
})
describe('support', () => {
  it('keeps an active agent online across tabs and stops after a peer signs off', () => {
    vi.useFakeTimers()
    const postMessage = vi.fn()
    const channel = Object.assign(new EventTarget(), {
      postMessage,
      close: vi.fn(),
    })
    const fromPeer = (data: unknown) =>
      channel.dispatchEvent(new MessageEvent('message', { data }))
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        constructor() {
          return channel
        }
      }
    )
    const { unmount } = renderHook(() => useAgentPresence(9, true))
    expect(postMessage).toHaveBeenCalledWith('probe')
    useSupport.setState({ status: 'online' })
    const update = postMessage.mock.lastCall?.[0]
    expect(update).toMatchObject({ status: 'online' })
    vi.advanceTimersByTime(600000)
    fromPeer({ ...update, last: Date.now() })
    vi.advanceTimersByTime(15000)
    expect(api.request).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { status: 'online' } })
    )
    vi.advanceTimersByTime(600000)
    expect(api.request).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { status: 'away' } })
    )
    fireEvent.keyDown(window, { key: 'a' })
    expect(api.request).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { status: 'online' } })
    )
    fromPeer({ status: 'offline', last: Date.now(), changed: Date.now() })
    fromPeer(update)
    vi.mocked(api.request).mockClear()
    vi.advanceTimersByTime(30000)
    expect(api.request).not.toHaveBeenCalled()
    expect(useSupport.getState().status).toBe('offline')
    unmount()
    expect(channel.close).toHaveBeenCalledOnce()
  })
  it('only acknowledges a visible message after continuous focus', () => {
    vi.useFakeTimers()
    let intersect: (visible: boolean) => void = () => undefined
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
          intersect = (visible) => cb([{ isIntersecting: visible }])
        }
        observe() {}
        disconnect() {}
      }
    )
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    render(<Receipt />)
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({ data: { action: 'received', value: 8 } })
    )
    intersect(true)
    vi.advanceTimersByTime(600)
    expect(api.request).toHaveBeenCalledTimes(1)
    focus.mockReturnValue(true)
    window.dispatchEvent(new Event('focus'))
    vi.advanceTimersByTime(400)
    intersect(false)
    vi.advanceTimersByTime(600)
    expect(api.request).toHaveBeenCalledTimes(1)
    intersect(true)
    vi.advanceTimersByTime(500)
    expect(api.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: '/api/support/threads/10/action?staff=0',
        data: { action: 'read', value: 8 },
      })
    )
  })
  it('links the selected resource and sends the interface language with a direct ticket', async () => {
    const sent = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Composer
          staff={false}
          reference={{ kind: 'order', value: 'order-42' }}
          onSent={sent}
        />
      </QueryClientProvider>
    )
    const create = screen.getByRole('button', { name: 'New ticket' })
    expect(create).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: '付款問題' },
    })
    fireEvent.click(create)
    await waitFor(() => expect(sent).toHaveBeenCalledWith(36))
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/support/threads?staff=0',
        data: expect.objectContaining({
          body: '付款問題',
          language: 'zhTW',
          direct: true,
          category: 'billing',
          ref_kind: 'order',
          reference: 'order-42',
        }),
      })
    )
  })
  it('keeps internal notes out of the public reply draft', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Composer staff onSent={vi.fn()} />
      </QueryClientProvider>
    )
    const input = screen.getByRole('textbox', { name: 'Message' })
    const note = screen.getByRole('button', { name: 'Internal note' })
    const reply = screen.getByRole('button', { name: 'Reply to customer' })
    expect(reply).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(note)
    expect(note).toHaveAttribute('aria-pressed', 'true')
    expect(reply).toHaveAttribute('aria-pressed', 'false')
    fireEvent.change(input, { target: { value: 'staff-only' } })
    fireEvent.click(reply)
    expect(input).toHaveValue('')
    fireEvent.click(note)
    expect(input).toHaveValue('staff-only')
  })
})
