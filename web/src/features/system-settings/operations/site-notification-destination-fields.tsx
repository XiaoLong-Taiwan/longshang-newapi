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
import { useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'

import {
  SettingsFormGrid,
  SettingsSwitchField,
} from '../components/settings-form-layout'
import {
  NOTIFICATION_TEMPLATE_VARIABLES,
  previewNotificationTemplate,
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
  const useEmbeds = useWatch({
    control: form.control,
    name: `${path}.use_embeds`,
  })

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
      {platform === 'discord' && (
        <FormField
          control={form.control}
          name={`${path}.use_embeds`}
          render={({ field }) => (
            <FormItem>
              <SettingsSwitchField
                controlId={`${labelId}-use-embeds`}
                checked={field.value}
                onCheckedChange={field.onChange}
                label={t('Display notifications as embeds')}
                description={t(
                  'Discord embeds show labeled fields. Plain text joins details on one line with “ · ”.'
                )}
                disabled={props.locked}
              />
            </FormItem>
          )}
        />
      )}
      {platform === 'discord' && !useEmbeds && (
        <p className='text-muted-foreground text-sm'>
          {t(
            'Plain-text messages have a 2,000-character limit. Longer notices are split into consecutive messages.'
          )}
        </p>
      )}
      <NotificationTemplateFields
        index={props.index}
        labels={templateLabels}
        plainDiscord={platform === 'discord' && !useEmbeds}
        locked={props.locked}
      />
    </fieldset>
  )
}

function NotificationTemplateFields(props: {
  index: number
  labels: Record<NotificationEvent, string>
  plainDiscord: boolean
  locked: boolean
}) {
  const { t } = useTranslation()
  const form = useFormContext<SiteNotificationsFormValues>()
  const [open, setOpen] = useState(false)
  const [activeEvent, setActiveEvent] =
    useState<NotificationEvent>('announcement')
  const path = `destinations.${props.index}.templates` as const
  const { errors, submitCount } = useFormState({
    control: form.control,
    name: path,
  })
  const [lastSubmitCount, setLastSubmitCount] = useState(submitCount)
  if (submitCount !== lastSubmitCount) {
    setLastSubmitCount(submitCount)
    const templateErrors = errors.destinations?.[props.index]?.templates
    const invalidEvent = NOTIFICATION_EVENTS.find(
      (event) => templateErrors?.[event]
    )
    if (invalidEvent) {
      setOpen(true)
      if (!templateErrors?.[activeEvent]) setActiveEvent(invalidEvent)
    }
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
        <Tabs
          value={activeEvent}
          onValueChange={(value) => {
            const event = NOTIFICATION_EVENTS.find((event) => event === value)
            if (event) setActiveEvent(event)
          }}
        >
          <TabsList
            aria-label={t('Notification templates')}
            className='max-w-full justify-start overflow-x-auto'
          >
            {NOTIFICATION_EVENTS.map((event) => (
              <TabsTrigger key={event} value={event} disabled={props.locked}>
                {props.labels[event]}
              </TabsTrigger>
            ))}
          </TabsList>
          {NOTIFICATION_EVENTS.map((event) => (
            <TabsContent key={event} value={event} className='min-w-0'>
              {event === activeEvent && (
                <NotificationTemplateEditor
                  path={`${path}.${event}`}
                  event={event}
                  plainDiscord={props.plainDiscord}
                />
              )}
            </TabsContent>
          ))}
        </Tabs>
      </CollapsibleContent>
    </Collapsible>
  )
}

function NotificationTemplateEditor(props: {
  path: `destinations.${number}.templates.${NotificationEvent}`
  event: NotificationEvent
  plainDiscord: boolean
}) {
  const { t } = useTranslation()
  const form = useFormContext<SiteNotificationsFormValues>()
  const lastFocused = useRef<'title' | 'body'>('body')
  const titleInput = useRef<HTMLInputElement | null>(null)
  const bodyInput = useRef<HTMLTextAreaElement | null>(null)
  const previewLabel = useId()
  const [title, body] = useWatch({
    control: form.control,
    name: [`${props.path}.title`, `${props.path}.body`],
  })
  const preview = previewNotificationTemplate(
    props.event,
    { title, body },
    props.plainDiscord
  )

  function insertVariable(token: string): void {
    const target = lastFocused.current
    const input = target === 'title' ? titleInput.current : bodyInput.current
    if (!input) return
    const { value, selectionStart, selectionEnd } = input
    const start = selectionStart ?? value.length
    const end = selectionEnd ?? start
    const nextValue = value.slice(0, start) + token + value.slice(end)
    flushSync(() => {
      form.setValue(`${props.path}.${target}`, nextValue, {
        shouldDirty: true,
        shouldValidate: form.formState.isSubmitted,
      })
    })
    input.focus()
    input.setSelectionRange(start + token.length, start + token.length)
  }

  function resetTemplate(): void {
    const options = {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    }
    form.setValue(`${props.path}.title`, '', options)
    form.setValue(`${props.path}.body`, '', options)
  }

  return (
    <div className='min-w-0 space-y-3 rounded-md border p-3'>
      <FormField
        control={form.control}
        name={`${props.path}.title`}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('Template title')}</FormLabel>
            <FormControl>
              <Input
                {...field}
                ref={(input) => {
                  field.ref(input)
                  titleInput.current = input
                }}
                onFocus={() => {
                  lastFocused.current = 'title'
                }}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name={`${props.path}.body`}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('Template body')}</FormLabel>
            <FormControl>
              <Textarea
                {...field}
                ref={(input) => {
                  field.ref(input)
                  bodyInput.current = input
                }}
                onFocus={() => {
                  lastFocused.current = 'body'
                }}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <p className='text-muted-foreground text-sm'>
        {t(
          'Select a variable to insert it into the last focused field, or the body by default.'
        )}
      </p>
      <div
        className='flex flex-wrap gap-2'
        role='group'
        aria-label={t('Template variables:')}
      >
        {NOTIFICATION_TEMPLATE_VARIABLES.map((variable) => {
          const token = `{{${variable}}}`
          return (
            <Button
              key={variable}
              type='button'
              variant='outline'
              size='xs'
              onClick={() => insertVariable(token)}
            >
              <code>{token}</code>
            </Button>
          )
        })}
      </div>
      <Button
        type='button'
        variant='outline'
        size='sm'
        disabled={!title && !body}
        onClick={resetTemplate}
      >
        {t('Reset to default')}
      </Button>
      <section
        aria-labelledby={previewLabel}
        className='bg-muted/50 space-y-2 rounded-md p-3 wrap-anywhere'
      >
        <h4
          id={previewLabel}
          className='text-muted-foreground text-sm font-medium'
        >
          {t('Live sample preview')}
        </h4>
        {preview.messages ? (
          preview.messages.map(({ offset, content }) => (
            <p key={offset} className='wrap-anywhere whitespace-pre-wrap'>
              {content}
            </p>
          ))
        ) : (
          <>
            <p className='font-semibold whitespace-pre-wrap'>{preview.title}</p>
            <p className='whitespace-pre-wrap'>{preview.body}</p>
          </>
        )}
      </section>
    </div>
  )
}
