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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { ChannelHealth } from '..'

let client: QueryClient

afterEach(() => {
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
})

async function renderChannelHealth() {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(STATUS_QUERY_KEY, {})
  client.setQueryData(['notice'], { success: true, data: '' })
  client.setQueryData(['group-health'], { as_of: 1796101200, groups: [] })
  useSystemConfigStore.setState({ loading: false })
  const root = createRootRoute()
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: '/channel-health',
        component: ChannelHealth,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/channel-health'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const navigation = await screen.findByRole('navigation')
  const header = navigation.closest('header')
  if (!header) throw new Error('Expected navigation in the page header')
  return within(header)
}

it('keeps the console header and active navigation on group status for signed-in users', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'alice', role: ROLE.USER })
  const header = await renderChannelHealth()
  expect(header.getByRole('link', { name: 'Group status' })).toHaveAttribute(
    'aria-current',
    'page'
  )
  for (const name of [
    'Toggle Sidebar',
    'Search',
    'Notifications',
    'Change language',
    'Toggle theme',
  ]) {
    expect(header.getByRole('button', { name })).toBeVisible()
  }
  const main = screen.getByRole('main')
  expect(main.closest('.public-page-frame')).toBeNull()
  const title = within(main).getByRole('heading', {
    level: 2,
    name: 'Group status',
  })
  expect(title).toHaveClass('text-lg', 'sm:text-xl')
  expect(title.closest('.border-b')).toHaveClass('lg:px-8')
  expect(title.closest('.border-b')).toContainElement(
    within(main).getByRole('button', { name: 'Refresh' })
  )
  expect(main).toContainElement(title.closest('.overflow-auto'))
  await user.click(header.getByRole('button', { name: 'Change language' }))
  expect(await screen.findByRole('menu')).toBeVisible()
})

it('keeps public navigation and sign-in available to guests on group status', async () => {
  const header = await renderChannelHealth()
  expect(header.getByRole('navigation').parentElement).toHaveClass(
    'public-page-frame'
  )
  const main = screen.getByRole('main')
  expect(main).toHaveClass('public-page-frame', 'pt-20', 'lg:pt-24')
  expect(main.querySelector('.public-page-frame')).toBeNull()
  expect(header.getByText('Sign in').closest('a')).toHaveAttribute(
    'href',
    '/sign-in'
  )
  expect(
    header.getByRole('button', { name: 'Toggle navigation menu' })
  ).toHaveAttribute('aria-expanded', 'false')
  expect(header.queryByRole('button', { name: 'Search' })).toBeNull()
})
