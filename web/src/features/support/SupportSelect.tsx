import type { Ref } from 'react'

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

type SupportSelectProps<Value extends string | number> = {
  items: readonly { value: Value; label: string }[]
  value: Value | null
  onValueChange: (value: Value) => void
  label: string
  placeholder?: string
  size?: 'sm' | 'default'
  className?: string
  disabled?: boolean
  name?: string
  id?: string
  triggerRef?: Ref<HTMLButtonElement>
  onBlur?: () => void
}

export function SupportSelect<Value extends string | number>(
  props: SupportSelectProps<Value>
) {
  // Keep the surrounding surface in charge of scroll locking and focus.
  return (
    <Select<Value>
      items={props.items}
      value={props.value}
      name={props.name}
      disabled={props.disabled}
      modal={false}
      onValueChange={(value) => {
        if (value !== null) props.onValueChange(value)
      }}
    >
      <SelectTrigger
        id={props.id}
        ref={props.triggerRef}
        onBlur={props.onBlur}
        size={props.size ?? 'sm'}
        className={props.className}
        aria-label={props.label}
      >
        <span className='min-w-0 flex-1'>
          <SelectValue
            placeholder={props.placeholder}
            className='block truncate'
          />
        </span>
      </SelectTrigger>
      <SelectContent
        align='start'
        alignItemWithTrigger={false}
        className='w-max max-w-[min(24rem,var(--available-width))] min-w-[max(9rem,var(--anchor-width))]'
      >
        <SelectGroup>
          {props.items.map((item) => (
            <SelectItem
              key={item.value}
              value={item.value}
              className='*:data-[slot=select-item-text]:min-w-0 *:data-[slot=select-item-text]:shrink'
            >
              <span className='min-w-0 [overflow-wrap:anywhere] whitespace-normal'>
                {item.label}
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
