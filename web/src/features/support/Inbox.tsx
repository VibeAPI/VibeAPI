import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  Bell,
  Headphones,
  MessagesSquare,
  Plus,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  request,
  useSupport,
  useSupportInfo,
  useViewer,
  type Presence,
  type Thread,
} from './api'
import { Composer } from './Composer'
import { useSupportLabels } from './labels'
import { Transcript } from './Transcript'

export function TicketList(props: {
  id: number
  staff: boolean
  select: (id: number) => void
  compact?: boolean
}) {
  const { t } = useTranslation(),
    uid = useViewer(),
    { states, date, priorities } = useSupportLabels()
  const [scope, setScope] = useState(''),
    [search, setSearch] = useState(''),
    [state, setState] = useState(''),
    [offset, setOffset] = useState(0)
  const live = useSupport((s) => s.live)
  const staff = props.staff
  const params = new URLSearchParams({
    staff: staff ? '1' : '0',
    scope,
    q: search,
    state,
    offset: String(offset),
  })
  const path = `/threads?${params}`
  const query = useQuery({
    queryKey: ['support', uid, path],
    queryFn: () => request<Thread[]>(path),
    refetchInterval: live ? 30000 : 7000,
  })
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      {!props.compact && (
        <div className='flex flex-wrap gap-2 p-3'>
          <Input
            type='search'
            aria-label={t('Search tickets')}
            placeholder={t('Search tickets')}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setOffset(0)
            }}
          />
          {staff && (
            <NativeSelect
              className='max-w-full'
              aria-label={t('Support queue')}
              size='sm'
              value={scope}
              onChange={(e) => {
                setScope(e.target.value)
                setState('')
                setOffset(0)
              }}
            >
              <NativeSelectOption value=''>
                {t('All tickets')}
              </NativeSelectOption>
              <NativeSelectOption value='mine'>
                {t('Assigned to me')}
              </NativeSelectOption>
              <NativeSelectOption value='queue'>
                {t('Support queue')}
              </NativeSelectOption>
              <NativeSelectOption value='ai'>{t('AI chat')}</NativeSelectOption>
              <NativeSelectOption value='all'>
                {t('All conversations')}
              </NativeSelectOption>
            </NativeSelect>
          )}
          <NativeSelect
            className='max-w-full'
            aria-label={t('Status')}
            size='sm'
            value={state}
            onChange={(e) => {
              setState(e.target.value)
              setOffset(0)
            }}
          >
            <NativeSelectOption value=''>
              {t('All statuses')}
            </NativeSelectOption>
            {Object.entries(states)
              .filter(([v]) => v !== 'priority' && !(staff && v === 'ai'))
              .map(([v, l]) => (
                <NativeSelectOption key={v} value={v}>
                  {l}
                </NativeSelectOption>
              ))}
          </NativeSelect>
        </div>
      )}
      <div className='min-h-0 flex-1 space-y-1 overflow-y-auto p-2'>
        {query.isPending && <LoadingState />}
        {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
        {query.data?.length === 0 && (
          <EmptyState
            icon={MessagesSquare}
            title={t('No tickets yet')}
            className='min-h-32'
          />
        )}
        {query.data?.map((row) => {
          const unread = staff
            ? row.last_customer > row.staff_read
            : row.last_reply > row.customer_read
          return (
            <Button
              key={row.id}
              className='block h-auto w-full space-y-1.5 rounded-xl px-3 py-3 text-start font-normal'
              variant={row.id === props.id ? 'secondary' : 'ghost'}
              onClick={() => props.select(row.id)}
            >
              <span className='flex items-center gap-2'>
                <span className='min-w-0 flex-1 truncate font-medium'>
                  {row.title || t('Attachment')}
                </span>
                {unread && (
                  <span
                    className='size-2 rounded-full bg-blue-500'
                    role='img'
                    aria-label={t('Unread')}
                  />
                )}
              </span>
              <span className='text-muted-foreground flex flex-wrap items-center gap-1 text-xs'>
                <Badge variant={row.state === 'queued' ? 'warning' : 'outline'}>
                  {states[row.state]}
                </Badge>
                {staff && row.priority > 1 && (
                  <Badge variant='destructive'>
                    {priorities[row.priority]}
                  </Badge>
                )}
                <span className='ms-auto'>
                  #{row.id} · {date(row.modified)}
                </span>
              </span>
            </Button>
          )
        })}
      </div>
      {(offset > 0 || query.data?.length === 50) && (
        <div className='flex justify-between p-2'>
          <Button
            size='sm'
            variant='ghost'
            disabled={!offset}
            onClick={() => setOffset(offset - 50)}
          >
            {t('Previous')}
          </Button>
          <Button
            size='sm'
            variant='ghost'
            disabled={query.data?.length !== 50}
            onClick={() => setOffset(offset + 50)}
          >
            {t('Next')}
          </Button>
        </div>
      )}
    </div>
  )
}

function StaffControls() {
  const { t } = useTranslation(),
    navigate = useNavigate(),
    uid = useViewer(),
    status = useSupport((s) => (s.idle ? 'away' : s.status))
  const root = useAuthStore((s) => s.auth.user?.role === ROLE.SUPER_ADMIN)
  const presence = useMutation({
    mutationFn: (next: Presence) =>
      request('/presence?staff=1', 'put', { status: next }),
    onSuccess: (_, next) => useSupport.setState({ status: next }),
  })
  const [sound, setSound] = useState(
    () => localStorage.getItem(`support-sound:${uid}`) !== 'off'
  )
  const [alerts, setAlerts] = useState(
    () => localStorage.getItem(`support-alerts:${uid}`) === 'on'
  )
  return (
    <>
      {alerts && (
        <Button
          size='icon-sm'
          variant='ghost'
          title={t('Sound alerts')}
          aria-label={t('Sound alerts')}
          aria-pressed={sound}
          onClick={() => {
            localStorage.setItem(`support-sound:${uid}`, sound ? 'off' : 'on')
            setSound(!sound)
          }}
        >
          {sound ? <Volume2 /> : <VolumeX />}
        </Button>
      )}
      {'Notification' in window && (
        <Button
          variant={alerts ? 'secondary' : 'ghost'}
          size='icon'
          aria-label={t('Desktop notifications')}
          aria-pressed={alerts}
          title={t('Desktop notifications')}
          onClick={async () => {
            const on =
              !alerts && (await Notification.requestPermission()) === 'granted'
            setAlerts(on)
            localStorage.setItem(`support-alerts:${uid}`, on ? 'on' : 'off')
          }}
        >
          <Bell />
        </Button>
      )}
      <NativeSelect
        aria-label={t('Work status')}
        size='sm'
        value={status}
        disabled={presence.isPending}
        onChange={(e) => presence.mutate(e.target.value as Presence)}
      >
        {Object.entries({
          online: t('Online'),
          busy: t('Busy'),
          away: t('Away'),
          invisible: t('Invisible'),
          offline: t('Offline'),
        }).map(([k, l]) => (
          <NativeSelectOption key={k} value={k}>
            {l}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {root && (
        <Button
          size='icon-sm'
          variant='outline'
          aria-label={t('Support settings')}
          onClick={() => void navigate({ to: '/support-settings' })}
        >
          <Settings />
        </Button>
      )}
    </>
  )
}
export function Inbox(props: {
  staff: boolean
  id: number
  select: (id: number) => void
}) {
  const { t } = useTranslation(),
    info = useSupportInfo(),
    [creating, setCreating] = useState(false)
  const staff = props.staff,
    id = props.id
  const select = (next: number) => {
    setCreating(false)
    props.select(next)
  }
  if (info.isPending) return <LoadingState />
  if (!info.data?.enabled || (staff && !info.data.staff)) {
    return <ErrorState title={t('Support is unavailable')} />
  }
  return (
    <SectionPageLayout fixedContent stackActionsOnMobile>
      <SectionPageLayout.Title>
        {staff ? t('Support inbox') : t('My tickets')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {staff ? (
          <StaffControls />
        ) : (
          <Button onClick={() => setCreating(true)}>
            <Plus />
            {t('New ticket')}
          </Button>
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='bg-background flex h-full min-h-0 overflow-hidden rounded-xl border'>
          <aside
            className={cn(
              'bg-muted/20 flex w-full flex-col border-e md:w-80 lg:w-96',
              (id || creating) && 'hidden md:flex'
            )}
          >
            <TicketList id={id} staff={staff} select={select} />
          </aside>
          <section
            className={cn(
              'min-w-0 flex-1 flex-col',
              id || creating ? 'flex' : 'hidden md:flex'
            )}
          >
            {creating && (
              <div className='mx-auto w-full max-w-xl space-y-3 overflow-y-auto p-4 md:my-auto'>
                <div className='flex items-center justify-between'>
                  <h3 className='font-medium'>{t('Describe your issue')}</h3>
                  <Button
                    size='sm'
                    variant='ghost'
                    onClick={() => setCreating(false)}
                  >
                    {t('Cancel')}
                  </Button>
                </div>
                <Composer staff={false} direct onSent={select} />
              </div>
            )}
            {!creating && !!id && (
              <Transcript
                key={id}
                id={id}
                staff={staff}
                select={select}
                back={() => select(0)}
              />
            )}{' '}
            {!creating && !id && (
              <div className='m-auto'>
                <EmptyState
                  icon={Headphones}
                  title={t('Pick a conversation')}
                />
              </div>
            )}
          </section>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
