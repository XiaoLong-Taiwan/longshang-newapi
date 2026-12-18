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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it } from 'vitest'

import { initializeFrontendCache } from '@/lib/frontend-cache'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useNotificationStore } from '@/stores/notification-store'

import { useNotifications } from '../use-notifications'

const clients: QueryClient[] = []

afterEach(() => {
  cleanup()
  for (const client of clients) client.clear()
  clients.length = 0
  useNotificationStore.setState(useNotificationStore.getInitialState(), true)
  window.localStorage.clear()
})

function renderNotifications() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  clients.push(client)
  client.setQueryData(['notice'], { success: true, data: 'Current notice' })
  client.setQueryData(STATUS_QUERY_KEY, {
    announcements_enabled: true,
    announcements: [{ id: 1, content: 'First announcement' }],
  })
  function Wrapper(props: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    )
  }
  return { ...renderHook(() => useNotifications(), { wrapper: Wrapper }), client }
}

it('clears all unread items on opening and restores the read state from browser storage', async () => {
  const view = renderNotifications()
  expect(view.result.current.unreadCount).toBe(2)

  act(() => view.result.current.setPopoverOpen(true))
  await waitFor(() => expect(view.result.current.unreadCount).toBe(0))
  expect(view.result.current.activeTab).toBe('notice')
  view.unmount()

  const persisted = window.localStorage.getItem('notification-storage')
  expect(persisted).toContain('Current notice')
  expect(persisted).toContain('id:1')
  initializeFrontendCache()
  expect(window.localStorage.getItem('notification-storage')).toBe(persisted)
  useNotificationStore.setState(useNotificationStore.getInitialState(), true)
  window.localStorage.setItem('notification-storage', persisted!)
  await act(() => useNotificationStore.persist.rehydrate())

  const reopened = renderNotifications()
  expect(reopened.result.current.unreadCount).toBe(0)
})

it('only counts newly received announcements after closing the notification center', async () => {
  const { result, client } = renderNotifications()
  act(() => result.current.setPopoverOpen(true))
  await waitFor(() => expect(result.current.unreadCount).toBe(0))
  act(() => result.current.setPopoverOpen(false))

  act(() => {
    client.setQueryData(STATUS_QUERY_KEY, {
      announcements_enabled: true,
      announcements: [
        { id: 2, content: 'New announcement' },
        { id: 1, content: 'First announcement' },
      ],
    })
  })
  await waitFor(() => expect(result.current.unreadCount).toBe(1))
  act(() => result.current.setPopoverOpen(true))
  await waitFor(() => expect(result.current.unreadCount).toBe(0))
})

it('marks content arriving while the notification center is open as read', async () => {
  const { result, client } = renderNotifications()
  act(() => result.current.setPopoverOpen(true))
  await waitFor(() => expect(result.current.unreadCount).toBe(0))

  act(() => {
    client.setQueryData(['notice'], { success: true, data: 'Updated notice' })
    client.setQueryData(STATUS_QUERY_KEY, {
      announcements_enabled: true,
      announcements: [{ content: 'Announcement without an ID' }],
    })
  })
  await waitFor(() => expect(result.current.notice).toBe('Updated notice'))
  await waitFor(() => expect(result.current.unreadCount).toBe(0))
  act(() => result.current.setPopoverOpen(false))
  expect(result.current.unreadCount).toBe(0)
})
