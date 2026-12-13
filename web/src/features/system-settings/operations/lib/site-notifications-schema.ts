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

import type {
  NotificationDestination,
  NotificationDestinationUpdate,
} from '../site-notifications-api'

const platform = z.enum(['discord', 'telegram'])
export const MAX_NOTIFICATION_DESTINATIONS = 30

export function createSiteNotificationsSchema(t: TFunction) {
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
      secret: z.string().trim(),
      chat_id: z.string().trim(),
      savedCredentialPlatform: platform.nullable(),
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

export const NEW_DESTINATION: DestinationDraft = {
  id: '',
  name: '',
  platform: 'discord',
  enabled: true,
  announcements: true,
  request_errors: false,
  secret: '',
  chat_id: '',
  savedCredentialPlatform: null,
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
      secret: '',
      chat_id: destination.chat_id ?? '',
      savedCredentialPlatform: destination.has_secret
        ? destination.platform
        : null,
    })),
  }
}

export function toNotificationDestinationUpdates(
  values: SiteNotificationsFormValues
): NotificationDestinationUpdate[] {
  return values.destinations.map((destination) => ({
    id: destination.id,
    name: destination.name,
    platform: destination.platform,
    enabled: destination.enabled,
    announcements: destination.announcements,
    request_errors: destination.request_errors,
    ...(destination.secret ? { secret: destination.secret } : {}),
    ...(destination.platform === 'telegram'
      ? { chat_id: destination.chat_id }
      : {}),
  }))
}
