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
import { useId, useState } from 'react'
import { useFormContext, useFormState, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { PasswordInput } from '@/components/password-input'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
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
import { Textarea } from '@/components/ui/textarea'

import {
  SettingsFormGrid,
  SettingsSwitchField,
} from '../components/settings-form-layout'
import {
  NOTIFICATION_TEMPLATE_VARIABLES,
  TEMPLATE_BODY_LIMIT,
  TEMPLATE_TITLE_LIMIT,
  type SiteNotificationsFormValues,
} from './lib/site-notifications-schema'
import {
  NOTIFICATION_EVENTS,
  type NotificationEvent,
  type NotificationTestRequest,
} from './site-notifications-api'

type SiteNotificationDestinationFieldsProps = {
  index: number
  locked: boolean
  testDisabled: boolean
  testingId?: string
  onTest: (request: NotificationTestRequest) => void
  onRemove: (index: number) => void
}

export function SiteNotificationDestinationFields(
  props: SiteNotificationDestinationFieldsProps
) {
  const { t } = useTranslation()
  const form = useFormContext<SiteNotificationsFormValues>()
  const labelId = useId()
  const path = `destinations.${props.index}` as const
  const [testEvent, setTestEvent] = useState<NotificationEvent>('test')
  const templateLabels = {
    announcement: t('Announcements'),
    request_error: t('Request errors'),
    test: t('Test message'),
  }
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
  const cannotTest = !id || !hasSavedCredential || props.testDisabled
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
        <div className='flex flex-wrap items-center gap-2'>
          <NativeSelect
            size='sm'
            aria-label={t('Test notification event')}
            value={testEvent}
            disabled={cannotTest}
            onChange={(change) => {
              const selected = NOTIFICATION_EVENTS.find(
                (event) => event === change.target.value
              )
              if (selected) setTestEvent(selected)
            }}
          >
            {NOTIFICATION_EVENTS.map((event) => (
              <NativeSelectOption key={event} value={event}>
                {templateLabels[event]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Button
            type='button'
            size='sm'
            variant='outline'
            disabled={cannotTest}
            onClick={() =>
              props.onTest(
                testEvent === 'test' ? { id } : { id, event: testEvent }
              )
            }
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
      <NotificationTemplateFields index={props.index} labels={templateLabels} />
    </fieldset>
  )
}

function NotificationTemplateFields(props: {
  index: number
  labels: Record<NotificationEvent, string>
}) {
  const { t } = useTranslation()
  const form = useFormContext<SiteNotificationsFormValues>()
  const [open, setOpen] = useState(false)
  const path = `destinations.${props.index}.templates` as const
  const { errors, submitCount } = useFormState({
    control: form.control,
    name: path,
  })
  const [lastSubmitCount, setLastSubmitCount] = useState(submitCount)
  if (submitCount !== lastSubmitCount) {
    setLastSubmitCount(submitCount)
    if (errors.destinations?.[props.index]?.templates) setOpen(true)
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger
        render={<Button type='button' variant='outline' size='sm' />}
      >
        {t('Notification templates')}
      </CollapsibleTrigger>
      <CollapsibleContent className='mt-3 space-y-4'>
        <p className='text-muted-foreground text-sm'>
          {t(
            'Leave either field blank to use its default. Titles allow up to {{titleLimit}} characters and bodies up to {{bodyLimit}}.',
            { titleLimit: TEMPLATE_TITLE_LIMIT, bodyLimit: TEMPLATE_BODY_LIMIT }
          )}
        </p>
        <div className='text-muted-foreground flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm'>
          <span>{t('Template variables:')}</span>
          {NOTIFICATION_TEMPLATE_VARIABLES.map((variable) => (
            <code key={variable}>{`{{${variable}}}`}</code>
          ))}
        </div>
        {NOTIFICATION_EVENTS.map((event) => (
          <fieldset
            key={event}
            className='min-w-0 space-y-3 rounded-md border p-3'
          >
            <legend className='px-1 text-sm font-medium'>
              {props.labels[event]}
            </legend>
            <FormField
              control={form.control}
              name={`${path}.${event}.title`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Template title')}</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name={`${path}.${event}.body`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Template body')}</FormLabel>
                  <FormControl>
                    <Textarea {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </fieldset>
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}
