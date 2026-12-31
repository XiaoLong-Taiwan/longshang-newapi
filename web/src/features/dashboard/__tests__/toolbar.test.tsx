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
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import { useUsagePrivacy } from '@/stores/usage-privacy-store'

import { Dashboard } from '..'

vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: () => {} },
}))
vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useUsagePrivacy.setState(useUsagePrivacy.getInitialState(), true)
})

async function renderDashboard(section: 'flow' | 'models', role?: number) {
  if (role !== undefined) {
    useAuthStore.getState().auth.setUser({ id: 1, username: 'tester', role })
  }
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const dashboard = createRoute({
    getParentRoute: () => auth,
    path: '/dashboard/$section',
    component: Dashboard,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([dashboard])]),
    history: createMemoryHistory({ initialEntries: [`/dashboard/${section}`] }),
  })
  await router.load()
  const client = new QueryClient()
  onTestFinished(() => client.clear())
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await act(async () => {
    await vi.dynamicImportSettled()
  })
  return screen.findByRole('button', { name: 'Filter' })
}

it('requests the canonical admin data URL once for both statistics and charts', async () => {
  await renderDashboard('models', ROLE.ADMIN)
  const stats = await screen.findByRole('group', { name: 'Total Count' })
  await waitFor(() => expect(stats).toHaveAttribute('aria-busy', 'false'))
  const queries = vi
    .mocked(api.get)
    .mock.calls.map(([url]) => url)
    .filter((url) => /^\/api\/data\/?$/.test(url))
  expect(queries).toEqual(['/api/data/'])
})

it('waits for the current account before starting only its selected flow request', async () => {
  await renderDashboard('flow')
  const analytics = () =>
    vi
      .mocked(api.get)
      .mock.calls.map(([url]) => url)
      .filter((url) => url.startsWith('/api/data/'))
  expect(analytics()).toEqual([])
  act(() => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'tester', role: ROLE.ADMIN })
  })
  await waitFor(() => expect(analytics()).toEqual(['/api/data/flow']))
  await act(async () => vi.dynamicImportSettled())
  expect(analytics()).toEqual(['/api/data/flow'])
})

it('cancels the pending flow request when returning to model analytics', async () => {
  const user = userEvent.setup()
  await renderDashboard('models', ROLE.USER)
  await screen.findByRole('group', { name: 'Total Count' })
  const requests = () =>
    vi
      .mocked(api.get)
      .mock.calls.filter(([url]) => url === '/api/data/flow/self')
  expect(requests()).toHaveLength(0)
  vi.mocked(api.get).mockImplementationOnce(
    (_url, config) =>
      new Promise<never>((_, reject) => {
        config?.signal?.addEventListener?.('abort', () =>
          reject(new Error('Cancelled'))
        )
      })
  )
  await user.click(screen.getByRole('tab', { name: 'Flow' }))
  await waitFor(() => expect(requests()).toHaveLength(1))
  const signal = requests()[0][1]?.signal
  expect(signal?.aborted).toBe(false)
  await user.click(screen.getByRole('tab', { name: 'Model Call Analytics' }))
  await waitFor(() => expect(signal?.aborted).toBe(true))
})

it('reuses user analytics for a minute by account and moves the window when refreshing', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(1_800_000_000_000)
  const user = userEvent.setup()
  await renderDashboard('models', ROLE.ADMIN)
  const requests = () =>
    vi.mocked(api.get).mock.calls.filter(([url]) => url === '/api/data/users')
  const showUsers = async () => {
    await user.click(screen.getByRole('tab', { name: 'User Analytics' }))
    await screen.findByText('User Consumption Ranking')
  }
  const showModels = async () => {
    await user.click(screen.getByRole('tab', { name: 'Model Call Analytics' }))
    await screen.findByRole('group', { name: 'Total Count' })
  }
  await showUsers()
  await waitFor(() => expect(requests()).toHaveLength(1))
  await showModels()

  vi.setSystemTime(1_800_000_010_000)
  await showUsers()
  expect(requests()).toHaveLength(1)
  await showModels()

  vi.setSystemTime(1_800_000_061_000)
  await showUsers()
  await waitFor(() => expect(requests()).toHaveLength(2))
  expect(requests()[1][1]).toMatchObject({
    params: { start_timestamp: 1_799_913_661, end_timestamp: 1_800_000_061 },
  })
  act(() => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 2, username: 'other', role: ROLE.ADMIN })
  })
  await waitFor(() => expect(requests()).toHaveLength(3))
  act(() => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 2, username: 'other', role: ROLE.SUPER_ADMIN })
  })
  await waitFor(() => expect(requests()).toHaveLength(4))
})

it('keeps the privacy and filter buttons beside all three admin tabs on phones', async () => {
  // The filter dialog's scroll area checks for running animations in browsers.
  if (!('getAnimations' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value: () => [],
    })
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
    })
  }
  const user = userEvent.setup()
  const filter = await renderDashboard('flow', ROLE.ADMIN)
  const eye = screen.getByRole('button', { name: 'Hide usage and costs' })
  const flow = screen.getByRole('tab', { name: 'Flow', selected: true })
  const tabs = flow.closest<HTMLElement>('[role="tablist"]')
  const actions = filter.parentElement
  const toolbar = actions?.parentElement

  expect(tabs).toContainElement(
    screen.getByRole('tab', { name: 'User Analytics' })
  )
  expect(toolbar).toContainElement(tabs)
  expect(toolbar).toHaveClass(
    'grid',
    'grid-cols-[minmax(0,1fr)_auto]',
    'sm:flex'
  )
  expect(tabs).toHaveClass('max-w-full', 'max-sm:overflow-x-auto')
  expect(tabs).not.toHaveClass('flex-wrap')
  expect(actions).toContainElement(eye)
  expect(actions).not.toHaveClass('flex-wrap')
  expect(eye).toHaveClass('max-sm:size-11')
  expect(filter).toHaveClass('max-sm:size-11')
  expect(within(filter).getByText('Filter')).toHaveClass('max-sm:sr-only')

  await user.click(eye)
  expect(eye).toHaveAccessibleName('Show usage and costs')
  await user.tab()
  expect(filter).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(
    await screen.findByRole('dialog', { name: 'Flow Filters' })
  ).toBeVisible()
})

it('keeps the model preferences accessible beside the mobile filter for regular users', async () => {
  const user = userEvent.setup()
  const filter = await renderDashboard('models', ROLE.USER)
  const preferences = screen.getByRole('button', { name: 'Preferences' })
  expect(screen.queryByRole('tab', { name: 'User Analytics' })).toBeNull()
  expect(filter.parentElement).toContainElement(preferences)
  expect(preferences).toHaveClass('max-sm:size-11')
  expect(within(preferences).getByText('Preferences')).toHaveClass(
    'max-sm:sr-only'
  )
  await user.click(preferences)
  expect(
    await screen.findByRole('dialog', { name: 'Model Analytics Defaults' })
  ).toBeVisible()
})
