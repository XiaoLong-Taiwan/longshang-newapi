/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Combobox } from '@/components/ui/combobox'
import { FieldGroup } from '@/components/ui/field'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

import type { ChannelFormValues } from '../lib/channel-form'

export function PublicHealthSettings(props: {
  models: string[]
  disabled: boolean
  supported: boolean
}) {
  const { t } = useTranslation()
  const form = useFormContext<ChannelFormValues>()
  const enabled = useWatch({ control: form.control, name: 'health_enabled' })

  return (
    <FieldGroup className='gap-4'>
      <FormField
        control={form.control}
        name='health_enabled'
        render={({ field }) => (
          <FormItem className='flex items-center justify-between gap-4'>
            <div className='flex flex-col gap-1'>
              <FormLabel>{t('Public health monitoring')}</FormLabel>
              <FormDescription>
                {props.supported
                  ? t(
                      'The alias and selected model are public. Monitoring prioritizes requests across all models on this channel. Every 5 minutes, the system sends a small request to the selected model only if the channel received no requests in the previous 5 minutes. Image generation models use real traffic only. Idle checks may incur upstream charges and do not affect Auto Ban.'
                    )
                  : t('This channel type does not support health checks.')}
              </FormDescription>
            </div>
            <FormControl>
              <Switch
                checked={field.value === true}
                disabled={props.disabled || (!props.supported && !enabled)}
                onCheckedChange={(checked) => {
                  field.onChange(checked)
                  if (checked) return
                  form.setValue('health_name', '', { shouldDirty: true })
                  form.setValue('health_model', '', { shouldDirty: true })
                  form.clearErrors(['health_name', 'health_model'])
                }}
              />
            </FormControl>
          </FormItem>
        )}
      />
      {enabled && (
        <div className='grid min-w-0 items-start gap-4 sm:grid-cols-2'>
          <FormField
            control={form.control}
            name='health_name'
            render={({ field }) => (
              <FormItem className='min-w-0'>
                <FormLabel>{t('Public alias')}</FormLabel>
                <FormControl>
                  <Input {...field} disabled={props.disabled} aria-required />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='health_model'
            render={({ field }) => (
              <FormItem className='min-w-0'>
                <FormLabel>{t('Idle check model')}</FormLabel>
                <FormControl>
                  <Combobox
                    ref={field.ref}
                    options={Array.from(new Set(props.models), (model) => ({
                      value: model,
                      label: model,
                    }))}
                    value={field.value}
                    onValueChange={field.onChange}
                    onBlur={field.onBlur}
                    placeholder={
                      props.models.length
                        ? t('Search models...')
                        : t('No models available')
                    }
                    emptyText={t('No models found')}
                    disabled={props.disabled || !props.models.length}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      )}
    </FieldGroup>
  )
}
