import { useTranslation } from 'react-i18next'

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
    <div className='flex h-full min-h-0 flex-1 flex-col'>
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
            <>
              <p className='text-muted-foreground flex items-center gap-2 px-3 py-2 text-sm'>
                <span
                  className={
                    info.online || info.ai
                      ? 'size-2 rounded-full bg-emerald-500'
                      : 'bg-muted-foreground size-2 rounded-full'
                  }
                />
                {info.welcome?.[i18n.language] ||
                  info.welcome?.en ||
                  (info.ai ? t('AI assistant') : availability)}
              </p>
              <Composer staff={false} reference={panel.ref} onSent={select} />
            </>
          )}
          <h4 className='border-t px-3 pt-3 text-xs font-medium'>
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
