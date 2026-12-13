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
import { Send, Trash2 } from 'lucide-react'
import { useId } from 'react'
import { useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { PasswordInput } from '@/components/password-input'
import { Button } from '@/components/ui/button'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

import {
  SettingsFormGrid,
  SettingsSwitchField,
} from '../components/settings-form-layout'
import type { SiteNotificationsFormValues } from './lib/site-notifications-schema'

type SiteNotificationDestinationFieldsProps = {
  index: number
  locked: boolean
  testDisabled: boolean
  testingId?: string
  onTest: (id: string) => void
  onRemove: (index: number) => void
}

export function SiteNotificationDestinationFields(
  props: SiteNotificationDestinationFieldsProps
) {
  const { t } = useTranslation()
  const form = useFormContext<SiteNotificationsFormValues>()
  const labelId = useId()
  const path = `destinations.${props.index}` as const
  const [id, name, platform, savedCredentialPlatform] = useWatch({
    control: form.control,
    name: [
      `${path}.id`,
      `${path}.name`,
      `${path}.platform`,
      `${path}.savedCredentialPlatform`,
    ],
  })
  const isTelegram = platform === 'telegram'
  const hasSavedCredential = savedCredentialPlatform === platform
  const isTesting = Boolean(id && props.testingId === id)
  const toggles = [
    { field: 'enabled', label: t('Enabled') },
    { field: 'announcements', label: t('Announcement sync') },
    { field: 'request_errors', label: t('Request errors') },
  ] as const

  return (
    <fieldset
      aria-labelledby={labelId}
      className='flex min-w-0 flex-col gap-4 rounded-xl border p-4'
      disabled={props.locked}
    >
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h3 id={labelId} className='min-w-0 text-sm font-semibold break-words'>
          {name.trim() || t('Notification destination')}
        </h3>
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            size='sm'
            variant='outline'
            disabled={!id || !hasSavedCredential || props.testDisabled}
            onClick={() => props.onTest(id)}
          >
            <Send data-icon='inline-start' aria-hidden='true' />
            {isTesting ? t('Sending...') : t('Send test notification')}
          </Button>
          <Button
            type='button'
            size='sm'
            variant='ghost'
            onClick={() => props.onRemove(props.index)}
          >
            <Trash2 data-icon='inline-start' aria-hidden='true' />
            {t('Remove')}
          </Button>
        </div>
      </div>
      <SettingsFormGrid className='gap-y-4'>
        <FormField
          control={form.control}
          name={`${path}.name`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Name')}</FormLabel>
              <FormControl>
                <Input {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name={`${path}.platform`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Platform')}</FormLabel>
              <FormControl>
                <NativeSelect
                  {...field}
                  className='w-full'
                  onChange={(event) => {
                    field.onChange(event)
                    form.setValue(`${path}.secret`, '', { shouldDirty: true })
                    form.clearErrors([`${path}.secret`, `${path}.chat_id`])
                  }}
                >
                  <NativeSelectOption value='discord'>
                    {t('Discord')}
                  </NativeSelectOption>
                  <NativeSelectOption value='telegram'>
                    {t('Telegram')}
                  </NativeSelectOption>
                </NativeSelect>
              </FormControl>
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name={`${path}.secret`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>
                {isTelegram ? t('Bot Token') : t('Webhook URL')}
              </FormLabel>
              <FormControl>
                <PasswordInput
                  key={platform}
                  {...field}
                  disabled={props.locked}
                  autoComplete='new-password'
                />
              </FormControl>
              {hasSavedCredential && (
                <FormDescription>
                  {t('Leave blank to keep the existing credential')}
                </FormDescription>
              )}
              <FormMessage />
            </FormItem>
          )}
        />
        {isTelegram && (
          <FormField
            control={form.control}
            name={`${path}.chat_id`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Chat ID')}</FormLabel>
                <FormControl>
                  <Input {...field} autoComplete='off' />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}
      </SettingsFormGrid>
      <div className='divide-border divide-y border-t pt-1'>
        {toggles.map((toggle) => (
          <FormField
            key={toggle.field}
            control={form.control}
            name={`${path}.${toggle.field}`}
            render={({ field }) => (
              <SettingsSwitchField
                controlId={`${labelId}-${toggle.field}`}
                checked={field.value}
                onCheckedChange={field.onChange}
                label={toggle.label}
                disabled={props.locked}
              />
            )}
          />
        ))}
      </div>
    </fieldset>
  )
}
