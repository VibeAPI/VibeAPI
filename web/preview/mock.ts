import type { MockAdapter } from '@ordoeden/preview-kit/mock'
import axios from 'axios'

import type {
  Detail,
  Entry,
  Presence,
  Signal,
  Thread,
} from '../src/features/support/api'
import type { AuthBundle } from '../src/stores/auth-store'
import {
  CUSTOMER_ID,
  STAFF_ID,
  initialSettings,
  newThread,
  previewStatus,
  previewUser,
  seedSupport,
  type PreviewRole,
} from './fixtures'

const roleKey = 'vibeapi.preview.role'
const initialDelay = 250
const apiPath = /^\/(?:api|v1|mj|pg)(?:\/|$)/
const supportPath = '/api/support'
const now = () => Math.floor(Date.now() / 1000)
const ok = (data: unknown) =>
  Response.json({ success: true, data, message: '' })
const error = (status: number, message: string) =>
  Response.json({ success: false, message }, { status })

export interface PreviewMock extends MockAdapter {
  role: PreviewRole
  setRole(role: PreviewRole): void
}

function authBundle(role: PreviewRole): AuthBundle {
  const time = now()
  return {
    user: previewUser(role),
    access_token: `vibeapi-preview-${role}`,
    token_type: 'Bearer',
    access_expires_at: time + 3600,
    session: {
      sid: `preview-${role}`,
      current: true,
      login_method: 'password',
      ip: '127.0.0.1',
      user_agent: 'VibeAPI Preview',
      created_at: time,
      last_active_at: time,
      expires_at: time + 3600,
    },
  }
}

type IncomingMessage = {
  nonce?: string
  body?: string
  note?: boolean
  direct?: boolean
  category?: string
  language?: string
  ref_kind?: string
  reference?: string
}

async function readMessage(request: Request) {
  if (request.headers.get('content-type')?.startsWith('multipart/form-data')) {
    const form = await request.formData()
    const fields = JSON.parse(
      String(form.get('message') ?? '{}')
    ) as IncomingMessage
    return {
      fields,
      uploads: form.getAll('files').filter((file) => file instanceof File),
    }
  }
  return { fields: (await request.json()) as IncomingMessage, uploads: [] }
}

function handoff(thread: Thread, state: 'queued' | 'open') {
  thread.state = state
  thread.ticket = true
  thread.agent_id = 0
  thread.pending_ai = 0
  thread.waiting_since = state === 'queued' ? now() : 0
  thread.ahead = 0
}

function changeThread(
  thread: Thread,
  staff: boolean,
  uid: number,
  action: string,
  value: number
) {
  const owner = staff && thread.agent_id === uid
  const done = ['closed', 'resolved'].includes(thread.state)
  const queued = ['queued', 'offered'].includes(thread.state)
  switch (action) {
    case 'handoff':
    case 'leave':
      if (staff || !(thread.state === 'ai' || (action === 'leave' && queued))) {
        return false
      }
      handoff(thread, action === 'leave' ? 'open' : 'queued')
      break
    case 'take':
      if (
        !staff ||
        done ||
        (thread.agent_id !== 0 && !(owner && thread.state === 'offered'))
      ) {
        return false
      }
      Object.assign(thread, {
        agent_id: uid,
        ticket: true,
        state: 'active',
        pending_ai: 0,
        waiting_since: 0,
        ahead: 0,
      })
      break
    case 'transfer':
      if (!owner || done || value !== 102) return false
      Object.assign(thread, {
        agent_id: value,
        state: 'offered',
        waiting_since: now(),
      })
      break
    case 'priority':
      if (
        !staff ||
        done ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > 3
      ) {
        return false
      }
      thread.priority = value
      break
    case 'waiting':
      if (!owner || thread.state !== 'active') return false
      thread.state = 'waiting'
      break
    case 'resolve':
      if (done || (staff && !owner)) return false
      Object.assign(thread, {
        state: 'resolved',
        waiting_since: 0,
        ahead: 0,
        pending_ai: 0,
      })
      break
    case 'reopen':
      if (thread.state !== 'resolved') return false
      handoff(thread, 'open')
      break
    case 'cancel':
      if (staff || !queued) return false
      Object.assign(thread, {
        state: 'closed',
        agent_id: 0,
        waiting_since: 0,
        ahead: 0,
      })
      break
    case 'close':
      if (thread.state !== 'resolved') return false
      thread.state = 'closed'
      break
    case 'rate':
      if (
        staff ||
        !done ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 5
      ) {
        return false
      }
      thread.rating = value
      break
    default:
      return false
  }
  return true
}

function appendMessage(detail: Detail, entry: Entry) {
  const { thread, messages } = detail
  messages.unshift(entry)
  thread.modified = entry.created_at
  if (entry.kind === 'customer') thread.last_customer = entry.id
  if (entry.kind === 'agent' || entry.kind === 'ai') {
    thread.last_reply = entry.id
  }
}

function previewTranslation(text: string, language: string) {
  if (language.startsWith('zh')) {
    const translations: Record<string, string> = {
      'We receive HTTP 429 on long-running streaming requests. Attached is a redacted request log.':
        '长时间运行的流式请求会收到 HTTP 429。附件是已脱敏的请求日志。',
      'The request was rate limited. Check the Retry-After header before retrying.':
        '请求触发了限流。重试前请检查 Retry-After 响应头。',
    }
    return translations[text] ?? `[预览译文] ${text}`
  }
  return `[Preview translation · ${language}] ${text}`
}

export function installMock(): PreviewMock {
  const role =
    sessionStorage.getItem(roleKey) === 'customer' ? 'customer' : 'staff'
  const uid = role === 'staff' ? STAFF_ID : CUSTOMER_ID
  const { threads, files } = seedSupport()
  const sent = new Map<string, number>()
  let settings = structuredClone(initialSettings)
  let latency = initialDelay
  let failed = false
  let presence: Presence = 'online'
  let nextThreadId = 1049
  let nextEntryId = 20000
  let nextFileId = 2

  function supportInfo() {
    const rows = Array.from(threads.values(), (detail) => detail.thread)
    const agents = [{ agent_id: 102, load: 1 }]
    if (presence === 'online') {
      agents.push({
        agent_id: STAFF_ID,
        load: rows.filter(
          (thread) =>
            thread.agent_id === STAFF_ID &&
            ['active', 'offered'].includes(thread.state)
        ).length,
      })
    }
    const staff = role === 'staff'
    return {
      enabled: settings.enabled,
      floating: settings.floating,
      staff,
      ai: settings.mode !== 'manual',
      external_ai: settings.mode !== 'manual' || settings.translate,
      translate: settings.translate,
      language:
        settings.agent_language === 'zhCN' ? 'zh' : settings.agent_language,
      welcome: settings.welcome,
      replies: staff ? settings.replies : {},
      agents: staff && settings.enabled ? agents : [],
      online: settings.enabled ? agents.length : 0,
      unread: settings.enabled
        ? rows.filter(
            (thread) =>
              thread.user_id === uid && thread.last_reply > thread.customer_read
          ).length
        : 0,
      waiting:
        staff && settings.enabled
          ? rows.filter(
              (thread) =>
                thread.ticket &&
                (!thread.agent_id || thread.agent_id === uid) &&
                !['closed', 'resolved'].includes(thread.state) &&
                (thread.last_customer > thread.staff_read ||
                  ['open', 'queued', 'offered'].includes(thread.state))
            ).length
          : 0,
    }
  }

  const live = installSupportSocket(() => `vibeapi-preview-${role}`)

  function signal(thread: Thread, event: string, data?: string) {
    live({
      user: thread.user_id,
      thread: thread.id,
      agent: thread.agent_id,
      event,
      data,
    })
  }

  async function send(request: Request, staff: boolean, detail?: Detail) {
    const { fields, uploads } = await readMessage(request)
    const body = fields.body?.trim() ?? ''
    let kind = 'customer'
    if (staff) kind = fields.note ? 'note' : 'agent'
    const dedup =
      fields.nonce && `${detail?.thread.id ?? 0}:${kind}:${fields.nonce}`
    const previous = dedup && sent.get(dedup)
    if (previous) return ok({ id: previous })
    if ((!body && uploads.length === 0) || (fields.note && !staff)) {
      return error(400, 'Invalid support message')
    }
    const time = now()
    if (!detail) {
      if (staff) return error(400, 'Start the conversation as a customer')
      const thread = Object.assign(newThread(nextThreadId++, uid, time), {
        title: [...body].slice(0, 90).join('') || uploads[0].name,
        category: fields.category || 'other',
        language: fields.language || 'en',
        reference: fields.reference || '',
        ref_kind: fields.ref_kind || '',
      })
      if (fields.direct) {
        handoff(thread, 'open')
      } else if (
        settings.mode !== 'ai' ||
        uploads.length ||
        ['billing', 'account'].includes(thread.category)
      ) {
        handoff(thread, 'queued')
      }
      detail = { thread, messages: [] }
      threads.set(thread.id, detail)
    }
    const { thread } = detail
    if (['closed', 'resolved'].includes(thread.state)) {
      return error(409, 'Ticket is closed')
    }
    if (
      kind === 'agent' &&
      (thread.agent_id !== uid || !['active', 'waiting'].includes(thread.state))
    ) {
      return error(409, 'Take this ticket before replying')
    }
    const attachments = uploads.map((file) => {
      const id = nextFileId++
      files.set(id, file)
      return { id, name: file.name }
    })
    appendMessage(detail, {
      id: nextEntryId++,
      author_id: uid,
      body,
      kind,
      created_at: time,
      files: attachments.length ? attachments : undefined,
    })
    if (dedup) sent.set(dedup, thread.id)
    if (kind !== 'note' && thread.state === 'waiting') thread.state = 'active'
    if (kind === 'customer' && thread.state === 'ai' && uploads.length) {
      handoff(thread, 'queued')
    }
    if (kind === 'customer' && thread.state === 'ai') {
      appendMessage(detail, {
        id: nextEntryId++,
        author_id: 0,
        kind: 'ai',
        created_at: time,
        body:
          thread.language === 'zh'
            ? '已收到您的问题。请补充请求编号和问题发生时间，或选择转接客服。'
            : 'Thanks for the details. Please share the request ID and timestamp, or ask for an agent.',
      })
    }
    signal(thread, kind === 'note' ? 'internal' : 'message', kind)
    return ok({ id: thread.id })
  }

  async function support(request: Request, url: URL): Promise<Response> {
    const path = url.pathname.slice(supportPath.length)
    const method = request.method
    const staff = url.searchParams.get('staff') === '1'
    if (path === '/info' && method === 'GET') return ok(supportInfo())
    if (path === '/settings' || path.startsWith('/settings/')) {
      if (role !== 'staff') {
        return error(403, 'Support settings require a super administrator')
      }
      if (path === '/settings/ai' || path === '/settings/notify') {
        if (method === 'POST') return ok(true)
      }
      if (path === '/settings' && method === 'DELETE') {
        settings = structuredClone(initialSettings)
        live({ event: 'changed', thread: 0, user: uid })
        return ok(settings)
      }
      if (path === '/settings' && method === 'PUT') {
        const { clear, ...values } = (await request.json()) as Partial<
          typeof initialSettings
        > & { clear?: boolean }
        const hidden = {
          api_key: '',
          webhook: '',
          signing_secret: '',
          feishu: '',
        }
        for (const key of Object.keys(hidden) as (keyof typeof hidden)[]) {
          if (!values[key]) delete values[key]
        }
        settings = { ...settings, ...values, ...(clear ? hidden : {}) }
        live({ event: 'changed', thread: 0, user: uid })
      }
      if (path === '/settings' && ['GET', 'PUT'].includes(method)) {
        return ok({
          ...settings,
          api_key: '',
          webhook: '',
          signing_secret: '',
          feishu: '',
        })
      }
    }
    if (!settings.enabled) return error(403, 'Support is disabled')
    if (staff && role !== 'staff') {
      return error(403, 'Support staff access required')
    }
    if (path === '/presence' && method === 'PUT') {
      if (role !== 'staff') return error(403, 'Support staff access required')
      const { status } = (await request.json()) as { status: Presence }
      if (
        !['online', 'busy', 'away', 'invisible', 'offline'].includes(status)
      ) {
        return error(400, 'Invalid presence')
      }
      const changed = presence !== status
      presence = status
      if (changed) live({ event: 'changed', thread: 0, user: uid })
      return ok(true)
    }
    if (path === '/threads' && method === 'POST') return send(request, staff)
    if (path === '/threads' && method === 'GET') {
      const { searchParams } = url
      const scope = searchParams.get('scope')
      const state = searchParams.get('state')
      const query = searchParams.get('q')?.trim().toLowerCase() ?? ''
      const offset = Math.max(0, Number(searchParams.get('offset')) || 0)
      const rows = Array.from(threads.values(), (detail) => detail.thread)
        .filter((thread) => staff || thread.user_id === uid)
        .filter((thread) => !state || thread.state === state)
        .filter(
          (thread) =>
            !query ||
            String(thread.id) === query.replace(/^#/, '') ||
            thread.title.toLowerCase().includes(query)
        )
        .filter((thread) => {
          if (!staff || scope === 'all') return true
          if (scope === 'ai') return thread.state === 'ai'
          if (scope === 'mine') return thread.ticket && thread.agent_id === uid
          if (scope === 'queue') {
            return (
              thread.ticket &&
              ['open', 'queued', 'offered'].includes(thread.state)
            )
          }
          return thread.ticket
        })
        .sort((a, b) => b.modified - a.modified || b.id - a.id)
      return ok(rows.slice(offset, offset + 50))
    }

    const match =
      /^\/threads\/(\d+)(?:\/(messages|action|translate|files\/(\d+)))?$/.exec(
        path
      )
    if (!match) {
      return error(
        404,
        `Preview support endpoint unavailable: ${method} ${path}`
      )
    }
    const detail = threads.get(Number(match[1]))
    if (!detail || (!staff && detail.thread.user_id !== uid)) {
      return error(404, 'Ticket not found')
    }
    const { thread } = detail
    const actionPath = match[2]
    const visible = detail.messages.filter(
      (entry) => staff || !['note', 'audit', 'summary'].includes(entry.kind)
    )
    if (!actionPath && method === 'GET') {
      const before = Number(url.searchParams.get('before'))
      return ok({
        thread,
        messages: visible
          .filter((entry) => !before || entry.id < before)
          .slice(0, 60),
        reference: staff && !before ? detail.reference : undefined,
        history:
          staff && !before
            ? Array.from(threads.values(), (item) => item.thread)
                .filter(
                  (item) =>
                    item.user_id === thread.user_id &&
                    item.id !== thread.id &&
                    item.ticket
                )
                .sort((a, b) => b.modified - a.modified || b.id - a.id)
                .slice(0, 5)
                .map(({ id, state, title }) => ({ id, state, title }))
            : undefined,
      })
    }
    if (actionPath === 'messages' && method === 'POST') {
      return send(request, staff, detail)
    }
    if (actionPath === 'translate' && method === 'POST') {
      if (!staff || !settings.translate) {
        return error(403, 'Translation unavailable')
      }
      const { text, to_customer } = (await request.json()) as {
        text?: string
        to_customer?: boolean
      }
      if (!text || text.length > 24000) {
        return error(400, 'Invalid translation text')
      }
      return ok(
        previewTranslation(
          text,
          to_customer ? thread.language : settings.agent_language
        )
      )
    }
    if (actionPath === 'action' && method === 'POST') {
      const { action, value = 0 } = (await request.json()) as {
        action: string
        value?: number
      }
      if (action === 'typing') {
        if (staff && thread.agent_id !== uid) {
          return error(403, 'Ticket is assigned to another agent')
        }
        signal(thread, 'typing', staff ? 'agent' : 'customer')
        return ok(true)
      }
      if (action === 'read' || action === 'received') {
        const last = staff ? thread.last_customer : thread.last_reply
        if (!last || value !== last || (staff && thread.agent_id !== uid)) {
          return error(409, 'Invalid receipt')
        }
        if (staff) {
          thread.staff_received = Math.max(value, thread.staff_received)
          if (action === 'read') {
            thread.staff_read = Math.max(value, thread.staff_read)
          }
        } else {
          thread.customer_received = Math.max(value, thread.customer_received)
          if (action === 'read') {
            thread.customer_read = Math.max(value, thread.customer_read)
          }
        }
      } else {
        if (!changeThread(thread, staff, uid, action, value)) {
          return error(409, 'Action unavailable for this ticket')
        }
        if (!['priority', 'rate'].includes(action)) {
          appendMessage(detail, {
            id: nextEntryId++,
            author_id: uid,
            kind: 'event',
            body: thread.state,
            created_at: now(),
          })
        }
      }
      signal(thread, action === 'transfer' ? 'assigned' : 'changed')
      return ok(thread)
    }
    if (match[3] && method === 'GET') {
      const id = Number(match[3])
      const file = visible
        .flatMap((entry) => entry.files ?? [])
        .find((item) => item.id === id)
      const blob = file && files.get(id)
      if (!blob) return error(404, 'Attachment not found')
      return new Response(blob, {
        headers: { 'Content-Type': blob.type || 'application/octet-stream' },
      })
    }
    return error(405, 'Preview support method unavailable')
  }

  const nativeFetch = window.fetch.bind(window)
  const mockFetch: typeof fetch = async (input, init) => {
    const url = new URL(
      input instanceof Request ? input.url : input.toString(),
      location.href
    )
    if (url.origin !== location.origin || !apiPath.test(url.pathname)) {
      return nativeFetch(input, init)
    }
    const request = new Request(input instanceof Request ? input : url, init)
    await waitForResponse(latency, request.signal)
    if (failed) return error(503, 'Preview mock unavailable (503)')
    if (url.pathname.startsWith(`${supportPath}/`)) return support(request, url)
    switch (`${request.method} ${url.pathname}`) {
      case 'POST /api/user/auth/refresh':
        return ok(authBundle(role))
      case 'GET /api/user/self':
        return ok(previewUser(role))
      case 'GET /api/status':
        return ok(previewStatus)
      case 'GET /api/setup':
        return ok({ status: true, root_init: true, database_type: 'sqlite' })
      case 'GET /api/home_page_content':
      case 'GET /api/notice':
        return ok('')
      default:
        return error(
          404,
          `Preview endpoint unavailable: ${request.method} ${url.pathname}`
        )
    }
  }
  window.fetch = mockFetch
  // Set the default before main.tsx creates either Axios instance, including
  // auth-session's private client. The fetch adapter retains Axios cancellation
  // and response handling and sends its requests through the same mock.
  axios.defaults.adapter = 'fetch'
  axios.defaults.env = { ...axios.defaults.env, fetch: mockFetch }

  // The public boot uses this hint to request its mock auth bundle on '/'.
  document.cookie = 'new_api_has_session=1; Path=/; SameSite=Strict'

  return {
    role,
    initialDelay,
    delay: (ms) => {
      latency = ms
    },
    fail: (enabled) => {
      failed = enabled
    },
    reset: () => location.reload(),
    setRole: (next) => {
      if (next === role) return
      sessionStorage.setItem(roleKey, next)
      if (
        next === 'customer' &&
        /^\/support(?:-settings)?\/?$/.test(location.pathname)
      ) {
        location.replace('/tickets')
      } else {
        location.reload()
      }
    },
  }
}

function waitForResponse(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  if (!ms) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

function installSupportSocket(token: () => string) {
  const NativeWebSocket = window.WebSocket
  const listeners = new Set<PreviewSocket>()

  class PreviewSocket extends EventTarget {
    readyState: number = NativeWebSocket.CONNECTING
    private authenticated = false

    constructor(readonly url: string) {
      super()
      queueMicrotask(() => {
        if (this.readyState !== NativeWebSocket.CONNECTING) return
        this.readyState = NativeWebSocket.OPEN
        this.dispatchEvent(new Event('open'))
      })
    }

    send(value: unknown) {
      if (this.readyState !== NativeWebSocket.OPEN) return
      if (this.authenticated) return
      if (value !== token()) {
        this.close(1008)
        return
      }
      this.authenticated = true
      listeners.add(this)
      this.deliver({ event: 'ready', thread: 0, user: 0 })
    }

    deliver(signal: Signal) {
      queueMicrotask(() => {
        if (this.readyState === NativeWebSocket.OPEN) {
          this.dispatchEvent(
            new MessageEvent('message', { data: JSON.stringify(signal) })
          )
        }
      })
    }

    close(code = 1000) {
      if (this.readyState >= NativeWebSocket.CLOSING) return
      this.readyState = NativeWebSocket.CLOSING
      listeners.delete(this)
      queueMicrotask(() => {
        this.readyState = NativeWebSocket.CLOSED
        this.dispatchEvent(
          new CloseEvent('close', { code, wasClean: code === 1000 })
        )
      })
    }
  }

  window.WebSocket = new Proxy(NativeWebSocket, {
    construct(target, args: [string | URL, (string | string[])?]) {
      const url = new URL(args[0], location.href)
      if (
        url.host === location.host &&
        url.pathname === `${supportPath}/live`
      ) {
        return new PreviewSocket(url.href)
      }
      return Reflect.construct(target, args)
    },
  })
  return (signal: Signal) =>
    listeners.forEach((socket) => socket.deliver(signal))
}
