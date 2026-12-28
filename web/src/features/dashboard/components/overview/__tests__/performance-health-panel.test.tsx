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

it.each([true, false])(
  'gives long model names a full row above two columns of labeled metrics on narrow panels (logs visible: %s)',
  async (showLogs) => {
    const name = 'lsng-free-v1/verylongmodelnamewithoutwordbreaks0123456789'
    const response = healthResponse(1700500000)
    response.data.data.models = [{ ...models[0], model_name: name }]
    vi.spyOn(api, 'get').mockResolvedValueOnce(response)
    await renderHealth(showLogs)

    const model = await screen.findByText(name)
    const row = screen.getByRole('row', { name: /lsng-free-v1/ })
    const [title, ...metrics] = within(row).getAllByRole('cell')
    expect(row).toHaveClass('@max-2xl/health:grid-cols-2')
    expect(title).toHaveClass('@max-2xl/health:col-span-2')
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

it('shows the full shortlist in narrow panels and limits scrolling to the expanded list', async () => {
  const response = healthResponse(1700500000)
  response.data.data.models = Array.from({ length: 7 }, (_, index) => ({
    ...models[0],
    model_name: `model-${index + 1}`,
  }))
  vi.spyOn(api, 'get').mockResolvedValueOnce(response)
  const user = userEvent.setup()
  await renderHealth()

  const expand = await screen.findByRole('button', {
    name: 'Show all models',
    expanded: false,
  })
  const viewport = screen.getByRole('table').closest('.overflow-auto')
  expect(viewport).toHaveClass('@2xl/health:max-h-96')
  expect(viewport).not.toHaveClass('max-h-96')
  expect(viewport).not.toHaveClass('max-h-240')
  expect(screen.getByText('model-6')).toBeVisible()
  expect(screen.queryByText('model-7')).not.toBeInTheDocument()

  await user.click(expand)
  expect(viewport).toHaveClass('max-h-240')
  expect(screen.getByText('model-7')).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Collapse', expanded: true })
  )
  expect(viewport).not.toHaveClass('max-h-240')
  expect(screen.queryByText('model-7')).not.toBeInTheDocument()
})

it('keeps the filters evenly sized and the search on its own line in narrow panels', async () => {
  vi.spyOn(api, 'get').mockResolvedValueOnce(healthResponse(1700500000))
  await renderHealth()
  const search = await screen.findByRole('searchbox', { name: 'Search models' })
  expect(search).toHaveClass('w-full', '@2xl/health:w-52')
  for (const label of ['Time range', 'Sort']) {
    const group = screen.getByRole('group', { name: label })
    expect(group).toHaveClass('grid', 'grid-cols-3', 'w-full')
    expect(within(group).getAllByRole('button')).toHaveLength(3)
  }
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
    params: { hours: 24 },
  })
  await user.click(screen.getByRole('button', { name: 'Lowest success rate' }))
  expect(screen.queryByText('rare')).not.toBeInTheDocument()
  expect(
    within(screen.getAllByRole('row')[1]).getByText('bad/model')
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Highest latency' }))
  expect(
    within(screen.getAllByRole('row')[1]).getByText('popular')
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: '1 hour' }))
  expect(get).toHaveBeenCalledWith('/api/data/perf-metrics/summary', {
    params: { hours: 1 },
  })
  await user.click(screen.getByRole('button', { name: 'Last 7 days' }))
  expect(get).toHaveBeenCalledWith('/api/data/perf-metrics/summary', {
    params: { hours: 168 },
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
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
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
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeEnabled()
  expect(screen.queryByText('popular')).toBeNull()
  expect(screen.queryByText(/Last updated/)).toBeNull()
})
