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
import { createInstance } from 'i18next'
import { expect, test, vi } from 'vitest'

import { SYSTEM_SETTINGS_VIEW } from '@/components/layout/config/system-settings.config'
import { api } from '@/lib/api'

import { SiteSettings } from '../site'

test('the settings navigation opens an editable notice with its saved value and save action', async ({
  onTestFinished,
}) => {
  const i18n = createInstance()
  await i18n.init({ lng: 'en', resources: {} })
  const groups = SYSTEM_SETTINGS_VIEW.getNavGroups(i18n.t, {})
  const notice = groups
    .flatMap((group) => group.items)
    .flatMap((item) => item.items ?? [])
    .find((entry) => entry.title === 'System Notice')
  expect(notice?.url).toBe('/system-settings/site/notice')

  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: [{ key: 'Notice', value: 'Scheduled' }] },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => client.clear())

  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const page = createRoute({
    getParentRoute: () => auth,
    path: '/system-settings/site/$section',
    component: SiteSettings,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([page])]),
    history: createMemoryHistory({ initialEntries: [String(notice?.url)] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )

  const user = userEvent.setup()
  const editor = await screen.findByRole('textbox', {
    name: 'Announcement content',
  })
  expect(editor).toHaveValue('Scheduled')
  await user.type(editor, ' maintenance')
  await user.click(screen.getByRole('button', { name: 'Save notice' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'Notice',
      value: 'Scheduled maintenance',
    })
  )
})
