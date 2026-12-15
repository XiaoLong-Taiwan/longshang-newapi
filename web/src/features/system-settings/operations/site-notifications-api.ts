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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export const NOTIFICATION_EVENTS = [
  'announcement',
  'request_error',
  'test',
] as const

export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number]

type NotificationTemplate = { title?: string; body?: string }

export type NotificationTestRequest = { id: string; event?: NotificationEvent }

export type NotificationDestination = {
  id: string
  name: string
  platform: 'discord' | 'telegram'
  enabled: boolean
  announcements: boolean
  request_errors: boolean
  use_embeds?: boolean
  chat_id?: string
  has_secret?: boolean
  templates?: Partial<Record<NotificationEvent, NotificationTemplate>>
}

export type NotificationDestinationUpdate = Omit<
  NotificationDestination,
  'has_secret'
> & { secret?: string }

type ApiResponse = { success: boolean; message?: string }
type DestinationsResponse = ApiResponse & {
  data: NotificationDestination[] | null
}

const DESTINATIONS_URL = '/api/site-notifications/'
export const SITE_NOTIFICATIONS_QUERY_KEY = ['site-notifications'] as const

export async function getNotificationDestinations(signal: AbortSignal) {
  const response = await api.get<DestinationsResponse>(DESTINATIONS_URL, {
    signal,
  })
  return requireServerSuccess(response.data).data ?? []
}

export async function saveNotificationDestinations(
  destinations: NotificationDestinationUpdate[]
) {
  const response = await api.put<DestinationsResponse>(DESTINATIONS_URL, {
    destinations,
  })
  return requireServerSuccess(response.data).data ?? []
}

export async function testNotificationDestination(
  id: string,
  event?: NotificationEvent
) {
  const response = await api.post<ApiResponse>('/api/site-notifications/test', {
    id,
    ...(event ? { event } : {}),
  })
  requireServerSuccess(response.data)
}
