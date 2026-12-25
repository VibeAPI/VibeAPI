import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { create } from 'zustand'

import { api } from '@/lib/api'
import { getFreshAuthHeaders } from '@/lib/auth-session'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

export type SupportInfo = {
  enabled: boolean
  staff: boolean
  floating: boolean
  ai: boolean
  external_ai?: boolean
  online: number
  unread: number
  waiting: number
  agents: { agent_id: number; load: number }[]
  welcome: Record<string, string>
  replies: Record<string, string>
  translate: boolean
  language: string
}
export type Thread = {
  id: number
  user_id: number
  agent_id: number
  state: string
  title: string
  category: string
  language: string
  ticket: boolean
  priority: number
  reference: string
  ref_kind: string
  modified: number
  waiting_since: number
  ahead: number
  last_customer: number
  last_reply: number
  staff_read: number
  customer_read: number
  staff_received: number
  customer_received: number
  pending_ai: number
  rating: number
}
export type Entry = {
  id: number
  author_id: number
  kind: string
  body: string
  created_at: number
  files?: { id: number; name: string }[]
}
export type Detail = {
  thread: Thread
  messages: Entry[]
  reference?: { model?: string; status: string; created: number }
  history?: Pick<Thread, 'id' | 'state' | 'title'>[]
}
export type Signal = {
  user: number
  thread: number
  event: string
  agent?: number
  data?: string
  pending?: number
}
export type Reference = { kind: string; value: string }
export type Panel = { staff: boolean; id: number; ref?: Reference }
export type Presence = 'online' | 'busy' | 'away' | 'invisible' | 'offline'
export const useSupport = create<{
  panel?: Panel
  status: Presence
  idle?: boolean
  live: boolean
  signal?: Signal
  info?: SupportInfo
  drafts: Record<string, string>
}>(() => ({ status: 'offline', live: false, drafts: {} }))
export const openSupport = (panel?: Panel) => useSupport.setState({ panel })
export function supportPath(id: number, staff: boolean, action = '') {
  return `/threads${id ? `/${id}` : ''}${action}?staff=${staff ? 1 : 0}`
}
export async function request<T>(path: string, method = 'get', data?: unknown) {
  const result = await api.request<{ success: boolean; data: T }>({
    url: `/api/support${path}`,
    method,
    data,
  })
  return requireServerSuccess(result.data).data
}
export const useViewer = () => useAuthStore((s) => s.auth.user?.id ?? 0)
export function useSupportInfo() {
  const uid = useViewer()
  return useQuery({
    queryKey: ['support', uid, 'info'],
    queryFn: () => request<SupportInfo>('/info'),
    enabled: !!uid,
    staleTime: 15000,
    refetchInterval: 30000,
    meta: { errorToast: false },
  })
}
// The server tracks availability per agent, not per browser tab. Share only
// work status and activity timestamps, never customer data or credentials.
export function useAgentPresence(uid: number, enabled: boolean) {
  useEffect(() => {
    if (!uid || !enabled) {
      useSupport.setState({ status: 'offline', idle: false })
      return
    }
    const channel =
      typeof BroadcastChannel === 'undefined'
        ? undefined
        : new BroadcastChannel(`support-presence:${uid}`)
    let last = Date.now(),
      changed = 0,
      synced = false,
      announced = 0
    const beat = () => {
      const { status, idle } = useSupport.getState()
      if (status === 'offline') return
      const away = status === 'online' && Date.now() - last > 600000
      if (away !== idle) useSupport.setState({ idle: away })
      void request('/presence?staff=1', 'put', {
        status: away ? 'away' : status,
      }).catch(() => undefined)
    }
    const announce = () =>
      channel?.postMessage({
        status: useSupport.getState().status,
        changed,
        last,
      })
    const unsubscribe = useSupport.subscribe((state, previous) => {
      if (state.status === previous.status || synced) return
      changed = last = Date.now()
      useSupport.setState({ idle: false })
      announce()
      beat()
    })
    if (channel) {
      channel.addEventListener('message', ({ data }) => {
        if (data === 'probe') {
          if (changed) announce()
          return
        }
        if (
          !data ||
          typeof data.last !== 'number' ||
          typeof data.changed !== 'number' ||
          data.changed < changed ||
          !['online', 'away', 'busy', 'invisible', 'offline'].includes(
            data.status
          )
        ) {
          return
        }
        last = Math.max(last, data.last)
        if (data.changed > changed) {
          changed = data.changed
          synced = true
          useSupport.setState({ status: data.status, idle: false })
          synced = false
        }
        if (useSupport.getState().idle && Date.now() - last <= 600000) beat()
      })
      channel.postMessage('probe')
    }
    const active = () => {
      const { status, idle } = useSupport.getState()
      if (status !== 'online') return
      last = Date.now()
      if (idle) beat()
      if (last - announced < 10000) return
      announced = last
      announce()
    }
    const timer = setInterval(beat, 15000)
    window.addEventListener('pointerdown', active)
    window.addEventListener('keydown', active)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pointerdown', active)
      window.removeEventListener('keydown', active)
      unsubscribe()
      channel?.close()
    }
  }, [uid, enabled])
}

export function useSupportLive(info?: SupportInfo) {
  const uid = useViewer(),
    cache = useQueryClient(),
    { t } = useTranslation()
  useAgentPresence(uid, !!info?.staff && info.enabled)
  useEffect(
    () => () => {
      useSupport.setState({
        status: 'offline',
        idle: false,
        panel: undefined,
        signal: undefined,
        info: undefined,
        drafts: {},
        live: false,
      })
      cache.removeQueries({ queryKey: ['support', uid] })
      cache.removeQueries({ queryKey: ['support-translation', uid] })
    },
    [uid, cache]
  )
  useEffect(() => {
    useSupport.setState({ info })
  }, [info])
  useEffect(() => {
    if (!uid || !info?.enabled) return
    let stopped = false,
      ws: WebSocket | undefined,
      timer: ReturnType<typeof setTimeout>,
      backoff = 1000
    const sync = () =>
      void cache.invalidateQueries({ queryKey: ['support', uid] })
    const retry = () => {
      if (!stopped) {
        useSupport.setState({ live: false })
        timer = setTimeout(connect, backoff)
        backoff = Math.min(30000, backoff * 2)
      }
    }
    const connect = async () => {
      try {
        const headers = await getFreshAuthHeaders()
        if (stopped) return
        const socket = new WebSocket(
          `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/support/live`
        )
        ws = socket
        socket.addEventListener('open', () => {
          if (stopped) {
            socket.close()
            return
          }
          socket.send(headers.Authorization.replace(/^Bearer /, ''))
        })
        socket.addEventListener('close', retry)
        socket.addEventListener('message', ({ data }) => {
          if (stopped) return
          const signal: Signal = JSON.parse(data)
          if (signal.event === 'ready') {
            backoff = 1000
            useSupport.setState({ live: true })
            sync()
            return
          }
          if (signal.event === 'typing' || signal.event === 'delta') {
            useSupport.setState({ signal })
            return
          }
          sync()
          const assigned = signal.event === 'assigned' && signal.agent === uid
          const incoming =
            signal.event === 'message' &&
            (signal.user === uid
              ? signal.data === 'agent'
              : signal.data === 'customer' &&
                (!signal.agent || signal.agent === uid))
          if (!assigned && !incoming) return
          const show = () =>
            openSupport({ id: signal.thread, staff: signal.user !== uid })
          const title =
            signal.user === uid ? t('New reply') : t('New support request')
          if (
            document.hasFocus() &&
            useSupport.getState().panel?.id !== signal.thread &&
            new URLSearchParams(location.search).get('id') !==
              String(signal.thread)
          ) {
            toast(title, {
              id: `support-${signal.thread}`,
              description: `${t('Support ticket')} #${signal.thread}`,
              action: { label: t('View ticket'), onClick: show },
            })
          }
          if (
            !document.hasFocus() &&
            'Notification' in window &&
            Notification.permission === 'granted' &&
            localStorage.getItem(`support-alerts:${uid}`) === 'on'
          ) {
            const n = new Notification(title, {
              body: `${t('Support ticket')} #${signal.thread}`,
              tag: `support-${signal.thread}`,
              silent: localStorage.getItem(`support-sound:${uid}`) === 'off',
            })
            n.addEventListener('click', () => {
              window.focus()
              show()
              n.close()
            })
          }
        })
      } catch {
        retry()
      }
    }
    void connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      ws?.close()
    }
  }, [uid, cache, info?.enabled, info?.staff, t])
}
