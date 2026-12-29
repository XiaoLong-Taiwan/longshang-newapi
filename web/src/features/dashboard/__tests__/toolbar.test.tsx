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
import { cleanup, render, screen, within } from '@testing-library/react'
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
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useUsagePrivacy.setState(useUsagePrivacy.getInitialState(), true)
})

async function renderDashboard(section: 'flow' | 'models', role: number) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'tester', role })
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
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return screen.findByRole('button', { name: 'Filter' })
}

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
