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
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { getChannels, searchChannels } from '../../api'
import type { Channel } from '../../types'
import { ChannelsProvider } from '../channels-provider'
import { ChannelsTable } from '../channels-table'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})
const clients: QueryClient[] = []

function channel(name: string): Channel {
  return {
    id: 3,
    type: 1,
    key: '',
    status: 1,
    name,
    created_time: 0,
    test_time: 0,
    response_time: 0,
    other: '',
    balance: 0,
    balance_updated_time: 0,
    models: 'gpt-4o',
    group: 'vip',
    used_quota: 0,
    other_info: '',
    remark: '',
    max_input_tokens: 0,
    channel_info: {
      is_multi_key: false,
      multi_key_size: 0,
      multi_key_polling_index: 0,
      multi_key_mode: 'random',
    },
    settings: '{}',
  }
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
})

async function renderChannelsPage(searchGate: () => Promise<void>) {
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel/search' || url === '/api/channel/') {
      await searchGate()
      return {
        data: {
          success: true,
          data: { items: [channel('prod')], total: 1, type_counts: {} },
        },
      }
    }
    return { data: { success: true, data: ['vip'] } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const channelsRoute = createRoute({
    getParentRoute: () => auth,
    path: 'channels/',
    component: () => (
      <ChannelsProvider>
        <ChannelsTable />
      </ChannelsProvider>
    ),
  })
  const initialEntry =
    '/channels/?filter=prod&group=%5B%22vip%22%5D&status=%5B%22enabled%22%5D&model=gpt-4o'
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([channelsRoute])]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  expect((await screen.findAllByText('prod')).length).toBeGreaterThan(0)
  return { get, router }
}

it('uses the canonical list URL without a redirect and keeps search on its own route', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: { success: true } })
  const params = {
    p: 2,
    page_size: 5,
    group: 'vip',
    status: 'enabled',
    sort_by: 'priority',
    sort_order: 'desc',
  } as const
  await getChannels(params)
  const search = { ...params, keyword: 'prod', model: 'gpt-4o' }
  await searchChannels(search)
  expect(get.mock.calls).toEqual([
    ['/api/channel/', { params }],
    ['/api/channel/search', { params: search }],
  ])
})

it('refetches the channel list with the current filters and marks Refresh busy while it runs', async () => {
  let gate = Promise.resolve()
  const { get } = await renderChannelsPage(() => gate)
  const searchCalls = () =>
    get.mock.calls.filter(([url]) => url === '/api/channel/search')
  const refresh = screen.getByRole('button', { name: 'Refresh' })
  expect(searchCalls()).toHaveLength(1)
  expect(refresh).toHaveAttribute('aria-busy', 'false')

  let release!: () => void
  gate = new Promise((resolve) => {
    release = resolve
  })
  refresh.focus()
  await userEvent.setup().keyboard('{Enter}')

  await waitFor(() => expect(searchCalls()).toHaveLength(2))
  expect(searchCalls()[1][1]?.params).toEqual(searchCalls()[0][1]?.params)
  expect(refresh).toHaveAttribute('aria-busy', 'true')
  release()
  await waitFor(() => expect(refresh).toHaveAttribute('aria-busy', 'false'))
})

it('shows Retry after a channel refresh fails and restores the list after retry', async () => {
  let fail = false
  await renderChannelsPage(async () => {
    if (fail) throw new Error('unavailable')
  })
  fail = true
  await userEvent.setup().click(screen.getByRole('button', { name: 'Refresh' }))
  const retry = await screen.findByRole('button', { name: 'Retry' })
  fail = false
  await userEvent.setup().click(retry)
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Retry' })
    ).not.toBeInTheDocument()
  )
  expect(screen.getAllByText('prod').length).toBeGreaterThan(0)
})

it('clears channel filters, the URL and pending model input in one reset', async () => {
  const { get, router } = await renderChannelsPage(async () => {})
  const keyword = screen.getByPlaceholderText('Filter by name, ID, or key...')
  const model = screen.getByLabelText('Filter by model...')
  expect(model).toHaveValue('gpt-4o')
  fireEvent.change(model, { target: { value: 'pending' } })
  fireEvent.click(screen.getByLabelText('Reset'))
  await waitFor(() => expect(router.state.location.searchStr).toBe(''))
  expect(keyword).toHaveValue('')
  expect(model).toHaveValue('')
  const calls = get.mock.calls.filter(([url]) =>
    url.startsWith('/api/channel/')
  )
  expect(calls.at(-1)?.[0]).toBe('/api/channel/')
  expect(calls.at(-1)?.[1]?.params).toMatchObject({
    status: undefined,
    group: undefined,
  })
  expect(screen.queryByLabelText('Reset')).not.toBeInTheDocument()
})

it('restores the search inputs and request filters on history back and forward', async () => {
  const { get, router } = await renderChannelsPage(async () => {})
  const keyword = screen.getByPlaceholderText('Filter by name, ID, or key...')
  const model = screen.getByLabelText('Filter by model...')
  await act(async () =>
    router.navigate({
      to: '/channels',
      search: { filter: 'beta', model: 'other' },
    })
  )
  const latest = () => {
    const calls = get.mock.calls.filter(
      ([url]) => url === '/api/channel/search'
    )
    return calls.at(-1)?.[1]?.params
  }
  await waitFor(() => expect(keyword).toHaveValue('beta'))
  expect(model).toHaveValue('other')
  expect(latest()).toMatchObject({ keyword: 'beta', model: 'other' })
  await act(async () => router.history.back())
  await waitFor(() => expect(keyword).toHaveValue('prod'))
  expect(model).toHaveValue('gpt-4o')
  expect(latest()).toMatchObject({
    keyword: 'prod',
    model: 'gpt-4o',
    status: 'enabled',
    group: 'vip',
  })
  await act(async () => router.history.forward())
  await waitFor(() => expect(keyword).toHaveValue('beta'))
  expect(model).toHaveValue('other')
  expect(latest()).toMatchObject({ keyword: 'beta', model: 'other' })
})
