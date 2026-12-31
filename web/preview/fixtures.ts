import type { Detail, Entry, Thread } from '../src/features/support/api'
import type { AuthUser } from '../src/stores/auth-store'

export type PreviewRole = 'staff' | 'customer'
export const STAFF_ID = 101
export const CUSTOMER_ID = 202

export function previewUser(role: PreviewRole): AuthUser {
  const staff = role === 'staff'
  const sidebar = {
    personal: { enabled: true, tickets: true, support: staff },
    admin: { enabled: staff, supportSettings: staff },
  }
  return {
    id: staff ? STAFF_ID : CUSTOMER_ID,
    username: staff ? 'preview-agent' : 'preview-customer',
    display_name: staff ? '林澄 · 预览客服' : '陈宁 · 预览用户',
    email: staff ? 'agent@example.test' : 'customer@example.test',
    role: staff ? 100 : 1,
    status: 1,
    group: 'default',
    quota: 12500000,
    used_quota: 2500000,
    request_count: 426,
    has_password: true,
    sidebar_modules: JSON.stringify(sidebar),
    permissions: {
      sidebar_settings: !staff,
      sidebar_modules: sidebar,
      admin_permissions: { support: { manage: staff } },
    },
  }
}

export const previewStatus = {
  version: 'preview',
  system_name: 'VibeAPI Preview',
  currency: 'USD',
  display_in_currency: true,
  quota_display_type: 'USD',
  quota_per_unit: 500000,
  usd_exchange_rate: 7.2,
  custom_currency_symbol: '$',
  custom_currency_exchange_rate: 1,
  display_token_stat_enabled: true,
  demo_site_enabled: false,
  self_use_mode_enabled: false,
  register_enabled: true,
  password_login_enabled: true,
  password_register_enabled: true,
  password_login_encryption_enabled: false,
  enable_drawing: true,
  enable_task: true,
  enable_data_export: true,
  enable_online_topup: false,
  enable_group: true,
  enable_announcement: false,
}

export const initialSettings = {
  enabled: true,
  floating: true,
  mode: 'ai',
  protocol: 'chat',
  endpoint: 'https://support.example.test/v1',
  api_key: '',
  model: 'preview-support',
  instructions: '先确认问题类别，再提供下一步。需要查询账户时转交客服。',
  knowledge: '可使用请求编号、订单号或任务编号定位问题。',
  staff: [STAFF_ID, 102],
  welcome: {
    zhCN: '你好，这里是 VibeAPI 在线支持。请描述问题，或附上请求编号。',
    en: 'Welcome to VibeAPI support. How can we help?',
  },
  replies: {
    zhCN: '您好，已收到您的反馈。\n请提供请求编号与问题发生时间。\n我们会在核实后回复。',
    en: 'Thanks for the report.\nCould you share the request ID and timestamp?',
  },
  agent_language: 'zhCN',
  auto_assign: true,
  translate: true,
  capacity: 4,
  queue_minutes: 15,
  reopen_days: 7,
  email: true,
  notify_customer: true,
  address: 'support@example.test',
  webhook: '',
  signing_secret: '',
  feishu: '',
}

export function newThread(
  id: number,
  userId: number,
  modified: number
): Thread {
  return {
    id,
    user_id: userId,
    agent_id: 0,
    state: 'ai',
    title: '',
    category: 'other',
    language: 'zhCN',
    ticket: false,
    priority: 1,
    reference: '',
    ref_kind: '',
    modified,
    waiting_since: 0,
    ahead: 0,
    last_customer: 0,
    last_reply: 0,
    staff_read: 0,
    customer_read: 0,
    staff_received: 0,
    customer_received: 0,
    pending_ai: 0,
    rating: 0,
  }
}

export function seedSupport() {
  const now = Math.floor(Date.now() / 1000)
  const files = new Map<number, Blob>([
    [
      1,
      new Blob(['request=req_preview_42\nstatus=429\nretry_after=30\n'], {
        type: 'text/plain',
      }),
    ],
  ])
  const examples: Partial<Thread>[] = [
    {
      id: 1048,
      state: 'active',
      category: 'api',
      title: 'Intermittent 429 on streaming requests',
      language: 'en',
      agent_id: STAFF_ID,
      reference: 'req_preview_42',
      ref_kind: 'request',
      priority: 2,
    },
    {
      id: 1047,
      state: 'queued',
      category: 'billing',
      title: '充值成功后余额尚未更新',
      reference: 'ORDER-PREVIEW-1047',
      ref_kind: 'order',
      ahead: 1,
    },
    {
      id: 1046,
      state: 'offered',
      category: 'task',
      title: '图像任务一直显示处理中',
      agent_id: STAFF_ID,
      reference: 'task_preview_1046',
      ref_kind: 'task',
      priority: 3,
    },
    {
      id: 1045,
      state: 'waiting',
      category: 'account',
      title: '更换邮箱后无法收到通知',
      agent_id: 102,
    },
    {
      id: 1044,
      state: 'resolved',
      category: 'api',
      title: '已确认请求超时原因',
      agent_id: STAFF_ID,
      rating: 5,
    },
    {
      id: 1043,
      state: 'closed',
      category: 'other',
      title: '历史工单 · 使用指南',
      agent_id: 102,
      rating: 4,
    },
    {
      id: 1042,
      state: 'ai',
      category: 'other',
      title: '在哪里查看 API 使用情况？',
      ticket: false,
    },
    {
      id: 1041,
      state: 'resolved',
      category: 'billing',
      title: '我的工单 · 确认充值记录',
      user_id: STAFF_ID,
      agent_id: 102,
      rating: 5,
    },
    {
      id: 1040,
      state: 'active',
      category: 'account',
      title: '我的工单 · 调整邮箱通知',
      user_id: STAFF_ID,
      agent_id: 102,
    },
  ]
  const threads = new Map<number, Detail>()
  for (const [index, example] of examples.entries()) {
    const modified = now - index * 900 - 60
    const thread = {
      ...newThread(1048 - index, CUSTOMER_ID, modified),
      ticket: true,
      ...example,
    }
    if (['queued', 'offered'].includes(thread.state)) {
      thread.waiting_since = modified - 180
    }
    const base = thread.id * 10
    const initial: Entry = {
      id: base,
      kind: 'customer',
      author_id: thread.user_id,
      body:
        index === 0
          ? 'We receive HTTP 429 on long-running streaming requests. Attached is a redacted request log.'
          : thread.title,
      created_at: modified - 180,
    }
    if (index === 0) initial.files = [{ id: 1, name: 'request-log.txt' }]
    const messages = [initial]
    thread.last_customer = initial.id
    if (
      index === 0 ||
      (thread.agent_id && thread.state !== 'offered') ||
      thread.state === 'ai'
    ) {
      const reply: Entry = {
        id: base + 1,
        kind: index === 0 || thread.state === 'ai' ? 'ai' : 'agent',
        author_id: index === 0 || thread.state === 'ai' ? 0 : thread.agent_id,
        body:
          index === 0
            ? 'The request was rate limited. Check the Retry-After header before retrying.'
            : '已收到反馈。请提供问题发生的时间，我们会继续核对。',
        created_at: modified - 100,
      }
      messages.unshift(reply)
      thread.last_reply = reply.id
      thread.customer_received = reply.id
      if (![0, 5, 7, 8].includes(index)) thread.customer_read = reply.id
    }
    if (index === 0) {
      messages.unshift({
        id: base + 2,
        kind: 'note',
        author_id: STAFF_ID,
        body: '内部备注：已确认此请求来自测试项目，等候上游确认限流窗口。',
        created_at: modified,
      })
    }
    if (![0, 1, 2].includes(index)) {
      thread.staff_read = initial.id
      thread.staff_received = initial.id
    }
    threads.set(thread.id, {
      thread,
      messages,
      reference: thread.reference
        ? {
            model: index === 2 ? 'preview-image' : 'preview-chat',
            status: index === 0 ? 'failed' : 'pending',
            created: modified - 360,
          }
        : undefined,
    })
  }
  return { threads, files }
}
