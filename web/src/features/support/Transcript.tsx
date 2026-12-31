import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Paperclip, Star } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { CopyButton } from '@/components/copy-button'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

import {
  request,
  supportPath,
  useSupport,
  useViewer,
  type Detail,
  type Entry,
  type Thread,
} from './api'
import { Composer } from './Composer'
import { useSupportLabels } from './labels'
import { SupportSelect } from './SupportSelect'
import { useReadReceipt } from './use-read-receipt'

function Bubble(props: {
  entry: Entry
  thread: Thread
  staff: boolean
  translate: boolean
}) {
  const { t } = useTranslation(),
    { states, date } = useSupportLabels(),
    uid = useViewer()
  const m = props.entry,
    row = props.thread,
    staff = props.staff
  const own = staff ? m.kind === 'agent' : m.kind === 'customer'
  const internal = ['summary', 'note', 'audit'].includes(m.kind)
  const seen = staff ? row.customer_read : row.staff_read,
    received = staff ? row.customer_received : row.staff_received
  const [original, setOriginal] = useState(false)
  const target = useSupport((s) => s.info?.language)
  const translated = useQuery({
    queryKey: ['support-translation', uid, row.id, m.id, target],
    queryFn: () =>
      request<string>(supportPath(row.id, true, '/translate'), 'post', {
        text: m.body,
      }),
    enabled: props.translate && !!m.body && m.kind === 'customer',
    staleTime: Infinity,
    retry: false,
    meta: { errorToast: false },
  })
  const download = useMutation({
    mutationFn: async (f: { name: string; id: number }) => {
      const response = await api.get<Blob>(
        `/api/support${supportPath(row.id, staff, `/files/${f.id}`)}`,
        { responseType: 'blob' }
      )
      const a = document.createElement('a')
      a.href = URL.createObjectURL(response.data)
      a.download = f.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10000)
    },
  })
  if (m.kind === 'event' || m.kind === 'audit') {
    return (
      <p className='text-muted-foreground text-center text-xs'>
        {states[m.body] ?? t('Support updated')} · {date(m.created_at)}
      </p>
    )
  }
  const labels: Record<string, string> = {
    ai: t('AI assistant'),
    summary: t('AI summary'),
    note: t('Internal note'),
    customer: t('Customer'),
    agent: t('Agent'),
  }
  const from = labels[m.kind]
  let delivery = received >= m.id ? t('Delivered') : t('Sent')
  if (seen >= m.id) delivery = staff ? t('Read') : t('Read by agent')
  return (
    <Message from={own ? 'user' : 'assistant'}>
      <div
        className={cn(
          'flex max-w-[90%] flex-col gap-1',
          own ? 'items-end' : 'items-start'
        )}
      >
        <span className='text-muted-foreground text-xs'>
          {from} {staff && m.author_id > 0 && `#${m.author_id}`} ·{' '}
          {date(m.created_at)}
        </span>
        <MessageContent
          className={cn(
            'max-w-full rounded-xl px-3 py-2 whitespace-pre-wrap [overflow-wrap:anywhere]',
            internal &&
              'border border-dashed bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100'
          )}
        >
          {props.translate && translated.data && !original
            ? translated.data
            : m.body}
          {m.files?.map((f) => (
            <Button
              variant='outline'
              className='text-foreground max-w-full'
              size='sm'
              key={f.id}
              onClick={() => download.mutate(f)}
            >
              <Paperclip />
              <span className='truncate'>{f.name}</span>
            </Button>
          ))}
        </MessageContent>
        {translated.isError && props.translate && (
          <Button
            size='xs'
            variant='link'
            onClick={() => void translated.refetch()}
          >
            {t('Translate')}
          </Button>
        )}
        {translated.data && props.translate && (
          <Button
            size='xs'
            variant='link'
            onClick={() => setOriginal(!original)}
          >
            {original ? t('Show translation') : t('Show original')}
          </Button>
        )}
        {own && (
          <span className='text-muted-foreground text-xs'>{delivery}</span>
        )}
      </div>
    </Message>
  )
}

export function Transcript(props: {
  id: number
  staff: boolean
  back: () => void
  select?: (id: number) => void
}) {
  const { t } = useTranslation(),
    cache = useQueryClient(),
    uid = useViewer(),
    { states, priorities, date, num, categories, references } =
      useSupportLabels()
  const staff = props.staff,
    info = useSupport((s) => s.info),
    live = useSupport((s) => s.live),
    signal = useSupport((s) => s.signal)
  const [typing, setTyping] = useState(false),
    [older, setOlder] = useState<Entry[]>([]),
    [more, setMore] = useState(true)
  const path = supportPath(props.id, staff)
  const query = useQuery({
    queryKey: ['support', uid, path],
    queryFn: () => request<Detail>(path),
    refetchInterval: (q) => {
      if (!live || q.state.data?.thread.state === 'queued') return 5000
      return 30000
    },
  })
  const row = query.data?.thread,
    owner = staff && row?.agent_id === uid
  const entries = query.data?.messages ?? []
  const lastCustomer =
    owner && row?.state !== 'offered' ? row?.last_customer : 0
  const last = staff ? lastCustomer : row?.last_reply
  const marker = useReadReceipt(
    props.id,
    staff,
    last ?? 0,
    (staff ? row?.staff_read : row?.customer_read) ?? 0,
    (staff ? row?.staff_received : row?.customer_received) ?? 0
  )
  const mutate = useMutation({
    mutationFn: (a: { action: string; value?: number }) =>
      request(supportPath(props.id, staff, '/action'), 'post', a),
    onSuccess: (_, { action }) => {
      // A manual claim from an email link must keep this chat alive without
      // volunteering the operator for unrelated automatic assignments.
      if (action === 'take' && useSupport.getState().status === 'offline') {
        useSupport.setState({ status: 'invisible' })
      }
      return cache.invalidateQueries({ queryKey: ['support', uid] })
    },
  })
  const change = (action: string, value?: number) =>
    mutate.mutate({ action, value })
  const history = useMutation({
    mutationFn: () =>
      request<Detail>(
        `${path}&before=${older.at(-1)?.id ?? entries.at(-1)?.id}`
      ),
    onSuccess: (page) => {
      setOlder((prev) => [...prev, ...page.messages])
      setMore(page.messages.length === 60)
    },
  })
  useEffect(() => {
    if (
      signal?.thread !== props.id ||
      signal.event !== 'typing' ||
      signal.data !== (staff ? 'customer' : 'agent')
    ) {
      return
    }
    setTyping(true)
    const timer = setTimeout(() => setTyping(false), 3500)
    return () => {
      setTyping(false)
      clearTimeout(timer)
    }
  }, [props.id, signal, staff])
  if (query.isPending) return <LoadingState />
  if (!row || query.isError) {
    return (
      <ErrorState
        onRetry={() => void query.refetch()}
        action={<Button onClick={props.back}>{t('Back')}</Button>}
      />
    )
  }
  const done = ['closed', 'resolved'].includes(row.state),
    queue = ['queued', 'offered'].includes(row.state),
    active = ['active', 'waiting'].includes(row.state)
  const refLabels: Record<string, string> = {
    success: t('Success'),
    failed: t('Failed'),
    active: t('In progress'),
    pending: t('Pending'),
    canceled: t('Canceled'),
    expired: t('Expired'),
  }
  const messages = [
    ...new Map([...entries, ...older].map((m) => [m.id, m])).values(),
  ].reverse()
  const translate = !!(
    staff &&
    info?.translate &&
    info.language !== row.language
  )
  const historyItems = (query.data?.history ?? []).map((ticket) => ({
    value: ticket.id,
    label: `#${ticket.id} · ${ticket.title || t('Attachment')} · ${states[ticket.state]}`,
  }))
  const transferItems = (info?.agents ?? [])
    .filter((agent) => agent.agent_id !== uid)
    .map((agent) => ({
      value: agent.agent_id,
      label: `#${agent.agent_id} · ${num(agent.load)}`,
    }))
  const priorityItems = priorities.map((label, value) => ({ value, label }))
  const busy = mutate.isPending

  return (
    <div className='flex h-full min-h-0 min-w-0 flex-1 flex-col'>
      <header className='flex shrink-0 items-center gap-2 border-b px-3 py-2.5'>
        <Button
          variant='ghost'
          size='icon-sm'
          aria-label={t('Back')}
          onClick={props.back}
        >
          <ArrowLeft aria-hidden='true' />
        </Button>
        <div className='min-w-0 flex-1'>
          <div className='truncate text-sm font-medium'>
            #{row.id} · {row.title || t('Attachment')}
          </div>
          <div className='text-muted-foreground truncate text-xs'>
            {categories[row.category]} ·{' '}
            {staff
              ? `${t('Customer')} #${row.user_id} · ${row.language}`
              : date(row.modified)}
          </div>
        </div>
        <Badge variant={queue ? 'warning' : 'secondary'}>
          {states[row.state]}
        </Badge>
      </header>
      {(row.reference || (staff && !!row.agent_id && !done)) && (
        <div className='bg-muted/30 text-muted-foreground flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 py-1.5 text-xs'>
          {row.reference && (
            <div className='flex max-w-full min-w-0 items-center gap-1'>
              <span className='truncate' title={row.reference}>
                {references[row.ref_kind]} · {row.reference}
              </span>
              <CopyButton value={row.reference} className='size-7' />
            </div>
          )}
          {row.reference && query.data?.reference && (
            <span className='min-w-0 truncate'>
              {query.data.reference.model} ·{' '}
              {refLabels[query.data.reference.status] ?? t('Unknown')}{' '}
              {query.data.reference.created > 0 &&
                date(query.data.reference.created)}
            </span>
          )}
          {staff && !!row.agent_id && !done && (
            <Badge variant='outline' className='ms-auto'>
              {t('Agent')} #{row.agent_id}
            </Badge>
          )}
        </div>
      )}
      <div className='flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2 [&:not(:has(>*:not(:empty)))]:hidden'>
        <div className='flex min-w-0 flex-wrap items-center gap-1.5 empty:hidden'>
          {staff && !done && (
            <>
              {(!row.agent_id || (owner && row.state === 'offered')) && (
                <Button
                  size='sm'
                  disabled={busy}
                  onClick={() => change('take')}
                >
                  {row.state === 'ai' ? t('Take over') : t('Take this ticket')}
                </Button>
              )}
              {owner && active && (
                <SupportSelect
                  label={t('Transfer')}
                  placeholder={t('Transfer')}
                  items={transferItems}
                  value={null}
                  disabled={busy || !transferItems.length}
                  onValueChange={(value) => change('transfer', value)}
                />
              )}
              <SupportSelect
                label={t('Priority')}
                items={priorityItems}
                value={row.priority}
                disabled={busy}
                onValueChange={(value) => change('priority', value)}
              />
            </>
          )}
          {staff && props.select && historyItems.length > 0 && (
            <SupportSelect
              label={t('Ticket history')}
              placeholder={t('Ticket history')}
              items={historyItems}
              className='max-w-full'
              value={null}
              onValueChange={props.select}
            />
          )}
          {!staff && row.state === 'ai' && (
            <Button
              size='sm'
              variant='outline'
              disabled={busy}
              onClick={() => change('handoff')}
            >
              {t('Talk to a person')}
            </Button>
          )}
          {!staff && queue && (
            <>
              <span className='text-muted-foreground text-xs'>
                {t('People ahead: {{count}}', { count: row.ahead })} ·{' '}
                {date(row.waiting_since)}
              </span>
              <Button
                variant='outline'
                size='sm'
                disabled={busy}
                onClick={() => change('leave')}
              >
                {t('Leave a ticket')}
              </Button>
              <Button
                variant='ghost'
                size='sm'
                disabled={busy}
                onClick={() => change('cancel')}
              >
                {t('Cancel queue')}
              </Button>
            </>
          )}
        </div>
        <div className='ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5 empty:hidden'>
          {owner && row.state === 'active' && (
            <Button
              variant='ghost'
              size='sm'
              disabled={busy}
              onClick={() => change('waiting')}
            >
              {t('Waiting for customer')}
            </Button>
          )}
          {!done && (!staff || owner) && (
            <Button
              variant='ghost'
              size='sm'
              disabled={busy}
              onClick={() => change('resolve')}
            >
              {t('Mark resolved')}
            </Button>
          )}
          {row.state === 'resolved' && (
            <>
              <Button
                size='sm'
                variant='outline'
                disabled={busy}
                onClick={() => change('reopen')}
              >
                {t('Reopen')}
              </Button>
              <Button
                size='sm'
                variant='ghost'
                disabled={busy}
                onClick={() => change('close')}
              >
                {t('Close ticket')}
              </Button>
            </>
          )}
          {!staff && done && (
            <div
              role='group'
              aria-label={t('Rating')}
              className='text-muted-foreground flex items-center gap-0.5 text-xs'
            >
              <span className='me-1'>{t('Rating')}</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <Button
                  key={n}
                  size='icon-sm'
                  variant='ghost'
                  aria-label={`${t('Rating')} ${num(n)}`}
                  aria-pressed={row.rating === n}
                  disabled={busy}
                  className={cn(
                    'hover:text-warning focus-visible:text-warning [&:hover_svg]:fill-current [&:focus-visible_svg]:fill-current',
                    row.rating >= n && 'text-warning [&_svg]:fill-current'
                  )}
                  onClick={() => change('rate', n)}
                >
                  <Star aria-hidden='true' />
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>
      <Conversation>
        <ConversationContent className='space-y-4 p-3'>
          {more && (entries.length === 60 || older.length > 0) && (
            <Button
              variant='ghost'
              size='sm'
              disabled={history.isPending}
              onClick={() => history.mutate()}
            >
              {t('Show earlier messages')}
            </Button>
          )}
          {messages.map((m) => (
            <div key={m.id}>
              <Bubble
                thread={row}
                entry={m}
                staff={staff}
                translate={translate}
              />
              {m.id === last && <div className='h-px' ref={marker} />}
            </div>
          ))}
          {!!row.pending_ai && (
            <p className='text-muted-foreground text-sm whitespace-pre-wrap'>
              {signal?.thread === row.id &&
              signal.event === 'delta' &&
              signal.pending === row.pending_ai
                ? signal.data
                : t('AI is replying…')}
            </p>
          )}
          {typing && (
            <p className='text-muted-foreground text-xs'>{t('Typing…')}</p>
          )}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      {!done && (!staff || (owner && active)) && (
        <Composer thread={row} staff={staff} onSent={() => undefined} />
      )}
    </div>
  )
}
