import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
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
import { Field, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  convertDetectedLanguage,
  INTERFACE_LANGUAGE_OPTIONS,
  normalizeInterfaceLanguage,
} from '@/i18n/languages'

import { request, useViewer } from './api'
import { SupportSelect } from './SupportSelect'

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
    [language, setLanguage] = useState(() =>
      normalizeInterfaceLanguage(i18n.resolvedLanguage || i18n.language)
    )
  const id = useId()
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
  const locales = INTERFACE_LANGUAGE_OPTIONS.map((language) => ({
    value: language.code,
    label: language.label,
  }))
  const savedLanguage = props.config.agent_language
  const savedLanguageCode = convertDetectedLanguage(savedLanguage)
  const agentLocales: { value: string; label: string }[] = locales.map(
    (language) => ({
      ...language,
      value:
        language.value === savedLanguageCode ? savedLanguage : language.value,
    })
  )
  if (
    savedLanguage &&
    !agentLocales.some((language) => language.value === savedLanguage)
  ) {
    agentLocales.unshift({ value: savedLanguage, label: savedLanguage })
  }
  const aiFields = [
    {
      name: 'mode',
      label: t('Customer support'),
      items: [
        { value: 'manual', label: t('Manual only') },
        { value: 'ai', label: t('AI first') },
        { value: 'human', label: t('Human first') },
      ],
    },
    {
      name: 'protocol',
      label: t('Agent protocol'),
      items: [
        { value: 'chat', label: 'Chat Completions' },
        { value: 'responses', label: 'Responses' },
        { value: 'custom', label: t('Custom agent') },
      ],
    },
    { name: 'agent_language', label: t('Agent language'), items: agentLocales },
  ] as const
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
          className='mx-auto grid max-w-5xl gap-5 pb-10 text-sm'
        >
          <FieldSet className='min-w-0 rounded-xl border p-4 sm:p-5'>
            <FieldLegend variant='label' className='px-2'>
              {t('Support team')}
            </FieldLegend>
            <div className='grid gap-3 sm:grid-cols-3'>
              {(Object.keys(toggles) as (keyof typeof toggles)[]).map((k) => (
                <Controller
                  key={k}
                  name={k}
                  control={form.control}
                  render={({ field }) => (
                    <Label className='flex items-center gap-2 leading-snug'>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                      {toggles[k]}
                    </Label>
                  )}
                />
              ))}
            </div>
            <Label className='grid gap-1.5 leading-snug'>
              {t('Agent user IDs (comma-separated)')}
              <Input
                placeholder='12, 24'
                {...form.register('staff')}
                aria-invalid={!!form.formState.errors.staff}
              />
            </Label>
            <div className='grid gap-3 sm:grid-cols-3'>
              {(Object.keys(limits) as (keyof typeof limits)[]).map((k) => (
                <Label key={k} className='grid gap-1.5 leading-snug'>
                  {limits[k]}
                  <Input
                    type='number'
                    min={1}
                    {...form.register(k, { valueAsNumber: true })}
                    aria-invalid={!!form.formState.errors[k]}
                  />
                </Label>
              ))}
            </div>
          </FieldSet>
          <FieldSet className='min-w-0 rounded-xl border p-4 sm:p-5'>
            <FieldLegend variant='label' className='px-2'>
              {t('AI assistant')}
            </FieldLegend>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Use a public HTTPS endpoint. For Chat Completions or Responses, enter the base URL including /v1.'
              )}
            </p>
            <div className='grid items-end gap-3 sm:grid-cols-3'>
              {aiFields.map((item) => (
                <Controller
                  key={item.name}
                  name={item.name}
                  control={form.control}
                  render={({ field }) => (
                    <Field className='min-w-0 gap-1.5'>
                      <FieldLabel htmlFor={`${id}-${item.name}`}>
                        {item.label}
                      </FieldLabel>
                      <SupportSelect
                        id={`${id}-${item.name}`}
                        label={item.label}
                        size='default'
                        className='w-full min-w-0'
                        items={item.items}
                        name={field.name}
                        value={field.value}
                        onValueChange={field.onChange}
                        onBlur={field.onBlur}
                        triggerRef={field.ref}
                      />
                    </Field>
                  )}
                />
              ))}
            </div>
            <Label className='grid gap-1.5 leading-snug'>
              {t('AI endpoint')}
              <Input
                type='url'
                placeholder='https://api.example.com/v1'
                {...form.register('endpoint')}
              />
            </Label>
            <Label className='grid gap-1.5 leading-snug'>
              {t('API key')}
              <PasswordInput
                placeholder={t('Leave blank to keep the saved key')}
                autoComplete='new-password'
                {...form.register('api_key')}
              />
            </Label>
            <Label className='grid gap-1.5 leading-snug'>
              {t('Model or agent ID')}
              <Input {...form.register('model')} />
            </Label>
            <Label className='grid gap-1.5 leading-snug'>
              {t('Agent instructions')}
              <Textarea {...form.register('instructions')} />
            </Label>
            <Label className='grid gap-1.5 leading-snug'>
              {t('Knowledge base')}
              <Textarea {...form.register('knowledge')} />
            </Label>
          </FieldSet>
          <FieldSet className='min-w-0 rounded-xl border p-4 sm:p-5'>
            <FieldLegend variant='label' className='px-2'>
              {t('Support notifications')}
            </FieldLegend>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Email and Webhook can be enabled together. Leave the address blank to notify the site owner.'
              )}
            </p>
            <Label className='grid gap-1.5 leading-snug'>
              {t('Alert email')}
              <Input type='email' {...form.register('address')} />
            </Label>
            <p className='text-muted-foreground text-xs'>
              {t('Keep blank to retain existing secrets')}
            </p>
            {(Object.keys(credentials) as (keyof typeof credentials)[]).map(
              (k) => (
                <Label key={k} className='grid gap-1.5 leading-snug'>
                  {credentials[k]}
                  <PasswordInput
                    autoComplete='new-password'
                    {...form.register(k)}
                  />
                </Label>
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
          </FieldSet>
          <FieldSet className='min-w-0 rounded-xl border p-4 sm:p-5'>
            <FieldLegend variant='label' className='px-2'>
              {t('Multi-language replies')}
            </FieldLegend>
            <Field className='w-full max-w-xs gap-1.5'>
              <FieldLabel htmlFor={`${id}-customer-language`}>
                {t('Customer language')}
              </FieldLabel>
              <SupportSelect
                id={`${id}-customer-language`}
                label={t('Customer language')}
                size='default'
                className='w-full min-w-0'
                items={locales}
                value={language}
                onValueChange={setLanguage}
              />
            </Field>
            <Label className='grid gap-1.5 leading-snug'>
              {t('Welcome message')}
              <Textarea
                key={`welcome-${language}`}
                {...form.register(`welcome.${language}`)}
              />
            </Label>
            <Label className='grid gap-1.5 leading-snug'>
              {t('Reply templates (one per line)')}
              <Textarea
                key={`reply-${language}`}
                {...form.register(`replies.${language}`)}
              />
            </Label>
          </FieldSet>
          <Controller
            name='clear'
            control={form.control}
            render={({ field }) => (
              <div className='border-destructive/30 bg-destructive/5 flex items-start gap-3 rounded-xl border p-4'>
                <TriangleAlert
                  className='text-destructive mt-0.5 size-4 shrink-0'
                  aria-hidden='true'
                />
                <div className='min-w-0 flex-1 space-y-1'>
                  <Label
                    htmlFor={`${id}-clear`}
                    className='text-destructive leading-snug'
                  >
                    {t('Remove saved secrets')}
                  </Label>
                  <p
                    id={`${id}-clear-description`}
                    className='text-muted-foreground text-xs'
                  >
                    {t('This action cannot be undone.')}
                  </p>
                </div>
                <Switch
                  id={`${id}-clear`}
                  aria-describedby={`${id}-clear-description`}
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              </div>
            )}
          />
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
