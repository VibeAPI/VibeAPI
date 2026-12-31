import { useNavigate, useRouterState } from '@tanstack/react-router'
import { Headphones, MessagesSquare, MoveUpRight, X } from 'lucide-react'
import { lazy, Suspense, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { FloatingWindow } from '@/components/floating-window'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PortalContainerContext } from '@/components/ui/portal-container'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetHeader,
} from '@/components/ui/sheet'
import { useIsMobile } from '@/hooks/use-mobile'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import {
  openSupport,
  useSupport,
  useSupportInfo,
  useSupportLive,
  type Reference,
} from './api'

const PanelContent = lazy(() => import('./PanelContent'))
const PANEL_WIDTH = 414
const PANEL_HEIGHT = 620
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
    { t, i18n } = useTranslation()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const visible = useIsSidebarModuleVisible('/tickets')
  const sheet = useRef<HTMLDivElement>(null)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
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
            <Headphones aria-hidden='true' />
            {t('Support queue')} · {formatNumber(info.waiting, locale)}
          </Button>
        )}
        <Button
          className='relative size-12 self-end rounded-full shadow-lg'
          size='icon-lg'
          aria-label={t('Customer support')}
          aria-describedby={
            info.unread > 0 ? 'support-unread-count' : undefined
          }
          onClick={() => openSupport({ staff: false, id: 0 })}
        >
          <MessagesSquare className='size-5' aria-hidden='true' />
          {!!info.unread && (
            <Badge
              variant='destructive'
              className='bg-destructive dark:bg-destructive border-background text-destructive-foreground dark:text-destructive-foreground pointer-events-none absolute -end-0.5 -top-0.5 h-5 min-w-5 rounded-full px-0.5 py-0 text-[10px] leading-none tabular-nums'
              aria-hidden='true'
            >
              {info.unread > 99
                ? `${formatNumber(99, locale)}+`
                : formatNumber(info.unread, locale)}
            </Badge>
          )}
        </Button>
        {info.unread > 0 && (
          <span id='support-unread-count' className='sr-only'>
            {t('Unread')} {formatNumber(info.unread, locale)}
          </span>
        )}
      </div>
    )
  }
  const title = (
    <span className='flex min-w-0 items-center gap-2'>
      <Headphones className='size-4 shrink-0' aria-hidden='true' />
      <span className='truncate'>
        {panel.staff ? t('Support inbox') : t('Online support')}
      </span>
    </span>
  )
  const openPage = (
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
      <MoveUpRight aria-hidden='true' />
    </Button>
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
        <SheetContent
          ref={sheet}
          showCloseButton={false}
          className='h-dvh w-full gap-0 sm:max-w-lg'
        >
          <SheetHeader className='flex-row items-center justify-between gap-2 border-b px-4 py-3'>
            <SheetTitle className='min-w-0 text-sm font-semibold'>
              {title}
            </SheetTitle>
            <div className='flex shrink-0 items-center gap-1'>
              {openPage}
              <SheetClose
                render={<Button variant='ghost' size='icon-xs' />}
                aria-label={t('Close panel')}
                title={t('Close panel')}
              >
                <X aria-hidden='true' />
              </SheetClose>
            </div>
          </SheetHeader>
          <PortalContainerContext.Provider value={sheet}>
            {content}
          </PortalContainerContext.Provider>
        </SheetContent>
      </Sheet>
    )
  }
  const defaultPosition =
    typeof window === 'undefined'
      ? { x: 20, y: 24 }
      : {
          x: Math.max(20, window.innerWidth - PANEL_WIDTH - 20),
          y: Math.max(14, window.innerHeight - PANEL_HEIGHT - 24),
        }
  return (
    <FloatingWindow
      title={title}
      headerActions={openPage}
      contentClassName='flex flex-col overflow-hidden p-0'
      compactCollapsed
      defaultPosition={defaultPosition}
      defaultWidth={PANEL_WIDTH}
      minWidth={340}
      defaultHeight={PANEL_HEIGHT}
      minHeight={400}
      storageKey='support-position'
      onClose={() => openSupport()}
    >
      {content}
    </FloatingWindow>
  )
}
