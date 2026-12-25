import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Paperclip, Send, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'

import {
  request,
  supportPath,
  useSupport,
  useViewer,
  type Thread,
  type Reference,
} from './api'
import { useSupportLabels } from './labels'

export function Composer(props: {
  thread?: Thread
  staff: boolean
  reference?: Reference
  onSent: (id: number) => void
  direct?: boolean
}) {
  const { t, i18n } = useTranslation(),
    cache = useQueryClient(),
    uid = useViewer()
  const { categories, num, references } = useSupportLabels()
  const thread = props.thread,
    id = thread?.id ?? 0,
    info = useSupport((s) => s.info)
  const [note, setNote] = useState(false)
  const key = `${uid}:${props.staff}:${id}:${note}:${props.reference?.value ?? ''}`
  const body = useSupport((s) => s.drafts[key] ?? '')
  const [files, setFiles] = useState<File[]>([]),
    [category, setCategory] = useState(
      { order: 'billing', task: 'task', request: 'api' }[
        props.reference?.kind ?? 'request'
      ] ?? 'api'
    )
  const [preview, setPreview] = useState(''),
    input = useRef<HTMLInputElement>(null),
    typed = useRef(0),
    nonce = useRef('')
  const change = (value: string) => {
    nonce.current = ''
    setPreview('')
    useSupport.setState((s) => ({ drafts: { ...s.drafts, [key]: value } }))
  }
  const attach = (next: File[]) => {
    if (
      files.length + next.length > 5 ||
      next.some((f) => f.size > 10 * 1024 * 1024)
    ) {
      toast.error(t('File too large or unsupported'))
      return
    }
    nonce.current = ''
    setFiles([
      ...new Map(
        [...files, ...next].map((f) => [
          `${f.name}-${f.size}-${f.lastModified}`,
          f,
        ])
      ).values(),
    ])
  }
  const send = useMutation({
    mutationFn: (direct: boolean) => {
      nonce.current ||= crypto.randomUUID()
      const message = {
        nonce: nonce.current,
        body: preview || body,
        note,
        category,
        direct,
        language: i18n.language,
        ref_kind: props.reference?.kind,
        reference: props.reference?.value,
      }
      const form = new FormData()
      form.append('message', JSON.stringify(message))
      for (const f of files) form.append('files', f)
      return request<{ id: number }>(
        supportPath(id, props.staff, id ? '/messages' : ''),
        'post',
        files.length ? form : message
      )
    },
    onSuccess: (r) => {
      change('')
      setFiles([])
      setNote(false)
      void cache.invalidateQueries({ queryKey: ['support', uid] })
      props.onSent(r.id)
    },
  })
  const translate = useMutation({
    mutationFn: () =>
      request<string>(supportPath(id, true, '/translate'), 'post', {
        text: body,
        to_customer: true,
      }),
    onSuccess: setPreview,
  })
  const busy = send.isPending || translate.isPending
  const disabled = busy || (!body.trim() && !files.length)
  let submitLabel = props.direct ? t('New ticket') : t('Start chat')
  if (id) submitLabel = t('Send')
  if (send.isError) submitLabel = t('Retry')
  const placeholder = id ? t('Type a message') : t('Describe your issue')
  const replies = (
    info?.replies?.[thread?.language ?? ''] ||
    info?.replies?.[i18n.language] ||
    info?.replies?.en ||
    ''
  )
    .split('\n')
    .filter(Boolean)
  return (
    <div className='bg-background shrink-0 space-y-2 border-t p-3'>
      {props.reference && (
        <p className='text-muted-foreground truncate text-xs'>
          {references[props.reference.kind]} · {props.reference.value}
        </p>
      )}
      {props.staff && (
        <div className='flex flex-wrap gap-1'>
          <Button
            disabled={busy}
            size='sm'
            variant={note ? 'ghost' : 'secondary'}
            onClick={() => {
              setNote(false)
              setFiles([])
              nonce.current = ''
              setPreview('')
            }}
          >
            {t('Reply to customer')}
          </Button>
          <Button
            disabled={busy}
            size='sm'
            variant={note ? 'secondary' : 'ghost'}
            onClick={() => {
              setNote(true)
              setFiles([])
              nonce.current = ''
              setPreview('')
            }}
          >
            {t('Internal note')}
          </Button>
          {!!replies.length && (
            <NativeSelect
              size='sm'
              aria-label={t('Quick replies')}
              className='max-w-40'
              value=''
              onChange={(e) => change(e.target.value)}
            >
              <NativeSelectOption value=''>
                {t('Quick replies')}
              </NativeSelectOption>
              {[...new Set(replies)].map((r) => (
                <NativeSelectOption key={r} value={r}>
                  {r}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </div>
      )}
      <Textarea
        maxLength={4000}
        disabled={busy}
        value={body}
        placeholder={note ? t('Staff only') : placeholder}
        aria-label={t('Message')}
        className='max-h-36 resize-none'
        onChange={(e) => {
          change(e.target.value)
          if (id && !note && Date.now() - typed.current > 2500) {
            typed.current = Date.now()
            void request(supportPath(id, props.staff, '/action'), 'post', {
              action: 'typing',
            }).catch(() => undefined)
          }
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault()
            attach([...e.clipboardData.files])
          }
        }}
        onKeyDown={(e) => {
          if (
            (e.metaKey || e.ctrlKey) &&
            e.key === 'Enter' &&
            !e.nativeEvent.isComposing &&
            !disabled
          ) {
            send.mutate(!!props.direct)
          }
        }}
      />
      {preview && (
        <div className='bg-muted max-h-32 overflow-y-auto rounded-lg p-2 text-sm whitespace-pre-wrap'>
          <strong>{t('Translation preview')}</strong>
          <Button
            size='icon-xs'
            variant='ghost'
            aria-label={t('Cancel')}
            onClick={() => setPreview('')}
          >
            <X />
          </Button>
          <p>{preview}</p>
        </div>
      )}
      {files.map((f, i) => (
        <Button
          key={`${f.name}-${f.lastModified}-${f.size}`}
          variant='secondary'
          size='xs'
          disabled={busy}
          className='max-w-full'
          onClick={() => {
            nonce.current = ''
            setFiles(files.filter((_, index) => index !== i))
          }}
        >
          <span className='truncate'>{f.name}</span>
          <X />
        </Button>
      ))}
      <div className='flex flex-wrap items-center gap-1.5'>
        <Input
          type='file'
          ref={input}
          className='hidden'
          accept='.png,.jpg,.jpeg,.webp,.pdf,.txt,.log,.json'
          multiple
          onChange={(e) => {
            attach([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        <Button
          aria-label={t('Attach file')}
          title={t('Attachment limit: 10 MB')}
          variant='ghost'
          size='icon-sm'
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <Paperclip />
        </Button>
        {!id && (
          <NativeSelect
            aria-label={t('Issue category')}
            size='sm'
            className='max-w-44'
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {Object.entries(categories).map(([v, label]) => (
              <NativeSelectOption key={v} value={v}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
        <span className='text-muted-foreground me-auto text-xs'>
          {num(body.length)}/{num(4000)}
        </span>
        {!id && <div className='basis-full' />}
        {props.staff && info?.translate && !note && body && !preview && (
          <Button
            variant='outline'
            size='sm'
            disabled={busy}
            onClick={() => translate.mutate()}
          >
            {t('Translate reply')}
          </Button>
        )}
        {!id && !props.direct && (
          <Button
            size='sm'
            variant='outline'
            className='ms-auto'
            disabled={disabled}
            onClick={() => send.mutate(true)}
          >
            {t('New ticket')}
          </Button>
        )}
        <Button
          size='sm'
          disabled={disabled}
          className={props.direct ? 'ms-auto' : undefined}
          onClick={() => send.mutate(!!props.direct)}
        >
          <Send />
          {submitLabel}
        </Button>
      </div>
      {!id && (
        <p className='text-muted-foreground text-xs'>
          {t('Do not share passwords or API keys.')}{' '}
          {info?.external_ai &&
            t(
              'Requests and replies may be sent to the configured AI provider.'
            )}
        </p>
      )}
    </div>
  )
}
