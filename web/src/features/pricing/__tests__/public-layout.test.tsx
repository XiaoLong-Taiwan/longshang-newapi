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
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { Pricing } from '..'
import { ModelDetails } from '../components/model-details'

// The external chart renderer requires a browser canvas, unavailable in jsdom.
vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))

let client: QueryClient
const onInternalServerError = vi.fn()

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  onInternalServerError.mockClear()
  client = createAppQueryClient(onInternalServerError)
  client.setDefaultOptions({ queries: { retry: false } })
  client.setQueryData(STATUS_QUERY_KEY, {})
  client.setQueryData(['notice'], { success: true, data: '' })
  useSystemConfigStore.setState({ loading: false })
})

afterEach(() => {
  client.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
  vi.restoreAllMocks()
})

async function renderPricing(path: string) {
  const root = createRootRoute()
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: '/pricing/',
        component: Pricing,
      }),
      createRoute({
        getParentRoute: () => root,
        path: '/pricing/$modelId/',
        component: ModelDetails,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { ...view, router }
}

it('keeps the catalog aligned below the public header while loading and after search becomes available', async () => {
  let finishLoading!: () => void
  vi.spyOn(api, 'get').mockReturnValue(
    new Promise((resolve) => {
      finishLoading = () => resolve({ data: { success: true, data: [] } })
    })
  )
  const { container } = await renderPricing('/pricing')
  const busy = container.querySelector('[aria-busy="true"]')
  expect(busy?.closest('.public-page-frame')).toHaveClass('pt-20', 'lg:pt-24')

  finishLoading()
  const title = await screen.findByRole('heading', { name: 'Model Square' })
  const search = screen.getByRole('searchbox', { name: 'Search models' })
  const frame = title.closest('.public-page-frame')
  expect(frame).toHaveClass('pt-20', 'lg:pt-24')
  expect(frame).toContainElement(screen.getByRole('main'))
  expect(search.closest('header')).toHaveClass('max-lg:px-3')
  expect(screen.getByText('No models available')).toBeVisible()
})

it.each(['/pricing', '/pricing/specific-model'])(
  'offers a retry on %s when the catalog fails before deciding whether a model exists',
  async (path) => {
    const user = userEvent.setup()
    const get = vi.spyOn(api, 'get')
    if (path === '/pricing') {
      get.mockRejectedValueOnce({ response: { status: 500 } })
    } else {
      get.mockResolvedValueOnce({
        data: { success: false, message: 'unavailable' },
      })
    }
    get.mockResolvedValue({ data: { success: true, data: [] } })
    await renderPricing(path)
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(onInternalServerError).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load models')
    expect(retry.closest('main')).toHaveClass('public-page-frame')
    expect(screen.queryByText(/currently has 0 models enabled/)).toBeNull()
    expect(screen.queryByText('Model not found')).toBeNull()
    await user.click(retry)
    const message =
      path === '/pricing' ? 'No models available' : 'Model not found'
    expect(await screen.findByText(message)).toBeVisible()
  }
)

it('filters by the real group under its configured heading and keeps the vendor when clearing only the group', async () => {
  client.setQueryData(['pricing'], {
    success: true,
    data: ['basic', 'priority'].map((group, id) => ({
      id,
      model_name: `model-${group}`,
      vendor_id: 1,
      model_ratio: 1,
      completion_ratio: 1,
      quota_type: 0,
      enable_groups: [group],
    })),
    vendors: [{ id: 1, name: 'Acme' }],
    group_categories: [
      { name: 'Featured', icon: 'Gemini.Color', groups: ['priority'] },
    ],
    usable_group: { auto: 'Auto', basic: 'Standard', priority: 'Priority' },
    group_ratio: { basic: 1, priority: 0.03 },
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { models: [] } },
  })
  const { router } = await renderPricing('/pricing?vendor=Acme')
  expect(
    await screen.findByRole('group', { name: 'Featured' })
  ).toHaveTextContent('priority')
  expect(screen.queryByTitle('auto')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'priority ×0.03' }))
  await waitFor(() =>
    expect(router.history.location.href).toContain('group=priority')
  )
  expect(
    await screen.findByRole('button', {
      name: 'Add to comparison model-priority',
    })
  ).toBeVisible()
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Add to comparison model-basic' })
    ).toBeNull()
  )
  fireEvent.click(screen.getByRole('button', { name: 'All Groups' }))
  expect(
    await screen.findByRole('button', { name: 'Add to comparison model-basic' })
  ).toBeVisible()
  expect(router.history.location.href).not.toContain('group=')
  expect(router.history.location.href).toContain('vendor=Acme')
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
  await waitFor(() =>
    expect(router.history.location.href).not.toContain('vendor=')
  )
})

it('resets card pagination when a new search still has multiple pages', async () => {
  const models = Array.from({ length: 22 }, (_, index) => ({
    id: index + 1,
    model_name: index === 21 ? 'different' : `target-${index + 1}`,
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 3,
    enable_groups: ['default'],
  }))
  client.setQueryData(['pricing'], { success: true, data: models })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { models: [] } },
  })
  await renderPricing('/pricing')
  fireEvent.click(await screen.findByText('Next page'))
  expect(screen.getByText('Page 2 of 2')).toBeVisible()
  const grid = screen.getByRole('group', { name: 'Models' })
  const input = screen.getByRole('searchbox', { name: 'Search models' })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: '拼' } })
  expect(input).toHaveValue('拼')
  expect(screen.getByText('Page 2 of 2')).toBeVisible()
  fireEvent.compositionEnd(input)
  fireEvent.change(input, { target: { value: 'target' } })
  expect(input).toHaveValue('target')
  expect(screen.getByText('Page 2 of 2')).toBeVisible()
  await waitFor(() => expect(screen.getByText('Page 1 of 2')).toBeVisible(), {
    timeout: 15_000,
  })
  expect(screen.getByRole('group', { name: 'Models' })).toBe(grid)
  fireEvent.change(input, { target: { value: 'different' } })
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(input).toHaveValue('')
  expect(screen.getByText('Page 1 of 2')).toBeVisible()
})

it('wraps long model names inside the public page without displacing the copy action', async () => {
  const model = `model-${'a'.repeat(96)}`
  client.setQueryData(['pricing'], {
    success: true,
    data: [
      {
        id: 1,
        model_name: model,
        quota_type: 0,
        model_ratio: 1,
        completion_ratio: 3,
        enable_groups: ['default'],
      },
    ],
  })
  client.setQueryData(['perf-metrics', model], {
    success: true,
    data: { summary: {} },
  })
  await renderPricing(`/pricing/${model}`)

  const title = await screen.findByRole('heading', { name: model })
  expect(screen.getByRole('main')).toHaveClass(
    'public-page-frame',
    'pt-20',
    'lg:pt-24'
  )
  expect(title).toHaveClass('min-w-0', 'wrap-anywhere')
  expect(screen.getByRole('button', { name: 'Performance' })).toBeVisible()
  expect(screen.queryByText('TPS')).toBeNull()
  expect(screen.getByRole('button', { name: 'Copy model name' })).toBeVisible()
})

it('keeps the return action in the public frame when the model is missing', async () => {
  client.setQueryData(['pricing'], { success: true, data: [] })
  await renderPricing('/pricing/missing')
  const back = await screen.findByRole('button', { name: 'Back to Models' })
  expect(back.closest('main')).toHaveClass(
    'public-page-frame',
    'pt-20',
    'lg:pt-24'
  )
})
function seedPerformanceModel(group = 'default') {
  client.setQueryData(['pricing'], {
    success: true,
    data: [
      {
        id: 1,
        model_name: 'sample',
        quota_type: 0,
        model_ratio: 1,
        completion_ratio: 3,
        enable_groups: [group],
      },
    ],
  })
}

it('opens API details in a closable drawer without losing the catalog underneath', async () => {
  seedPerformanceModel()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { models: [], groups: [] } },
  })
  const { router } = await renderPricing('/pricing')
  const details = await screen.findByRole('button', { name: 'Details' })
  fireEvent.click(details)
  const drawer = await screen.findByRole('dialog', { name: 'sample' })
  const tab = await screen.findByRole('tab', { name: 'API' })
  fireEvent.click(tab)
  await waitFor(() => expect(router.history.location.href).toContain('tab=api'))
  await act(async () => vi.dynamicImportSettled())
  expect(
    await within(drawer).findByRole('button', { name: /response_format/ })
  ).toBeVisible()
  await userEvent.setup().click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(details).toBeVisible()
})

it('aligns the model header, tabs, expanded API parameters and rate limits inside one mobile gutter', async () => {
  const group = `CLAUDE-${'enterprise'.repeat(8)}`
  seedPerformanceModel(group)
  await renderPricing('/pricing/sample?tab=api')

  const apiTab = await screen.findByRole('tab', { name: 'API', selected: true })
  const frame = screen.getByRole('main')
  expect(frame).toHaveClass(
    'public-page-frame',
    'max-lg:[--public-gutter:1rem]'
  )
  expect(frame).not.toHaveClass('max-lg:[&_header]:px-3')
  expect(
    screen.getByRole('button', { name: 'Back to Models' })
  ).not.toHaveClass('max-lg:mx-3')
  expect(frame).toContainElement(apiTab)
  const parameter = await screen.findByRole('button', {
    name: /response_format/,
  })
  fireEvent.click(parameter)
  expect(parameter).toHaveAttribute('aria-expanded', 'true')
  expect(frame).toContainElement(
    screen.getByText('Force JSON object or schema-conforming output', {
      selector: 'p',
    })
  )
  expect(frame).toContainElement(
    screen.getByRole('columnheader', { name: 'RPD' })
  )
  expect(screen.getByText(group)).toHaveClass(
    'max-lg:wrap-anywhere',
    'max-lg:whitespace-normal'
  )
  expect(frame).toHaveClass(
    'max-lg:[--model-tabs-top:var(--public-header-height)]'
  )
})

it('keeps the selected model and performance tab on a slow request, local retry and an empty result', async () => {
  seedPerformanceModel()
  let fail!: () => void
  vi.spyOn(api, 'get')
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = () => reject({ response: { status: 500 } })
      })
    )
    .mockResolvedValue({ data: { success: true, data: { groups: [] } } })
  await renderPricing('/pricing/sample')
  fireEvent.click(await screen.findByRole('tab', { name: 'Performance' }))
  expect(screen.getByLabelText('Loading performance metrics')).toHaveAttribute(
    'aria-busy',
    'true'
  )
  fail()
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(onInternalServerError).not.toHaveBeenCalled()
  expect(
    await screen.findByText(
      'Performance data is not yet available for this model.'
    )
  ).toBeVisible()
  expect(
    screen.getByRole('tab', { name: 'Performance', selected: true })
  ).toBeVisible()
})

it.each([
  [90, 80, 70, 100],
  [99, 100, 50, 0],
])(
  'counts measured hours with failures instead of incidents for %s and preserves zero',
  async (...rates) => {
    seedPerformanceModel()
    const series = rates.map((success_rate, index) => ({
      ts: 1767225600 + index * 3600,
      success_rate,
    }))
    client.setQueryData(['perf-metrics', 'sample'], {
      success: true,
      data: {
        summary: { success_rate: 0, avg_tps: 0 },
        groups: [{ group: 'default', success_rate: 0, series }],
        series,
      },
    })
    await renderPricing('/pricing/sample')
    expect(await screen.findByText('0.00%')).toBeVisible()
    expect(screen.getByText('0 t/s')).toBeVisible()
    expect(screen.getByText('No performance data available')).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: 'Performance' }))
    expect(
      await screen.findByText('Hourly samples below 100% success: 3')
    ).toBeVisible()
    expect(screen.queryByText(/incident/i)).toBeNull()
  }
)

it('preserves public filters through model navigation while omitting unknown text and interim IME input', async () => {
  seedPerformanceModel()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { models: [], groups: [] } },
  })
  const { router } = await renderPricing('/pricing?view=table&tokenUnit=K')
  const input = await screen.findByRole('searchbox', { name: 'Search models' })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'sam' } })
  expect(router.history.location.href).not.toContain('sam')
  fireEvent.compositionEnd(input)
  await waitFor(() =>
    expect(router.history.location.href).toContain('search=sam')
  )
  const name = screen.getByRole('button', { name: 'sample' })
  name.focus()
  await userEvent.setup().keyboard('{Enter}')
  await waitFor(() =>
    expect(router.history.location.href).toContain('/pricing/sample')
  )
  fireEvent.click(await screen.findByRole('tab', { name: 'Performance' }))
  await waitFor(() =>
    expect(router.history.location.href).toContain('tab=performance')
  )
  router.history.back()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(input).toHaveValue('sam')
  expect(router.history.location.href).toContain('tokenUnit=K')
  fireEvent.change(input, { target: { value: 'sk-private-string' } })
  await waitFor(() =>
    expect(router.history.location.href).not.toContain('search=')
  )
  expect(router.history.location.href).not.toContain('private-string')
  await waitFor(() =>
    expect(router.state.location.href).not.toContain('search=')
  )
  expect(screen.getByRole('searchbox', { name: 'Search models' })).toHaveValue(
    'sk-private-string'
  )
  expect(JSON.stringify(router.history.location.state)).not.toContain(
    'sk-private-string'
  )
})

it('keeps both card actions on a shared, wrapping row when comparison is toggled', async () => {
  seedPerformanceModel()
  client.setQueryData(['perf-metrics-summary', 24, ['sample']], {
    success: true,
    data: { models: [] },
  })
  const user = userEvent.setup()
  await renderPricing('/pricing')
  const details = await screen.findByRole('button', { name: 'Details' })
  const footer = details.closest('[data-slot=card-footer]')
  expect(footer).toHaveClass(
    'flex',
    'flex-wrap',
    'items-stretch',
    'gap-x-2',
    '[&>button]:flex-[1_1_7rem]'
  )
  expect(footer).not.toHaveClass('flex-col')
  const metrics = screen.getByLabelText(
    'Performance metrics for the last 24 hours'
  )
  expect(metrics).toHaveClass('w-full')
  expect(metrics).toAppearBefore(details)
  expect(details).toHaveClass('h-auto', 'min-h-11')

  const add = screen.getByRole('button', {
    name: 'Add to comparison sample',
    pressed: false,
  })
  expect(footer).toContainElement(add)
  expect(details).toAppearBefore(add)
  await user.click(add)
  const remove = screen.getByRole('button', {
    name: 'Remove from comparison sample',
    pressed: true,
  })
  expect(footer).toContainElement(remove)
  expect(remove).toHaveClass('h-auto', 'min-h-11', 'whitespace-normal')
})

it('keeps comparison prices in a shared group, with a matching 24 hour metric and unavailable notice', async () => {
  client.setQueryData(['pricing'], {
    success: true,
    data: ['text', 'image', 'vector', 'chat'].map((model_name, id) => ({
      model_name,
      id,
      model_ratio: 1,
      completion_ratio: 1,
      quota_type: id === 1 ? 1 : 0,
      model_price: 0.1,
      enable_groups: ['default'],
      supported_endpoint_types: [id === 1 ? 'image-generation' : 'openai'],
    })),
    usable_group: { default: { desc: 'Default', ratio: 1 } },
    group_ratio: { default: 1 },
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        models: [],
        groups: [
          {
            group: 'default',
            avg_tps: 14,
            success_rate: 99,
            avg_latency_ms: 100,
          },
        ],
        series: [],
      },
    },
  })
  await renderPricing('/pricing')
  fireEvent.click(
    await screen.findByRole('button', { name: 'Add to comparison text' })
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Add to comparison image' })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Compare models' }))
  expect(await screen.findByRole('combobox', { name: 'Group' })).toHaveValue(
    'default'
  )
  expect(
    await screen.findByText(
      'Pricing units differ. Compare each model using its own billing rules.'
    )
  ).toBeVisible()
  expect((await screen.findAllByText('99.00%')).length).toBeGreaterThan(0)
})
