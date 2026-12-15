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
import type { TFunction } from 'i18next'
import { z } from 'zod'

import {
  NOTIFICATION_EVENTS,
  type NotificationDestination,
  type NotificationDestinationUpdate,
  type NotificationEvent,
} from '../site-notifications-api'

const platform = z.enum(['discord', 'telegram'])
export const MAX_NOTIFICATION_DESTINATIONS = 30
export const TEMPLATE_TITLE_LIMIT = 256
export const TEMPLATE_BODY_LIMIT = 4096
export const NOTIFICATION_TEMPLATE_VARIABLES = [
  'content',
  'method',
  'route',
  'request_id',
  'status',
  'channel_id',
  'channel_name',
  'upstream',
  'upstream_status',
  'upstream_type',
  'model',
  'error_code',
] as const
const templateVariables = new Set<string>(NOTIFICATION_TEMPLATE_VARIABLES)

// Mirror the server's built-in templates and saved test samples.
const TEMPLATE_PREVIEW_SAMPLES: Record<
  NotificationEvent,
  {
    title: string
    body: string
    values: ReadonlyMap<string, string>
  }
> = {
  announcement: {
    title: 'Site announcement',
    body: '{{content}}',
    values: new Map([['content', 'This is a sample site announcement.']]),
  },
  request_error: {
    title: 'API request error',
    body: `Method: {{method}}
Route: {{route}}
Request ID: {{request_id}}
Status: {{status}}
Channel ID: {{channel_id}}
Channel name: {{channel_name}}
Upstream: {{upstream}}
Upstream status: {{upstream_status}}
Upstream type: {{upstream_type}}
Model: {{model}}
Error code: {{error_code}}`,
    values: new Map([
      ['method', 'POST'],
      ['route', '/v1/chat/completions'],
      ['request_id', 'example-request-id'],
      ['status', '502'],
      ['channel_id', '1'],
      ['channel_name', 'Example channel'],
      ['upstream', 'Example provider'],
      ['upstream_status', '503'],
      ['upstream_type', 'server_error'],
      ['model', 'example-model'],
      ['error_code', 'upstream_error'],
    ]),
  },
  test: {
    title: 'Site notification test',
    body: '{{content}}',
    values: new Map([['content', 'This is a test notification.']]),
  },
}

export function previewNotificationTemplate(
  event: NotificationEvent,
  template: { title: string; body: string }
): { title: string; body: string } {
  const sample = TEMPLATE_PREVIEW_SAMPLES[event]
  const render = (text: string) =>
    text.replaceAll(
      /\{\{([a-z_][a-z0-9_]*)\}\}/g,
      (placeholder, variable: string) =>
        templateVariables.has(variable)
          ? (sample.values.get(variable) ?? '')
          : placeholder
    )
  const title = render(template.title)
  const body = render(template.body)
  return {
    title: title.trim() ? title : sample.title,
    body: body.trim() ? body : render(sample.body),
  }
}

export function createSiteNotificationsSchema(t: TFunction) {
  const templateField = (limit: number, lengthError: string) =>
    z.string().superRefine((value, ctx) => {
      if ([...value].length > limit) {
        ctx.addIssue({ code: 'custom', message: lengthError })
      }
      for (const [placeholder] of value.matchAll(/\{\{.*?(?:\}\}|$)/gs)) {
        if (!placeholder.endsWith('}}')) {
          ctx.addIssue({
            code: 'custom',
            message: t('Invalid site notification template'),
          })
          return
        }
        if (!templateVariables.has(placeholder.slice(2, -2))) {
          ctx.addIssue({
            code: 'custom',
            message: t('Unknown site notification template variable'),
          })
          return
        }
      }
    })
  const template = z.object({
    title: templateField(
      TEMPLATE_TITLE_LIMIT,
      t('Site notification template title is too long')
    ),
    body: templateField(
      TEMPLATE_BODY_LIMIT,
      t('Site notification template body is too long')
    ),
  })
  const destination = z
    .object({
      id: z.string(),
      name: z
        .string()
        .trim()
        .min(1, t('Please enter a name'))
        .refine(
          (name) => [...name].length <= 100,
          t('Name must be between {{min}} and {{max}} characters', {
            min: 1,
            max: 100,
          })
        ),
      platform,
      enabled: z.boolean(),
      announcements: z.boolean(),
      request_errors: z.boolean(),
      use_embeds: z.boolean(),
      secret: z.string().trim(),
      chat_id: z.string().trim(),
      savedCredentialPlatform: platform.nullable(),
      templates: z.record(z.enum(NOTIFICATION_EVENTS), template),
    })
    .superRefine((value, ctx) => {
      if (!value.secret && value.savedCredentialPlatform !== value.platform) {
        ctx.addIssue({
          code: 'custom',
          path: ['secret'],
          message: t('This field is required'),
        })
      }
      if (
        value.platform === 'discord' &&
        value.secret &&
        !/^https:\/\/discord\.com\/api(?:\/v[0-9]{1,2})?\/webhooks\/[0-9]{1,20}\/[A-Za-z0-9_-]{20,200}$/.test(
          value.secret
        )
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['secret'],
          message: t('Invalid Webhook URL'),
        })
      }
      if (value.platform === 'telegram') {
        if (
          value.secret &&
          !/^[0-9]{5,20}:[A-Za-z0-9_-]{35}$/.test(value.secret)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['secret'],
            message: t('Invalid Telegram bot token'),
          })
        }
        if (
          !/^(?:-?[1-9][0-9]{0,19}|@[A-Za-z][A-Za-z0-9_]{4,31})$/.test(
            value.chat_id
          )
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['chat_id'],
            message: value.chat_id
              ? t('Invalid Telegram chat ID')
              : t('This field is required'),
          })
        }
      }
    })

  return z.object({
    destinations: z.array(destination).max(
      MAX_NOTIFICATION_DESTINATIONS,
      t('You can configure up to {{max}} notification destinations.', {
        max: MAX_NOTIFICATION_DESTINATIONS,
      })
    ),
  })
}

export type SiteNotificationsFormValues = z.infer<
  ReturnType<typeof createSiteNotificationsSchema>
>
type DestinationDraft = SiteNotificationsFormValues['destinations'][number]

function toTemplateDrafts(templates?: NotificationDestination['templates']) {
  return {
    announcement: {
      title: templates?.announcement?.title ?? '',
      body: templates?.announcement?.body ?? '',
    },
    request_error: {
      title: templates?.request_error?.title ?? '',
      body: templates?.request_error?.body ?? '',
    },
    test: {
      title: templates?.test?.title ?? '',
      body: templates?.test?.body ?? '',
    },
  }
}

export const NEW_DESTINATION: DestinationDraft = {
  id: '',
  name: '',
  platform: 'discord',
  enabled: true,
  announcements: true,
  request_errors: false,
  use_embeds: true,
  secret: '',
  chat_id: '',
  savedCredentialPlatform: null,
  templates: toTemplateDrafts(),
}

export function toSiteNotificationsFormValues(
  destinations: NotificationDestination[]
): SiteNotificationsFormValues {
  return {
    destinations: destinations.map((destination) => ({
      id: destination.id,
      name: destination.name,
      platform: destination.platform,
      enabled: destination.enabled,
      announcements: destination.announcements,
      request_errors: destination.request_errors,
      use_embeds: destination.use_embeds ?? true,
      secret: '',
      chat_id: destination.chat_id ?? '',
      savedCredentialPlatform: destination.has_secret
        ? destination.platform
        : null,
      templates: toTemplateDrafts(destination.templates),
    })),
  }
}

export function toNotificationDestinationUpdates(
  values: SiteNotificationsFormValues
): NotificationDestinationUpdate[] {
  return values.destinations.map((destination) => {
    const templates: NonNullable<NotificationDestinationUpdate['templates']> =
      {}
    for (const event of NOTIFICATION_EVENTS) {
      const { title, body } = destination.templates[event]
      if (title || body) {
        templates[event] = { ...(title && { title }), ...(body && { body }) }
      }
    }
    return {
      id: destination.id,
      name: destination.name,
      platform: destination.platform,
      enabled: destination.enabled,
      announcements: destination.announcements,
      request_errors: destination.request_errors,
      ...(destination.platform === 'discord'
        ? { use_embeds: destination.use_embeds }
        : {}),
      ...(destination.secret ? { secret: destination.secret } : {}),
      ...(destination.platform === 'telegram'
        ? { chat_id: destination.chat_id }
        : {}),
      ...(Object.keys(templates).length ? { templates } : {}),
    }
  })
}
