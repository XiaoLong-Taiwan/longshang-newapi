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
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { PerformanceHealthPanel } from '../performance-health-panel'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: {},
  interpolation: { escapeValue: false },
  initAsync: false,
})
const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})
afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

async function renderHealth(showLogs = true) {
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  client.setQueryData(['status'], {
    SidebarModulesAdmin: JSON.stringify({
      console: { enabled: true, log: showLogs },
    }),
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: PerformanceHealthPanel }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
}

const models = [
  {
    model_name: 'popular',
    request_count: 180,
    success_rate: 99,
    avg_latency_ms: 1650,
    avg_tps: 30,
  },
  {
    model_name: 'bad/model',
    request_count: 10,
    success_rate: 20,
    avg_latency_ms: 720,
    avg_tps: 0,
  },
  {
    model_name: 'rare',
    request_count: 1,
    success_rate: 0,
    avg_latency_ms: 8000,
    avg_tps: 1,
  },
]

function healthResponse(start: number) {
  return {
    data: {
      success: true,
      data: { models, window_start: start, window_end: 1700580000 },
    },
  }
}

function modelListResponse(count: number) {
  const response = healthResponse(1700500000)
  response.data.data.models = Array.from({ length: count }, (_, index) => ({
    ...models[0],
    model_name: `model-${index + 1}`,
    request_count: 100 - index,
    avg_latency_ms: 1000 + index,
  }))
  return response
}

it.each([true, false])(
  'aligns model names with their header on wide panels and gives them a full row on narrow panels (logs visible: %s)',
  async (showLogs) => {
    const name = 'lsng-free-v1/verylongmodelnamewithoutwordbreaks0123456789'
    const response = healthResponse(1700500000)
    response.data.data.models = [{ ...models[0], model_name: name }]
    vi.spyOn(api, 'get').mockResolvedValueOnce(response)
    await renderHealth(showLogs)

    const model = await screen.findByText(name)
    const row = screen.getByRole('row', { name: /lsng-free-v1/ })
    const [title, ...metrics] = within(row).getAllByRole('cell')
    expect(screen.getByRole('columnheader', { name: 'Model' })).toHaveClass(
      '@2xl/health:pl-3'
    )
    expect(row).toHaveClass(
      '@max-2xl/health:grid-cols-2',
      '@max-2xl/health:p-3'
    )
    expect(title).toHaveClass('@max-2xl/health:col-span-2', '@2xl/health:pl-3')
    expect(model).toHaveClass('wrap-anywhere')
    if (showLogs) {
      expect(within(title).getByRole('link')).toHaveAccessibleName(
        `View errors for ${name}`
      )
    } else {
      expect(within(title).queryByRole('link')).not.toBeInTheDocument()
    }

    const values = [
      ['Requests', '180'],
      ['Success rate', '99.00%'],
      ['Average latency', '1.65s'],
      ['Throughput', '30.0 t/s'],
    ]
    expect(metrics).toHaveLength(values.length)
    values.forEach(([label, value], index) => {
      const cell = within(metrics[index])
      expect(cell.getByText(label)).toHaveClass('@2xl/health:hidden')
      expect(cell.getByText(value)).toBeVisible()
      expect(screen.getByRole('columnheader', { name: label })).toHaveClass(
        'whitespace-normal',
        'wrap-anywhere'
      )
    })
  }
)

it('pages through six models at a time without fetching the summary again', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValueOnce(modelListResponse(7))
  const user = userEvent.setup()
  await renderHealth()

  expect(await screen.findByText('model-1')).toBeVisible()
  const next = screen.getByRole('button', { name: 'Go to next page' })
  const previous = screen.getByRole('button', { name: 'Go to previous page' })
  const table = screen.getByRole('table', { name: 'Models' })
  const scroll = vi.spyOn(table, 'scrollIntoView')
  expect(previous).toBeDisabled()
  expect(screen.getAllByRole('link')).toHaveLength(6)
  expect(screen.getByText('model-6')).toBeVisible()
  expect(screen.queryByText('model-7')).not.toBeInTheDocument()

  vi.spyOn(table, 'getBoundingClientRect').mockReturnValueOnce(
    new DOMRect(0, -100, 320, 900)
  )
  await user.click(next)
  expect(scroll).toHaveBeenCalledWith({ block: 'start' })
  expect(screen.getAllByRole('link')).toHaveLength(1)
  expect(screen.getByText('model-7')).toBeVisible()
  expect(next).toBeDisabled()
  previous.focus()
  await user.keyboard('{Enter}')
  expect(scroll).toHaveBeenCalledTimes(1)
  expect(screen.getByText('model-1')).toBeVisible()
  expect(screen.queryByText('model-7')).not.toBeInTheDocument()
  expect(get).toHaveBeenCalledTimes(1)
})

it('searches all pages, resets to the first match and hides paging for six or fewer matches', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValueOnce(modelListResponse(15))
  const user = userEvent.setup()
  await renderHealth()
  const search = await screen.findByRole('searchbox', { name: 'Search models' })
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  await user.type(search, 'model-1')
  expect(screen.getByText('model-1')).toBeVisible()
  expect(screen.getByText('model-14')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Go to previous page' })
  ).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  expect(screen.getByText('model-15')).toBeVisible()
  await user.clear(search)
  expect(screen.getByText('model-1')).toBeVisible()
  await user.type(search, 'model-15')
  expect(screen.getByText('model-15')).toBeVisible()
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  await user.type(search, '0')
  expect(screen.getByText('No matching models')).toBeVisible()
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  expect(get).toHaveBeenCalledTimes(1)
})

it('returns to the first page when the ranking or time range changes', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue(modelListResponse(8))
  const user = userEvent.setup()
  await renderHealth()
  expect(await screen.findByText('model-1')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Sort' }),
    'Highest latency'
  )
  expect(
    within(screen.getAllByRole('row')[1]).getByText('model-8')
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  expect(screen.queryByText('model-8')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '1 hour' }))
  expect(await screen.findByText('model-8')).toBeVisible()
  expect(get).toHaveBeenCalledTimes(2)
})

it('keeps a valid page when refreshed results shrink and then grow again', async () => {
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce(modelListResponse(13))
    .mockResolvedValueOnce(modelListResponse(8))
    .mockResolvedValueOnce(modelListResponse(13))
  const user = userEvent.setup()
  await renderHealth()
  expect(await screen.findByText('model-1')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Go to page 3' }))
  expect(screen.getByText('model-13')).toBeVisible()
  const refresh = screen.getByRole('button', { name: 'Refresh' })
  await user.click(refresh)
  expect(await screen.findByText('model-7')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeDisabled()
  await user.click(refresh)
  expect(await screen.findByText('model-12')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeEnabled()
  expect(screen.getByText('model-7')).toBeVisible()
})

it('groups one sort selector with search and keeps time options evenly spaced on narrow panels', async () => {
  vi.spyOn(api, 'get').mockResolvedValueOnce(modelListResponse(6))
  await renderHealth()
  const toolbar = await screen.findByRole('search', { name: 'Models' })
  expect(toolbar).toHaveClass('flex-wrap')
  expect(
    within(toolbar).getByRole('searchbox', { name: 'Search models' })
  ).toBeVisible()
  const sort = within(toolbar).getByRole('combobox', { name: 'Sort' })
  expect(sort).toHaveDisplayValue('Most requests')
  expect(within(sort).getAllByRole('option')).toHaveLength(3)
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  expect(
    screen.queryByText(/Success rate excludes business rejections/)
  ).not.toBeInTheDocument()
  const time = screen.getByRole('group', { name: 'Time range' })
  expect(time).toHaveClass('grid', 'grid-cols-3', 'w-full')
  expect(within(time).getAllByRole('button')).toHaveLength(3)
})

it('keeps the selected ranking and sample threshold while typing and clearing a filter', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(healthResponse(1700500000))
  const user = userEvent.setup()
  await renderHealth()
  const search = await screen.findByRole('searchbox', { name: 'Search models' })
  const sort = screen.getByRole('combobox', { name: 'Sort' })
  await user.selectOptions(sort, 'Lowest success rate')
  expect(sort).toHaveDisplayValue('Lowest success rate')
  expect(screen.queryByText(/Ranking includes models/)).not.toBeInTheDocument()
  await user.type(search, ' A ')
  expect(
    within(screen.getAllByRole('row')[1]).getByText('bad/model')
  ).toBeVisible()
  expect(screen.queryByText('rare')).not.toBeInTheDocument()
  await user.clear(search)
  await user.type(search, 'pop')
  expect(screen.getByText('popular')).toBeVisible()
  expect(screen.queryByText('bad/model')).not.toBeInTheDocument()
  await user.clear(search)
  expect(
    within(screen.getAllByRole('row')[1]).getByText('bad/model')
  ).toBeVisible()
  expect(get).toHaveBeenCalledTimes(1)
})

it('ranks only sufficient samples and scopes error links to the exact measured interval', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(healthResponse(1700500000))
    .mockResolvedValueOnce(healthResponse(1700578800))
    .mockResolvedValueOnce(healthResponse(1700000000))
  const user = userEvent.setup()
  await renderHealth()
  expect(await screen.findByText('popular')).toBeVisible()
  expect(screen.getByText('rare')).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/data/perf-metrics/summary', {
    params: { hours: 24, compact: 1 },
  })
  const sort = screen.getByRole('combobox', { name: 'Sort' })
  await user.selectOptions(sort, 'Lowest success rate')
  expect(screen.queryByText('rare')).not.toBeInTheDocument()
  expect(
    within(screen.getAllByRole('row')[1]).getByText('bad/model')
  ).toBeVisible()
  await user.selectOptions(sort, 'Highest latency')
  expect(
    within(screen.getAllByRole('row')[1]).getByText('popular')
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: '1 hour' }))
  expect(get).toHaveBeenCalledWith('/api/data/perf-metrics/summary', {
    params: { hours: 1, compact: 1 },
  })
  await user.click(screen.getByRole('button', { name: 'Last 7 days' }))
  expect(get).toHaveBeenCalledWith('/api/data/perf-metrics/summary', {
    params: { hours: 168, compact: 1 },
  })
  const link = await screen.findByRole('link', {
    name: 'View errors for bad/model',
  })
  const url = new URL(link.getAttribute('href') ?? '', 'https://example.org')
  expect(url.pathname).toBe('/usage-logs/common')
  expect(url.searchParams.get('model')).toBe('bad/model')
  expect(url.searchParams.get('type')).toBe('["5"]')
  expect(url.searchParams.get('startTime')).toBe('1700000000000')
  expect(url.searchParams.get('endTime')).toBe('1700580000000')
})

it('retries a failed lookup and respects a hidden logs module', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get')
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce(healthResponse(1700500000))
  await renderHealth(false)
  const error = await screen.findByRole('alert')
  await user.click(within(error).getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('popular')).toBeVisible()
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  await user.type(
    screen.getByRole('searchbox', { name: 'Search models' }),
    'missing'
  )
  expect(screen.getByText('No matching models')).toBeVisible()
})

it('labels only a failed refresh of this account and time range as stale', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce(healthResponse(1700500000))
    .mockRejectedValueOnce(new Error('503'))
    .mockResolvedValueOnce(healthResponse(1700500001))
    .mockRejectedValue(new Error('503'))
  await renderHealth()
  expect(await screen.findByText('popular')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText(/Last updated/)).toBeVisible()
  expect(screen.getByText('popular')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByText(/Last updated/)).toBeNull())
  expect(screen.getByText('popular')).toBeVisible()
  act(() =>
    useAuthStore
      .getState()
      .auth.setUser({ id: 2, role: 10, username: 'new-admin' })
  )
  const error = await screen.findByRole('alert')
  expect(within(error).getByRole('button', { name: 'Retry' })).toBeEnabled()
  expect(screen.queryByText('popular')).toBeNull()
  expect(screen.queryByText(/Last updated/)).toBeNull()
})
