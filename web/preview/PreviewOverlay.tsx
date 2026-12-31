import { MockControls } from '@ordoeden/preview-kit/mock'
import { Review } from '@ordoeden/preview-kit/review'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

import type { PreviewMock } from './mock'

import './overlay.css'

export function PreviewOverlay(props: { mock: PreviewMock }) {
  const { t } = useTranslation()
  return (
    <div className='vibe-preview-toolbar' data-preview-tools='toolbar'>
      <Review />
      <Collapsible className='vibe-preview-mock'>
        <CollapsibleTrigger render={<Button variant='secondary' size='sm' />}>
          Mock
        </CollapsibleTrigger>
        <CollapsibleContent className='vibe-preview-mock-panel' keepMounted>
          <MockControls adapter={props.mock}>
            <label>
              {t('Role')}
              <NativeSelect
                size='sm'
                value={props.mock.role}
                onChange={(event) =>
                  props.mock.setRole(
                    event.target.value === 'customer' ? 'customer' : 'staff'
                  )
                }
              >
                <NativeSelectOption value='staff'>
                  {t('Customer support')}
                </NativeSelectOption>
                <NativeSelectOption value='customer'>
                  {t('User')}
                </NativeSelectOption>
              </NativeSelect>
            </label>
          </MockControls>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
