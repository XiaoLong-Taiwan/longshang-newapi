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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { STATUS_QUERY_KEY, type StatusData } from '@/lib/status-query'

import { DefaultHome } from '../components/default-home'
import { defaultHomeLayout } from '../lib/home-layout'

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})

afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
})

async function renderUsage(status: StatusData, authenticated = false) {
  client.setQueryData(STATUS_QUERY_KEY, status)
  const layout = {
    ...defaultHomeLayout,
    hidden: defaultHomeLayout.sections.filter((section) => section !== 'usage'),
  }
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <DefaultHome authenticated={authenticated} layout={layout} />
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

it('offers visitors two responsive links to the usage tools without loading any account data', async () => {
  const request = vi.spyOn(api, 'get')
  const user = userEvent.setup()
  await renderUsage({})
  const section = screen.getByRole('region', { name: 'Manage every API call' })
  const overview = within(section).getByRole('link', { name: 'Usage overview' })
  const logs = within(section).getByRole('link', { name: 'Usage Logs' })
  expect(overview).toHaveAttribute('href', '/dashboard/models')
  expect(logs).toHaveAttribute('href', '/usage-logs/common')
  expect(overview.parentElement).toHaveClass(
    'grid-cols-1',
    '@2xl/usage:grid-cols-2'
  )
  expect(overview).toHaveAccessibleDescription(/token usage/)
  expect(logs).toHaveAccessibleDescription(/request by ID/)
  await user.tab()
  expect(overview).toHaveFocus()
  await user.tab()
  expect(logs).toHaveFocus()
  expect(request).not.toHaveBeenCalled()
})

it('keeps only the enabled tool for members and hides the whole section when the console is off', async () => {
  await renderUsage(
    { SidebarModulesAdmin: JSON.stringify({ console: { log: false } }) },
    true
  )
  expect(screen.getByRole('link', { name: 'Usage overview' })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Usage Logs' })).toBeNull()
  expect(screen.getByRole('link').parentElement).not.toHaveClass(
    '@2xl/usage:grid-cols-2'
  )

  client.setQueryData(STATUS_QUERY_KEY, {
    HeaderNavModules: { console: false },
  })
  await waitFor(() =>
    expect(
      screen.queryByRole('heading', { name: 'Manage every API call' })
    ).toBeNull()
  )
  expect(screen.queryByRole('link')).toBeNull()
})
