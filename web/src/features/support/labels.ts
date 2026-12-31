import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

export function useSupportLabels() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const states: Record<string, string> = {
    ai: t('AI chat'),
    queued: t('Waiting for an agent'),
    offered: t('Assigned'),
    open: t('Waiting for support'),
    active: t('In progress'),
    waiting: t('Waiting for customer'),
    resolved: t('Resolved'),
    closed: t('Closed'),
    priority: t('Priority'),
  }
  const categories: Record<string, string> = {
    api: t('API issues'),
    billing: t('Billing and payments'),
    account: t('Account and security'),
    task: t('Tasks'),
    other: t('Other'),
  }
  const references: Record<string, string> = {
    request: t('API request'),
    task: t('Task ID'),
    order: t('Order number'),
  }
  const priorities = [t('Low'), t('Normal'), t('High'), t('Urgent')]
  return {
    states,
    categories,
    references,
    priorities,
    num: (n: number) => formatNumber(n, locale),
    date: (n: number) =>
      new Intl.DateTimeFormat(locale, {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(n * 1000),
  }
}
