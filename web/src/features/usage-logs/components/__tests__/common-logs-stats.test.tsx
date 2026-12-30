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
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { CommonLogsStats } from '../common-logs-stats'
import { UsageLogsProvider, useLogsViewScope } from '../usage-logs-provider'

function Stats() {
  const { setViewScope } = useLogsViewScope()
  return (
    <>
      <button type='button' onClick={() => setViewScope('self')}>
        Mine
      </button>
      <CommonLogsStats />
    </>
  )
}

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})
const admin = { id: 1, role: 10, username: 'admin' }

afterEach(() => {
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

async function show() {
  useAuthStore.getState().auth.setUser(admin)
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const logs = createRoute({
    getParentRoute: () => auth,
    path: '/usage-logs/$section',
    component: () => (
      <UsageLogsProvider>
        <Stats />
      </UsageLogsProvider>
    ),
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([logs])]),
    history: createMemoryHistory({
      initialEntries: [
        '/usage-logs/common?startTime=1700000000000&endTime=1700000100000',
      ],
    }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

it.each([null, {}, { quota: 0, rpm: 0 }])(
  'distinguishes missing stats %j from a valid zero response',
  async (invalid) => {
    vi.spyOn(api, 'get')
      .mockResolvedValueOnce({ data: { success: true, data: invalid } })
      .mockResolvedValueOnce({
        data: { success: true, data: { quota: 0, rpm: 0, tpm: 0 } },
      })
    await show()
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.queryByText('Usage')).toBeNull()
    await userEvent.click(retry)
    expect(await screen.findByText('Usage')).toBeVisible()
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(2)
  }
)

it('keeps only an explicitly stale same-account snapshot and drops it on scope changes', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({
      data: { success: true, data: { quota: 15, rpm: 817, tpm: 43 } },
    })
    .mockRejectedValue(new Error('503'))
  await show()
  expect(await screen.findByText('817')).toBeVisible()
  await act(() => client.invalidateQueries())
  expect(await screen.findByText(/Last updated/)).toBeVisible()
  expect(screen.getByText('817')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Mine' }))
  expect(screen.queryByText('817')).toBeNull()
  expect(screen.queryByText(/Last updated/)).toBeNull()
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible()
  expect(get.mock.calls.at(-1)?.[0]).toContain('/api/log/self/stat')
})

it('does not reuse statistics after switching accounts or the selected time range', async () => {
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({
      data: { success: true, data: { quota: 15, rpm: 817, tpm: 43 } },
    })
    .mockResolvedValueOnce({
      data: { success: true, data: { quota: 5, rpm: 953, tpm: 13 } },
    })
    .mockRejectedValue(new Error('503'))
  const router = await show()
  await screen.findByText('817')
  act(() => useAuthStore.getState().auth.setUser({ ...admin, id: 2 }))
  expect(await screen.findByText('953')).toBeVisible()
  expect(screen.queryByText('817')).toBeNull()
  await act(async () => {
    await router.navigate({
      to: '/usage-logs/$section',
      params: { section: 'common' },
      search: { startTime: 1700000100000, endTime: 1700000200000 },
    })
  })
  await waitFor(() => expect(screen.queryByText('953')).toBeNull())
  expect(screen.queryByText(/Last updated/)).toBeNull()
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible()
})

it('shares recent statistics across pages and page sizes but refreshes on demand', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { quota: 15, rpm: 817, tpm: 43 } },
  })
  const router = await show()
  await screen.findByText('817')
  const navigate = (page: number, model?: string) =>
    act(async () => {
      await router.navigate({
        to: '/usage-logs/$section',
        params: { section: 'common' },
        search: {
          startTime: 1700000000000,
          endTime: 1700000100000,
          page,
          pageSize: page > 3 ? 50 : 20,
          model,
        },
      })
    })

  for (const page of [2, 3, 4, 5]) await navigate(page)
  expect(get).toHaveBeenCalledTimes(1)
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000)
  try {
    await navigate(6)
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  } finally {
    now.mockRestore()
  }
  await act(() => client.invalidateQueries({ queryKey: ['usage-logs-stats'] }))
  expect(get).toHaveBeenCalledTimes(3)
  await navigate(1, 'gpt')
  await waitFor(() => expect(get).toHaveBeenCalledTimes(4))
  expect(get.mock.calls.at(-1)?.[0]).toContain('model_name=gpt')
})
