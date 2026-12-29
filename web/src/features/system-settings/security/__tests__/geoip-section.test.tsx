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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'

import { IpAddress } from '@/components/ip-address'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { SecuritySettings } from '..'

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

async function renderGeoIpSettings(fromIp = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => client.clear())
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const history = createRoute({
    getParentRoute: () => auth,
    path: '/history',
    component: () => <IpAddress ip='8.8.8.8' />,
  })
  const settings = createRoute({
    getParentRoute: () => auth,
    path: '/system-settings/security/$section',
    component: SecuritySettings,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([settings, history])]),
    history: createMemoryHistory({
      initialEntries: [fromIp ? '/history' : '/system-settings/security/geoip'],
    }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  if (fromIp) {
    await userEvent.click(
      await screen.findByRole('button', { name: '8.8.8.8' })
    )
    const link = await screen.findByRole('link', { name: 'GeoIP source' })
    expect(link).toHaveAttribute('href', '/system-settings/security/geoip')
    await userEvent.click(link)
  }
  return screen.findByRole('combobox', { name: 'GeoIP source' })
}

test('lets a root user open the disabled source from an IP and review each option before saving', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        ip: '8.8.8.8',
        version: 4,
        provider: 'disabled',
        status: 'disabled',
      },
    },
  })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = userEvent.setup()
  const source = await renderGeoIpSettings(true)
  expect(screen.getByRole('heading', { name: 'GeoIP' })).toBeVisible()
  expect(source).toHaveDisplayValue('Disabled')
  expect(source).toHaveAccessibleDescription(/No IP addresses are shared/)
  expect(within(source).getAllByRole('option')).toHaveLength(4)
  expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled()

  await user.selectOptions(source, 'Local MMDB')
  expect(source).toHaveAccessibleDescription(
    /GEOIP_CITY_DB_PATH.*GEOIP_ASN_DB_PATH/
  )
  await user.selectOptions(source, 'ipwho.is')
  expect(source).toHaveAccessibleDescription(
    /public IP address only when someone clicks/
  )
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(source).toHaveValue('disabled')
  expect(put).not.toHaveBeenCalled()
})

test('preserves a failed source change for retry and saves only GeoIPProvider', async () => {
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: [{ key: 'GeoIPProvider', value: 'ipwhois' }],
      },
    })
    .mockResolvedValue({
      data: { success: true, data: [{ key: 'GeoIPProvider', value: 'ipapi' }] },
    })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValueOnce({ data: { success: false, message: 'Save failed' } })
    .mockResolvedValue({ data: { success: true } })
  const error = vi.spyOn(toast, 'error')
  const user = userEvent.setup()
  const source = await renderGeoIpSettings()
  expect(source).toHaveDisplayValue('ipwho.is')
  await user.selectOptions(source, 'ipapi.co')
  const save = screen.getByRole('button', { name: 'Save Changes' })
  await user.click(save)
  await waitFor(() => expect(error).toHaveBeenCalledWith('Save failed'))
  expect(source).toHaveDisplayValue('ipapi.co')
  await waitFor(() => expect(save).toBeEnabled())
  await user.click(save)
  await waitFor(() => {
    expect(save).toHaveAccessibleName('Save Changes')
    expect(save).toBeDisabled()
  })
  expect(put).toHaveBeenCalledTimes(2)
  expect(put).toHaveBeenLastCalledWith('/api/option/', {
    key: 'GeoIPProvider',
    value: 'ipapi',
  })
})
