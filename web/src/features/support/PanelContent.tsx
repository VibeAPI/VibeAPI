import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import { openSupport, type SupportInfo, type Panel } from './api'
import { Composer } from './Composer'
import { TicketList } from './Inbox'
import { Transcript } from './Transcript'

export default function PanelContent(props: {
  panel: Panel
  info: SupportInfo
}) {
  const { t, i18n } = useTranslation(),
    panel = props.panel,
    info = props.info
  const select = (id: number) => openSupport({ id, staff: panel.staff })
  const availability = info.online
    ? t('Online support')
    : t('No agents online. Leave a ticket for follow-up.')
  return (
    <div
      className={cn(
        'flex min-h-0 flex-1 flex-col',
        !panel.id && !panel.staff && 'overflow-y-auto'
      )}
    >
      {panel.id ? (
        <Transcript
          id={panel.id}
          key={panel.id}
          staff={panel.staff}
          select={select}
          back={() => select(0)}
        />
      ) : (
        <>
          {!panel.staff && (
            <section
              className='shrink-0 border-b'
              aria-label={t('Describe your issue')}
            >
              <p className='text-muted-foreground flex items-start gap-2 px-4 pt-3 text-sm'>
                <span
                  aria-hidden='true'
                  className={cn(
                    'mt-1.5 size-2 shrink-0 rounded-full',
                    info.online || info.ai
                      ? 'bg-emerald-500'
                      : 'bg-muted-foreground'
                  )}
                />
                {info.welcome?.[i18n.resolvedLanguage || i18n.language] ||
                  info.welcome?.en ||
                  (info.ai ? t('AI assistant') : availability)}
              </p>
              <Composer staff={false} reference={panel.ref} onSent={select} />
            </section>
          )}
          <h4 className='bg-muted/30 px-4 py-2.5 text-sm font-medium'>
            {panel.staff ? t('Support queue') : t('Ticket history')}
          </h4>
          <TicketList
            id={0}
            compact={!panel.staff}
            staff={panel.staff}
            select={select}
          />
        </>
      )}
    </div>
  )
}
