import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { PasswordInput } from '@/components/password-input'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { INTERFACE_LANGUAGE_OPTIONS } from '@/i18n/languages'

import { request, useViewer } from './api'

const schema = z.object({
  enabled: z.boolean(),
  floating: z.boolean(),
  mode: z.string(),
  protocol: z.string(),
  endpoint: z.string(),
  api_key: z.string(),
  model: z.string(),
  instructions: z.string(),
  knowledge: z.string(),
  staff: z.string().regex(/^\s*(?:\d+(?:\s*,\s*\d+)*)?\s*$/),
  welcome: z.record(z.string(), z.string()),
  replies: z.record(z.string(), z.string()),
  agent_language: z.string(),
  auto_assign: z.boolean(),
  translate: z.boolean(),
  capacity: z.number().int().min(1).max(100),
  queue_minutes: z.number().int().min(1).max(1440),
  reopen_days: z.number().int().min(1).max(365),
  email: z.boolean(),
  notify_customer: z.boolean(),
  address: z.union([z.literal(''), z.email()]),
  webhook: z.string(),
  signing_secret: z.string(),
  feishu: z.string(),
  clear: z.boolean(),
})
type Config = z.infer<typeof schema>
type Saved = Omit<Config, 'staff' | 'clear'> & { staff: number[] }
export function SupportSettingsPage() {
  const uid = useViewer(),
    query = useQuery({
      queryKey: ['support-config', uid],
      queryFn: () => request<Saved>('/settings'),
      gcTime: 0,
    })
  if (query.isPending) return <LoadingState />
  if (!query.data) return <ErrorState onRetry={() => void query.refetch()} />
  return <SettingsForm config={query.data} />
}
function SettingsForm(props: { config: Saved }) {
  const { t, i18n } = useTranslation(),
    cache = useQueryClient(),
    uid = useViewer(),
    [confirm, setConfirm] = useState(false),
    [language, setLanguage] = useState(i18n.language)
  const form = useForm<Config>({
    resolver: zodResolver(schema),
    defaultValues: {
      ...props.config,
      staff: props.config.staff.join(', '),
      clear: false,
    },
  })
  const save = useMutation({
    mutationFn: (config: Config) =>
      request<Saved>('/settings', 'put', {
        ...config,
        staff: config.staff.split(',').map(Number).filter(Boolean),
      }),
    onSuccess: (next) => {
      form.reset({ ...next, staff: next.staff.join(', '), clear: false })
      setConfirm(false)
      cache.setQueryData(['support-config', uid], next)
      void cache.invalidateQueries({ queryKey: ['support', uid] })
      toast.success(t('Support updated'))
    },
  })
  const test = useMutation({
    mutationFn: (kind: string) => request(`/settings/${kind}`, 'post'),
    onSuccess: () => toast.success(t('Success')),
  })
  const toggles = {
    enabled: t('Enable support'),
    floating: t('Floating chat'),
    auto_assign: t('Auto assign'),
    translate: t('Automatic translation'),
    email: t('Email alerts'),
    notify_customer: t('Notify customer by email'),
    clear: t('Remove saved secrets'),
  }
  const limits = {
    capacity: t('Concurrent chats'),
    queue_minutes: t('Queue timeout (minutes)'),
    reopen_days: t('Reopen window (days)'),
  }
  const credentials = {
    webhook: t('Webhook URL'),
    signing_secret: t('Webhook signing secret'),
    feishu: t('Feishu webhook'),
  }
  const submit = form.handleSubmit(
    () => setConfirm(true),
    () => toast.error(t('Request failed'))
  )
  const locales = INTERFACE_LANGUAGE_OPTIONS.map((l) => (
    <NativeSelectOption key={l.code} value={l.code}>
      {l.label}
    </NativeSelectOption>
  ))
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Support settings')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button type='submit' form='support-settings' disabled={save.isPending}>
          {t('Save')}
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <form
          id='support-settings'
          onSubmit={submit}
          className='mx-auto grid max-w-5xl gap-5 pb-10 text-sm [&_fieldset]:grid [&_fieldset]:gap-4 [&_fieldset]:rounded-xl [&_fieldset]:border [&_fieldset]:p-5 [&_label]:grid [&_label]:gap-1.5 [&_legend]:px-2 [&_legend]:font-semibold'
        >
          <fieldset>
            <legend>{t('Support team')}</legend>
            <div className='grid gap-3 sm:grid-cols-3'>
              {(Object.keys(toggles) as (keyof typeof toggles)[]).map((k) => (
                <Controller
                  key={k}
                  name={k}
                  control={form.control}
                  render={({ field }) => (
                    <label className='grid-cols-[auto_1fr] items-center'>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                      {toggles[k]}
                    </label>
                  )}
                />
              ))}
            </div>
            <label>
              {t('Agent user IDs (comma-separated)')}
              <Input
                placeholder='12, 24'
                {...form.register('staff')}
                aria-invalid={!!form.formState.errors.staff}
              />
            </label>
            <div className='grid gap-3 sm:grid-cols-3'>
              {(Object.keys(limits) as (keyof typeof limits)[]).map((k) => (
                <label key={k}>
                  {limits[k]}
                  <Input
                    type='number'
                    min={1}
                    {...form.register(k, { valueAsNumber: true })}
                    aria-invalid={!!form.formState.errors[k]}
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('AI assistant')}</legend>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Use a public HTTPS endpoint. For Chat Completions or Responses, enter the base URL including /v1.'
              )}
            </p>
            <div className='flex flex-wrap gap-4'>
              <label>
                {t('Customer support')}
                <NativeSelect {...form.register('mode')}>
                  <NativeSelectOption value='manual'>
                    {t('Manual only')}
                  </NativeSelectOption>
                  <NativeSelectOption value='ai'>
                    {t('AI first')}
                  </NativeSelectOption>
                  <NativeSelectOption value='human'>
                    {t('Human first')}
                  </NativeSelectOption>
                </NativeSelect>
              </label>
              <label>
                {t('Agent protocol')}
                <NativeSelect {...form.register('protocol')}>
                  <NativeSelectOption value='chat'>
                    Chat Completions
                  </NativeSelectOption>
                  <NativeSelectOption value='responses'>
                    Responses
                  </NativeSelectOption>
                  <NativeSelectOption value='custom'>
                    {t('Custom agent')}
                  </NativeSelectOption>
                </NativeSelect>
              </label>
              <label>
                {t('Agent language')}
                <NativeSelect {...form.register('agent_language')}>
                  {locales}
                </NativeSelect>
              </label>
            </div>
            <label>
              {t('AI endpoint')}
              <Input
                type='url'
                placeholder='https://api.example.com/v1'
                {...form.register('endpoint')}
              />
            </label>
            <label>
              {t('API key')}
              <PasswordInput
                placeholder={t('Keep blank to retain existing secrets')}
                autoComplete='new-password'
                {...form.register('api_key')}
              />
            </label>
            <label>
              {t('Model or agent ID')}
              <Input {...form.register('model')} />
            </label>
            <label>
              {t('Agent instructions')}
              <Textarea {...form.register('instructions')} />
            </label>
            <label>
              {t('Knowledge base')}
              <Textarea {...form.register('knowledge')} />
            </label>
          </fieldset>
          <fieldset>
            <legend>{t('Support notifications')}</legend>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Email and Webhook can be enabled together. Leave the address blank to notify the site owner.'
              )}
            </p>
            <label>
              {t('Alert email')}
              <Input type='email' {...form.register('address')} />
            </label>
            <p className='text-muted-foreground text-xs'>
              {t('Keep blank to retain existing secrets')}
            </p>
            {(Object.keys(credentials) as (keyof typeof credentials)[]).map(
              (k) => (
                <label key={k}>
                  {credentials[k]}
                  <PasswordInput
                    autoComplete='new-password'
                    {...form.register(k)}
                  />
                </label>
              )
            )}
            {form.formState.isDirty && (
              <p className='text-muted-foreground text-xs'>
                {t('Save before testing.')}
              </p>
            )}
            <div className='flex flex-wrap gap-2'>
              <Button
                type='button'
                variant='outline'
                disabled={test.isPending || form.formState.isDirty}
                onClick={() => test.mutate('ai')}
              >
                {t('Connection test')}
              </Button>
              <Button
                type='button'
                variant='outline'
                disabled={test.isPending || form.formState.isDirty}
                onClick={() => test.mutate('notify')}
              >
                {t('Test notifications')}
              </Button>
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('Multi-language replies')}</legend>
            <NativeSelect
              aria-label={t('Customer language')}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              {locales}
            </NativeSelect>
            <label>
              {t('Welcome message')}
              <Textarea
                key={`welcome-${language}`}
                {...form.register(`welcome.${language}`)}
              />
            </label>
            <label>
              {t('Reply templates (one per line)')}
              <Textarea
                key={`reply-${language}`}
                {...form.register(`replies.${language}`)}
              />
            </label>
          </fieldset>
        </form>
        <ConfirmDialog
          title={t('Support settings')}
          desc={
            form.watch('clear') ? t('Remove saved secrets') : t('Save changes?')
          }
          open={confirm}
          onOpenChange={setConfirm}
          handleConfirm={() => save.mutate(form.getValues())}
          isLoading={save.isPending}
        />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
