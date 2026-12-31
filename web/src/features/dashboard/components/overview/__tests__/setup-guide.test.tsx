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
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { OverviewDashboard } from '../overview-dashboard'

const getAnimationsDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

afterAll(() => {
  if (getAnimationsDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      'getAnimations',
      getAnimationsDescriptor
    )
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

const storageKey = 'dashboard_overview_setup_guide_expanded'
let client: QueryClient
let keyLookupError: Error | null
let keys: {
  id: number
  name: string
  key: string
  status: number
  expired_time?: number
  remain_quota?: number
  model_limits_enabled?: boolean
  model_limits?: string
}[]
let models: string[]
let monitors: number[] | null
let rewards: {
  provider: string
  name: string
  quota: number
  claimed: boolean
}[]
let usage: { created_at: number; count: number; quota: number }[]

beforeEach(() => {
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'dashboard-user',
    role: 1,
    quota: 1000000,
    used_quota: 1000,
    request_count: 1,
  })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  keyLookupError = null
  keys = [{ id: 1, name: 'App key', key: 'masked', status: 1 }]
  models = ['gpt-4o-mini']
  monitors = null
  rewards = []
  usage = []
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    switch (url) {
      case '/api/token/?p=1&size=10':
        if (keyLookupError) throw keyLookupError
        return {
          data: {
            success: true,
            data: {
              items: keys,
            },
          },
        }
      case '/api/status':
        return {
          data: {
            success: true,
            data: {
              api_info_enabled: false,
              announcements_enabled: false,
              faq_enabled: false,
              uptime_kuma_enabled: monitors !== null,
            },
          },
        }
      case '/api/user/topup/info':
        return {
          data: { success: true, data: { social_binding_rewards: rewards } },
        }
      case '/api/user/models':
        return { data: { success: true, data: models } }
      case '/api/uptime/status':
        return {
          data: {
            success: true,
            data: [
              {
                categoryName: 'Production',
                monitors: monitors?.map((status, index) => ({
                  name: `Monitor ${index}`,
                  status,
                  uptime: 0.9,
                })),
              },
            ],
          },
        }
      case '/api/data/self':
        return { data: { success: true, data: usage } }
      default:
        throw new Error(`Unexpected dashboard request: ${url}`)
    }
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.useRealTimers()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
})

async function renderOverview() {
  const router = createRouter({
    routeTree: createRootRoute({ component: OverviewDashboard }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

describe('overview usage summary', () => {
  it('reuses the same account’s recent trend and refreshes the time range after a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_800_000_000_000)
    usage = [{ created_at: 1_800_000_000, count: 2, quota: 250000 }]
    const requests = () =>
      vi.mocked(api.get).mock.calls.filter(([url]) => url === '/api/data/self')
    const first = await renderOverview()
    expect(await screen.findByText('~4 days')).toBeVisible()
    first.unmount()

    vi.setSystemTime(1_800_000_010_000)
    const second = await renderOverview()
    expect(await screen.findByText('~4 days')).toBeVisible()
    expect(requests()).toHaveLength(1)
    second.unmount()

    vi.setSystemTime(1_800_000_061_000)
    usage = [{ created_at: 1_800_000_061, count: 3, quota: 500000 }]
    await renderOverview()
    expect(await screen.findByText('~2 days')).toBeVisible()
    expect(requests()).toHaveLength(2)
    expect(requests()[1][1]).toMatchObject({
      params: { start_timestamp: 1_799_917_261, end_timestamp: 1_800_003_661 },
    })
  })

  it('loads a separate trend when switching accounts within a minute', async () => {
    usage = [{ created_at: 1_800_000_000, count: 2, quota: 250000 }]
    await renderOverview()
    expect(await screen.findByText('~4 days')).toBeVisible()
    usage = []
    act(() => {
      useAuthStore.getState().auth.setUser({
        id: 2,
        role: 1,
        username: 'other',
        quota: 1000000,
      })
    })
    await waitFor(() => {
      expect(
        vi
          .mocked(api.get)
          .mock.calls.filter(([url]) => url === '/api/data/self')
      ).toHaveLength(2)
    })
    expect(screen.getByText('No recent usage')).toBeVisible()
  })
})

describe('overview setup guide', () => {
  it('loads models and hidden monitor data only when the completed guide is opened', async () => {
    const user = userEvent.setup()
    monitors = [1, 0]
    window.localStorage.setItem(
      'dashboard:overview-layout:v1:1',
      JSON.stringify([{ id: 'uptime', hidden: true, full: false }])
    )
    await renderOverview()
    const toggle = await screen.findByRole('button', { name: 'Setup guide' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    const requests = () => vi.mocked(api.get).mock.calls.map(([url]) => url)
    expect(requests()).not.toContain('/api/user/models')
    expect(requests()).not.toContain('/api/uptime/status')

    await user.click(toggle)
    expect(await screen.findByText('1 / 2')).toBeVisible()
    expect(await screen.findByText('gpt-4o-mini')).toBeVisible()
    await user.click(toggle)
    await user.click(toggle)
    expect(screen.getByText('gpt-4o-mini')).toBeVisible()
    expect(requests().filter((url) => url === '/api/user/models')).toHaveLength(
      1
    )
    expect(
      requests().filter((url) => url === '/api/uptime/status')
    ).toHaveLength(1)
  })

  it('skips wallet configuration only for accounts that have seen their reward guide', async () => {
    window.localStorage.setItem('platform-reward-guide:1', 'shown')
    rewards = [
      { provider: 'github', name: 'GitHub', quota: 500000, claimed: false },
    ]
    await renderOverview()
    await screen.findByRole('button', { name: 'Setup guide' })
    expect(api.get).not.toHaveBeenCalledWith('/api/user/topup/info')
    act(() => {
      useAuthStore
        .getState()
        .auth.setUser({ id: 2, username: 'other', role: 1 })
    })
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/api/user/topup/info')
    )
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(await screen.findByText('GitHub')).toBeVisible()
    expect(window.localStorage.getItem('platform-reward-guide:2')).toBe('shown')
  })

  it('drops an expired key from the example at its deadline without waiting for a poll', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_800_000_000_000)
    window.localStorage.setItem(storageKey, 'expanded')
    keys = [{ ...keys[0], expired_time: 1_800_000_005 }]
    await renderOverview()
    await act(() => vi.advanceTimersByTimeAsync(4_999))
    expect(
      screen.getByRole('button', { name: 'Copy ready-to-run curl' })
    ).toBeVisible()

    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(screen.getByText('Needs API key')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Copy ready-to-run curl' })
    ).not.toBeInTheDocument()
  })

  it('shows the dashboard customization button at standard size on the overview', async () => {
    await renderOverview()

    expect(
      await screen.findByRole('button', { name: 'Customize dashboard' })
    ).toHaveClass('h-8', 'text-sm')
  })

  it('saves panel order, visibility and width by account and can restore defaults', async () => {
    monitors = [1]
    const user = userEvent.setup()
    const view = await renderOverview()
    await screen.findByText('Production')
    await user.click(
      screen.getByRole('button', { name: 'Customize dashboard' })
    )
    expect(
      screen.queryByRole('switch', { name: 'Performance health' })
    ).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Uptime · Full width' })
    )
    await user.click(screen.getByRole('button', { name: 'Move Uptime up' }))
    await user.click(screen.getByRole('button', { name: 'Move Uptime up' }))
    await user.click(screen.getByRole('switch', { name: 'Usage at a glance' }))
    await user.click(screen.getByRole('button', { name: 'Done' }))
    view.unmount()
    await renderOverview()
    expect(await screen.findByText('Production')).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: 'Usage at a glance' })
    ).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Customize dashboard' })
    )
    expect(
      screen.getByRole('button', { name: 'Uptime · Full width' })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByRole('button', { name: 'Move Uptime up' })
    ).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Reset to default' }))
    expect(
      screen.getByRole('switch', { name: 'Usage at a glance' })
    ).toBeChecked()
    expect(screen.getByRole('button', { name: 'Move Uptime up' })).toBeEnabled()
    await user.click(screen.getByRole('switch', { name: 'Usage at a glance' }))
    await user.click(screen.getByRole('button', { name: 'Done' }))
    act(() =>
      useAuthStore
        .getState()
        .auth.setUser({ id: 2, role: 1, username: 'other' })
    )
    expect(
      await screen.findByRole('heading', { name: 'Usage at a glance' })
    ).toBeVisible()
  })

  it('uses the monitored service count and skips disabled, expired and exhausted keys', async () => {
    window.localStorage.setItem(storageKey, 'expanded')
    monitors = [1, 0]
    keys = [
      { ...keys[0], status: 2 },
      { ...keys[0], id: 2, expired_time: 1 },
      { ...keys[0], id: 3, remain_quota: 0 },
    ]
    await renderOverview()
    expect(await screen.findByText('1 / 2')).toBeVisible()
    expect(await screen.findByText('Needs API key')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Copy ready-to-run curl' })
    ).not.toBeInTheDocument()
  })

  it('does not turn an empty model list or disabled monitoring into a ready request', async () => {
    window.localStorage.setItem(storageKey, 'expanded')
    models = []
    await renderOverview()
    expect(await screen.findByText('No available models')).toBeVisible()
    expect(screen.queryByText('Online')).not.toBeInTheDocument()
    expect(screen.queryByText(/gpt-4o-mini/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Copy ready-to-run curl' })
    ).not.toBeInTheDocument()
    expect(api.get).not.toHaveBeenCalledWith('/api/uptime/status')
  })

  it('selects a model allowed by the preferred key', async () => {
    window.localStorage.setItem(storageKey, 'expanded')
    keys = [{ ...keys[0], model_limits_enabled: true, model_limits: 'second' }]
    models = ['first', 'second']
    await renderOverview()
    expect(
      await screen.findByRole('button', { name: 'Copy ready-to-run curl' })
    ).toBeVisible()
    expect(screen.getByText('second')).toBeVisible()
    expect(screen.getByText(/"model":"second"/)).toBeVisible()
  })

  it('uses shared theme corners for the expanded setup cards, request preview, and status rows', async () => {
    window.localStorage.setItem(storageKey, 'expanded')
    await renderOverview()

    for (const name of ['Create API Key', 'Add credits', 'Send a request']) {
      const task = await screen.findByRole('link', {
        name: new RegExp(name),
      })
      expect(task).toHaveClass('rounded-md')
      expect(within(task).getByText(name)).not.toHaveClass('truncate')
      expect(task.previousElementSibling).toHaveClass('rounded-md')
      expect(task.closest('ol')).toHaveClass('rounded-md')
    }

    await screen.findByRole('button', { name: 'Copy ready-to-run curl' })
    const preview = screen
      .getByText('First API request')
      .closest('.backdrop-blur')
    expect(preview).toHaveClass('rounded-md')
    expect(
      preview?.querySelector('code')?.parentElement?.parentElement
    ).toHaveClass('rounded-md')
    for (const label of [
      'Monitors online',
      'Auth configured',
      'Model selected',
    ]) {
      expect(screen.getByText(label).parentElement?.parentElement).toHaveClass(
        'rounded-md'
      )
    }
    expect(screen.getByRole('button', { name: /^API Keys/ })).toHaveClass(
      'rounded-md'
    )
  })

  it('centers every completed status icon vertically beside its task card', async () => {
    window.localStorage.setItem(storageKey, 'expanded')
    await renderOverview()

    for (const name of ['Create API Key', 'Add credits', 'Send a request']) {
      const task = await screen.findByRole('link', {
        name: new RegExp(name),
      })
      expect(task.closest('li')).toHaveClass('items-center')
      await waitFor(() =>
        expect(task.previousElementSibling).toHaveClass(
          'items-center',
          'justify-center',
          'border-success/30'
        )
      )
    }
  })

  it('shows usage first and only a header entry when setup is complete', async () => {
    await renderOverview()

    const toggle = await screen.findByRole('button', { name: 'Setup guide' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.getAllByRole('heading').map((heading) => heading.textContent)
    ).toEqual(['Overview', 'Usage at a glance'])
    expect(screen.queryByText('Setup guide complete')).not.toBeInTheDocument()
    expect(screen.queryByText('Setup progress: 3/3')).not.toBeInTheDocument()
    for (const name of ['API Keys', 'Channels', 'Usage Logs', 'Pricing']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    const panel = document.querySelector(
      `[id="${toggle.getAttribute('aria-controls')}"]`
    )
    expect(panel).toBeInTheDocument()
    expect(panel).not.toBeVisible()
  })

  it('toggles the completed guide with the keyboard and restores focus after hiding it', async () => {
    const user = userEvent.setup()
    await renderOverview()
    const toggle = await screen.findByRole('button', { name: 'Setup guide' })

    await user.tab()
    expect(toggle).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const headings = screen.getAllByRole('heading')
    expect(headings[1]).toHaveTextContent('Usage at a glance')
    expect(
      document.querySelector(`[id="${toggle.getAttribute('aria-controls')}"]`)
    ).toBeVisible()
    expect(
      screen.getByRole('heading', {
        name: 'Build on your API gateway in minutes',
      })
    ).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^API Keys/ })).toBeVisible()
    )

    await user.keyboard(' ')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
    await user.click(toggle)
    await user.click(screen.getByRole('button', { name: 'Hide setup guide' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
  })

  it('restores the completed guide preference after remounting', async () => {
    const user = userEvent.setup()
    const first = await renderOverview()
    await user.click(await screen.findByRole('button', { name: 'Setup guide' }))
    first.unmount()

    const second = await renderOverview()
    expect(
      await screen.findByRole('button', { name: 'Setup guide' })
    ).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('button', { name: 'Hide setup guide' }))
    second.unmount()

    await renderOverview()
    expect(
      await screen.findByRole('button', { name: 'Setup guide' })
    ).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Setup guide complete')).not.toBeInTheDocument()
  })

  it('keeps the existing progress banner when an incomplete guide is manually collapsed', async () => {
    const user = userEvent.setup()
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'new-user', role: 1 })
    await renderOverview()

    await user.click(
      await screen.findByRole('button', { name: 'Hide setup guide' })
    )
    expect(screen.getByText('Setup progress: 1/3')).toBeVisible()
    expect(
      screen.getByText('Setup guide is collapsed. Expand it anytime.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'API Keys' })).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Setup guide' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show setup guide' }))
    expect(
      screen.getByRole('button', { name: 'Hide setup guide' })
    ).toBeVisible()
  })

  it('hides the entire setup guide after choosing never show again', async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(storageKey, 'expanded')
    await renderOverview()

    await user.click(screen.getByRole('button', { name: 'Never show again' }))

    expect(
      screen.queryByText('Build on your API gateway in minutes')
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/Setup progress:/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Setup guide' })
    ).not.toBeInTheDocument()
    expect(
      window.localStorage.getItem('dashboard_overview_setup_guide_never_show:1')
    ).toBe('true')
  })

  it('keeps the right-side setup guide entry hidden when it was dismissed before loading', async () => {
    window.localStorage.setItem(
      'dashboard_overview_setup_guide_never_show',
      'true'
    )
    await renderOverview()

    expect(
      screen.queryByRole('button', { name: 'Setup guide' })
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/Setup progress:/)).not.toBeInTheDocument()
    expect(
      window.localStorage.getItem('dashboard_overview_setup_guide_never_show')
    ).toBeNull()
    expect(
      window.localStorage.getItem('dashboard_overview_setup_guide_never_show:1')
    ).toBe('true')
  })

  it('removes the collapsed progress banner when the remaining setup step completes', async () => {
    useAuthStore.getState().auth.setUser({
      id: 1,
      username: 'dashboard-user',
      role: 1,
      quota: 1000000,
    })
    window.localStorage.setItem(storageKey, 'collapsed')
    await renderOverview()
    expect(await screen.findByText('Setup progress: 2/3')).toBeVisible()

    act(() => {
      useAuthStore.getState().auth.setUser({
        id: 1,
        username: 'dashboard-user',
        role: 1,
        quota: 1000000,
        request_count: 1,
      })
    })
    expect(
      await screen.findByRole('button', { name: 'Setup guide' })
    ).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/Setup progress:/)).not.toBeInTheDocument()
  })

  it('does not show a completed setup entry when the key lookup fails', async () => {
    keyLookupError = new Error('Key lookup unavailable')
    await renderOverview()

    expect(
      await screen.findByRole('button', { name: 'Hide setup guide' })
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Setup guide' })
    ).not.toBeInTheDocument()
  })
})
