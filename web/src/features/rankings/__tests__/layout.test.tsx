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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { Rankings } from '..'

// The external chart renderer requires a browser canvas, unavailable in jsdom.
vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))
vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: vi.fn() },
}))

afterEach(() => {
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
  vi.restoreAllMocks()
})

async function renderRankings(
  pricing: boolean | { enabled: boolean; requireAuth: boolean } = true
) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  client.setQueryData(STATUS_QUERY_KEY, { HeaderNavModules: { pricing } })
  client.setQueryData(['notice'], { success: true, data: '' })
  useSystemConfigStore.setState({ loading: false })
  const root = createRootRoute()
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: '/rankings/',
        component: Rankings,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/rankings'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

it('keeps ranking panels aligned with the public header and wraps period controls on narrow screens', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        models: [],
        vendors: [],
        top_movers: [],
        top_droppers: [],
        models_history: { points: [], models: [], buckets: 0 },
        vendor_share_history: { points: [], vendors: [], buckets: 0 },
      },
    },
  })
  await renderRankings()
  const title = await screen.findByRole('heading', { name: 'Rankings' })
  const frame = title.closest('.public-page-frame')
  expect(frame).toHaveClass('pt-20', 'lg:pt-24')
  expect(frame).toContainElement(
    await screen.findByRole('heading', { name: 'Top Models' })
  )
  expect(frame).toContainElement(
    screen.getByRole('heading', { name: 'Market Share' })
  )
  expect(title.closest('section')).toHaveClass('max-lg:px-3')
  expect(screen.getByRole('tablist', { name: 'Period' })).toHaveClass(
    'flex-wrap'
  )
  expect(screen.getByRole('tab', { name: 'Last 7 days' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
})

it('wraps long errors in the same public frame when the rankings request fails', async () => {
  const message = `unavailable-${'a'.repeat(96)}`
  vi.spyOn(api, 'get').mockRejectedValue(new Error(message))
  await renderRankings()
  const error = await screen.findByText(message)
  expect(error.closest('.public-page-frame')).toHaveClass('pt-20', 'lg:pt-24')
  expect(error).toHaveClass('wrap-anywhere')
})

it('counts history outside the leaderboard and refreshes a stale weekly snapshot after a failure', async () => {
  const listed = {
    model_name: 'alpha',
    vendor: 'Vendor',
    total_tokens: 200,
    rank: 1,
    share: 200 / 210,
    growth_pct: 0,
  }
  const snapshot = {
    models: [listed],
    vendors: [],
    top_movers: [],
    top_droppers: [],
    models_history: {
      points: [],
      models: [
        { name: 'alpha', total: 200, vendor: 'Vendor' },
        { name: 'Others', total: 10, vendor: 'Various' },
      ],
      buckets: 1,
    },
    vendor_share_history: { points: [], vendors: [], buckets: 0 },
  }
  vi.spyOn(api, 'get')
    .mockRejectedValueOnce(new Error('Temporarily unavailable'))
    .mockResolvedValueOnce({ data: { success: true, data: snapshot } })
    .mockRejectedValueOnce(new Error('Refresh unavailable'))
    .mockResolvedValue({ data: { success: true, data: snapshot } })
  await renderRankings()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('210')).toBeVisible()
  expect(
    screen.getByText('Daily token usage by model over the last 7 days')
  ).toBeVisible()
  expect(
    screen.getByText('Token share by model author over the last 7 days')
  ).toBeVisible()
  expect(screen.getByRole('tab', { name: 'Last 24 hours' })).toBeVisible()
  expect(screen.getByText(/Last updated/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  const stale = await screen.findByText(
    'Refresh failed. Showing the last successful snapshot.'
  )
  expect(screen.getByText('210')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(
    await screen.findByRole('heading', { name: 'Top Models' })
  ).toBeVisible()
  await waitFor(() => expect(stale).not.toBeInTheDocument())
})
function seedRanking() {
  const model = `text-${'preview-'.repeat(6)}2026-09-12`
  const snapshot = {
    models: [
      {
        model_name: model,
        vendor: 'Studio',
        total_tokens: 20,
        rank: 1,
        growth_pct: 0,
      },
    ],
    vendors: [],
    top_movers: [],
    top_droppers: [],
    models_history: {
      points: [
        {
          ts: '2026-01-01T00:00:00Z',
          label: 'Jan 1',
          model,
          vendor: 'Studio',
          tokens: 9,
        },
        {
          ts: '2026-01-01T00:00:00Z',
          label: 'Jan 1',
          model: 'Others',
          vendor: 'Various',
          tokens: 3,
        },
        {
          ts: '2026-01-02T00:00:00Z',
          label: 'Jan 2',
          model,
          vendor: 'Studio',
          tokens: 11,
        },
      ],
      models: [
        { name: model, vendor: 'Studio', total: 20 },
        { name: 'Others', vendor: 'Various', total: 3 },
      ],
      buckets: 2,
    },
    vendor_share_history: {
      points: [
        {
          ts: '2026-01-01T00:00:00Z',
          label: 'Jan 1',
          vendor: 'Studio',
          tokens: 9,
          share: 0.75,
        },
      ],
      vendors: [{ name: 'Studio', total: 9, share: 0.75 }],
      buckets: 1,
    },
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: snapshot },
  })
  return model
}

it('switches rolling periods with the keyboard and points to the current results panel', async () => {
  seedRanking()
  await renderRankings()
  const user = userEvent.setup()
  const week = await screen.findByRole('tab', { name: 'Last 7 days' })
  week.focus()
  for (const [key, name] of [
    ['ArrowRight', 'Last 30 days'],
    ['End', 'Last 365 days'],
    ['Home', 'Last 24 hours'],
  ]) {
    await user.keyboard(`{${key}}`)
    const tab = await screen.findByRole('tab', { name, selected: true })
    expect(tab).toHaveFocus()
    expect(tab.getAttribute('aria-controls')).toBe(
      screen.getByRole('tabpanel', { name }).id
    )
  }
})

it('shows the full version and copy action while omitting disabled catalog links', async () => {
  const model = seedRanking()
  await renderRankings(false)
  expect(await screen.findByText(model, { selector: 'span' })).toHaveClass(
    'wrap-anywhere'
  )
  expect(screen.queryByRole('link', { name: model })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Studio' })).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: `Copy model name ${model}` })
  ).toBeVisible()
  expect(
    screen
      .getByRole('heading', { name: 'LLM Leaderboard' })
      .closest('[data-slot="leaderboard"]')
  ).toHaveClass('order-first')
})

it('previews sign-in requirements on links to a protected catalog', async () => {
  const model = seedRanking()
  await renderRankings({ enabled: true, requireAuth: true })
  expect(await screen.findByText(model, { selector: 'a' })).toHaveAttribute(
    'href',
    `/pricing/${model}`
  )
  expect(screen.getByText('Studio', { selector: 'a' })).toHaveAttribute(
    'href',
    '/pricing?vendor=Studio'
  )
  expect(screen.getByText(model, { selector: 'a' })).toHaveAccessibleName(
    `${model} Sign in required`
  )
})

it('lets keyboard users read the same timestamp, overflow and vendor share as the charts', async () => {
  seedRanking()
  await renderRankings()
  const user = userEvent.setup()
  const triggers = await screen.findAllByRole(
    'button',
    {
      name: 'View data table',
    },
    { timeout: 45_000 }
  )
  expect(triggers).toHaveLength(2)
  await user.click(triggers[0])
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Time' }),
    '2026-01-01T00:00:00Z'
  )
  expect(screen.getByRole('cell', { name: '9' })).toBeVisible()
  expect(screen.getByRole('cell', { name: '3' })).toBeVisible()
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Model' }),
    'Others'
  )
  expect(screen.queryByRole('cell', { name: '9' })).not.toBeInTheDocument()
  await user.click(triggers[1])
  expect(screen.getByRole('cell', { name: '75%' })).toBeVisible()
})
