import { useNavigate, useRouterState } from '@tanstack/react-router'
import { Headphones, MessagesSquare, MoveUpRight } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'

import { FloatingWindow } from '@/components/floating-window'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetHeader,
} from '@/components/ui/sheet'
import { useIsMobile } from '@/hooks/use-mobile'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { formatNumber } from '@/lib/format'

import {
  openSupport,
  useSupport,
  useSupportInfo,
  useSupportLive,
  type Reference,
} from './api'

const PanelContent = lazy(() => import('./PanelContent'))
export function ReportIssue(props: {
  reference: Reference
  close: () => void
}) {
  const { t } = useTranslation(),
    enabled = useSupport((s) => s.info?.enabled)
  if (!enabled) return null
  return (
    <Button
      size='xs'
      variant='link'
      onClick={() => {
        props.close()
        openSupport({ staff: false, id: 0, ref: props.reference })
      }}
    >
      {t('Report an issue')}
    </Button>
  )
}
export function SupportLauncher() {
  const info = useSupportInfo().data,
    panel = useSupport((s) => s.panel),
    mobile = useIsMobile(),
    navigate = useNavigate(),
    { t } = useTranslation()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const visible = useIsSidebarModuleVisible('/tickets')
  useSupportLive(info)
  if (!info?.enabled) return null
  if (!panel) {
    if (
      !info.floating ||
      !visible ||
      ['/tickets', '/support', '/support-settings'].includes(path)
    ) {
      return null
    }
    return (
      <div className='fixed end-5 bottom-5 z-40 flex flex-col items-end gap-2'>
        {info.staff && !!info.waiting && (
          <Button
            size='sm'
            className='shadow-lg'
            onClick={() => openSupport({ staff: true, id: 0 })}
          >
            <Headphones />
            {t('Support queue')} · {formatNumber(info.waiting)}
          </Button>
        )}
        <Button
          className='relative size-12 self-end rounded-full shadow-lg'
          size='icon-lg'
          aria-label={t('Customer support')}
          onClick={() => openSupport({ staff: false, id: 0 })}
        >
          <MessagesSquare className='size-5' />
          {!!info.unread && (
            <Badge className='absolute -end-1 -top-1'>
              {formatNumber(info.unread)}
            </Badge>
          )}
        </Button>
      </div>
    )
  }
  const title = (
    <div className='flex min-w-0 items-center gap-2'>
      <Headphones className='size-4' />
      {panel.staff ? t('Support inbox') : t('Online support')}
      <Button
        size='icon-xs'
        variant='ghost'
        title={t('View ticket')}
        aria-label={t('View ticket')}
        onClick={() => {
          openSupport()
          void navigate({
            to: panel.staff ? '/support' : '/tickets',
            search: { id: panel.id || undefined },
          })
        }}
      >
        <MoveUpRight />
      </Button>
    </div>
  )
  const content = (
    <Suspense fallback={<LoadingState />}>
      <PanelContent panel={panel} info={info} />
    </Suspense>
  )
  if (mobile || panel.staff) {
    return (
      <Sheet
        open
        onOpenChange={(v) => {
          if (!v) openSupport()
        }}
      >
        <SheetContent className='h-dvh w-full gap-0 sm:max-w-lg'>
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
          </SheetHeader>
          {content}
        </SheetContent>
      </Sheet>
    )
  }
  return (
    <FloatingWindow
      title={title}
      defaultPosition={{
        x: window.innerWidth - 434,
        y: Math.max(14, window.innerHeight - 644),
      }}
      defaultWidth={414}
      minWidth={340}
      defaultHeight={620}
      minHeight={400}
      storageKey='support-position'
      onClose={() => openSupport()}
    >
      {content}
    </FloatingWindow>
  )
}
