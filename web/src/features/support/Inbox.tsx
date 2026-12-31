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
import { SupportSelect } from './SupportSelect'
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
  const scopeItems = [
    { value: '', label: t('All tickets') },
    { value: 'mine', label: t('Assigned to me') },
    { value: 'queue', label: t('Support queue') },
    { value: 'ai', label: t('AI chat') },
    { value: 'all', label: t('All conversations') },
  ]
  const stateItems = [
    { value: '', label: t('All statuses') },
    ...Object.entries(states)
      .filter(([value]) => value !== 'priority' && !(staff && value === 'ai'))
      .map(([value, label]) => ({ value, label })),
  ]
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      {!props.compact && (
        <div className='flex shrink-0 flex-col gap-2 border-b p-3'>
          <Input
            type='search'
            aria-label={t('Search tickets')}
            placeholder={t('Search tickets')}
            className='h-7'
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setOffset(0)
            }}
          />
          <div
            className={cn('grid gap-2', staff ? 'grid-cols-2' : 'grid-cols-1')}
          >
            {staff && (
              <SupportSelect
                className='w-full min-w-0'
                label={t('Support queue')}
                items={scopeItems}
                value={scope}
                onValueChange={(value) => {
                  setScope(value)
                  setState('')
                  setOffset(0)
                }}
              />
            )}
            <SupportSelect
              className='w-full min-w-0'
              label={t('Status')}
              items={stateItems}
              value={state}
              onValueChange={(value) => {
                setState(value)
                setOffset(0)
              }}
            />
          </div>
        </div>
      )}
      <div
        className={cn(
          'space-y-1 p-2',
          !props.compact && 'min-h-0 flex-1 overflow-y-auto'
        )}
      >
        {query.isPending && <LoadingState />}
        {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
        {query.data?.length === 0 && (
          <EmptyState
            icon={MessagesSquare}
            title={t('No tickets yet')}
            className={props.compact ? 'min-h-24 py-4' : 'min-h-32'}
          />
        )}
        {query.data?.map((row) => {
          const unread = staff
            ? row.last_customer > row.staff_read
            : row.last_reply > row.customer_read
          return (
            <Button
              key={row.id}
              className='flex h-auto w-full min-w-0 flex-col items-stretch gap-1.5 rounded-lg px-3 py-2.5 text-start font-normal whitespace-normal'
              variant={row.id === props.id ? 'secondary' : 'ghost'}
              aria-current={row.id === props.id ? 'true' : undefined}
              onClick={() => props.select(row.id)}
            >
              <span className='flex items-center gap-2'>
                <span className='min-w-0 flex-1 truncate font-medium'>
                  {row.title || t('Attachment')}
                </span>
                {unread && (
                  <span
                    className='bg-primary size-2 shrink-0 rounded-full'
                    role='img'
                    aria-label={t('Unread')}
                  />
                )}
              </span>
              <span className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs'>
                <span className='flex max-w-full min-w-0 flex-wrap items-center gap-1'>
                  <Badge
                    variant={row.state === 'queued' ? 'warning' : 'outline'}
                    className='max-w-full'
                  >
                    <span className='truncate'>{states[row.state]}</span>
                  </Badge>
                  {staff && row.priority > 1 && (
                    <Badge variant='destructive' className='max-w-full'>
                      <span className='truncate'>
                        {priorities[row.priority]}
                      </span>
                    </Badge>
                  )}
                </span>
                <span className='ms-auto tabular-nums'>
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
  const presenceOptions: { value: Presence; label: string }[] = [
    { value: 'online', label: t('Online') },
    { value: 'busy', label: t('Busy') },
    { value: 'away', label: t('Away') },
    { value: 'invisible', label: t('Invisible') },
    { value: 'offline', label: t('Offline') },
  ]
  return (
    <div className='flex flex-wrap items-center gap-1.5'>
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
          size='icon-sm'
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
      <SupportSelect
        label={t('Work status')}
        items={presenceOptions}
        value={status}
        disabled={presence.isPending}
        onValueChange={(value) => presence.mutate(value)}
      />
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
    </div>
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
              'bg-muted/20 flex w-full shrink-0 flex-col md:w-80 md:border-e lg:w-96',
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
              <div className='min-h-0 flex-1 overflow-y-auto p-4 md:flex md:flex-col'>
                <div className='bg-card mx-auto w-full max-w-xl rounded-xl border md:my-auto'>
                  <div className='flex items-center justify-between gap-2 px-4 pt-3'>
                    <h3 className='text-sm font-semibold'>{t('New ticket')}</h3>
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
            )}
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
