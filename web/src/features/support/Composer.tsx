import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Paperclip, Send, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { v4 as uuidv4 } from 'uuid'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'

import {
  request,
  supportPath,
  useSupport,
  useViewer,
  type Thread,
  type Reference,
} from './api'
import { useSupportLabels } from './labels'
import { SupportSelect } from './SupportSelect'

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
      nonce.current ||= uuidv4()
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
  const direct = !!props.direct
  const retryDirect = send.isError && send.variables
  let submitLabel = props.direct ? t('New ticket') : t('Start chat')
  if (id) submitLabel = t('Send')
  if (send.isError && (id || direct || !retryDirect)) submitLabel = t('Retry')
  const placeholder = id ? t('Type a message') : t('Describe your issue')
  const replies = (
    info?.replies?.[thread?.language ?? ''] ||
    info?.replies?.[i18n.resolvedLanguage || i18n.language] ||
    info?.replies?.en ||
    ''
  )
    .split('\n')
    .filter(Boolean)
  const replyItems = [...new Set(replies)].map((reply) => ({
    value: reply,
    label: reply,
  }))
  const categoryItems = Object.entries(categories).map(([value, label]) => ({
    value,
    label,
  }))
  return (
    <div
      className={cn(
        'min-w-0 shrink-0 space-y-2.5 px-4 py-3',
        id > 0 && 'bg-background border-t'
      )}
    >
      {props.reference && (
        <p className='text-muted-foreground truncate text-xs'>
          {references[props.reference.kind]} · {props.reference.value}
        </p>
      )}
      {props.staff && (
        <div className='flex flex-wrap items-center gap-2'>
          <ToggleGroup
            disabled={busy}
            size='sm'
            variant='outline'
            aria-label={t('Message')}
            value={[note ? 'note' : 'reply']}
            onValueChange={(values) => {
              if (!values.length) return
              setNote(values[0] === 'note')
              setFiles([])
              nonce.current = ''
              setPreview('')
            }}
            className='max-w-full min-w-0'
          >
            <ToggleGroupItem value='reply' className='min-w-0 shrink'>
              <span className='truncate'>{t('Reply to customer')}</span>
            </ToggleGroupItem>
            <ToggleGroupItem value='note' className='min-w-0 shrink'>
              <span className='truncate'>{t('Internal note')}</span>
            </ToggleGroupItem>
          </ToggleGroup>
          {replyItems.length > 0 && (
            <SupportSelect
              label={t('Quick replies')}
              placeholder={t('Quick replies')}
              className='max-w-36'
              items={replyItems}
              value={null}
              disabled={busy}
              onValueChange={change}
            />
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
            e.keyCode !== 229 &&
            !disabled
          ) {
            e.preventDefault()
            send.mutate(send.isError ? send.variables : direct)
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
      {files.length > 0 && (
        <div className='flex flex-wrap gap-1.5'>
          {files.map((file, index) => (
            <Button
              key={`${file.name}-${file.lastModified}-${file.size}`}
              variant='secondary'
              size='xs'
              disabled={busy}
              className='max-w-full'
              aria-label={`${t('Remove attachment')}: ${file.name}`}
              title={file.name}
              onClick={() => {
                nonce.current = ''
                setFiles(files.filter((_, i) => i !== index))
              }}
            >
              <span className='truncate'>{file.name}</span>
              <X aria-hidden='true' />
            </Button>
          ))}
        </div>
      )}
      <div className='flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5'>
        <div
          className={cn(
            'flex max-w-full min-w-0 items-center gap-1',
            !id && 'flex-[1_1_10rem]'
          )}
        >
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
            <Paperclip aria-hidden='true' />
          </Button>
          {!id && (
            <SupportSelect
              label={t('Issue category')}
              className='w-26 min-w-0 text-[0.8rem]'
              items={categoryItems}
              value={category}
              disabled={busy}
              onValueChange={setCategory}
            />
          )}
          <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
            {num(body.length)}/{num(4000)}
          </span>
        </div>
        <div className='ms-auto flex max-w-full flex-wrap items-center justify-end gap-1.5'>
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
              className='h-auto min-h-7 max-w-full py-1 wrap-anywhere whitespace-normal'
              disabled={disabled}
              onClick={() => send.mutate(true)}
            >
              {retryDirect ? t('Retry') : t('New ticket')}
            </Button>
          )}
          <Button
            size='sm'
            className='h-auto min-h-7 max-w-full py-1 wrap-anywhere whitespace-normal'
            disabled={disabled}
            onClick={() => send.mutate(direct)}
          >
            <Send aria-hidden='true' />
            <span className='min-w-0'>{submitLabel}</span>
          </Button>
        </div>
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
