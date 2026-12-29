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

async function renderGeoIpPage(ipViewerRole?: number) {
  const fromIp = ipViewerRole !== undefined
  if (fromIp) {
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'viewer', role: ipViewerRole })
  }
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
  }
}

const limited = {
  ip: '8.8.8.8',
  version: 4,
  provider: 'ipapi',
  status: 'rate_limited',
}

test('shows the fallback provider without changing the site source until root selects it', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          ...limited,
          status: 'ok',
          fallback_provider: 'ipquery',
          asn: 'AS15169',
        },
      },
    })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: { ...limited, provider: 'ipquery', status: 'ok', city: 'Town' },
      },
    })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  await renderGeoIpPage(ROLE.SUPER_ADMIN)
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Source IP' })
  )
  expect(await dialog.findByText('AS15169')).toBeVisible()
  expect(dialog.getByRole('status')).toHaveTextContent('ipquery.io')
  const source = dialog.getByRole('combobox', { name: 'GeoIP source' })
  expect(source).toHaveDisplayValue('ipapi.co')
  expect(put).not.toHaveBeenCalled()
  await userEvent.selectOptions(source, 'ipquery.io')
  expect(await dialog.findByText('Town')).toBeVisible()
  expect(dialog.queryByRole('status')).not.toBeInTheDocument()
  expect(source).toHaveDisplayValue('ipquery.io')
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'GeoIPProvider',
    value: 'ipquery',
  })
  expect(post).toHaveBeenLastCalledWith(
    '/api/geoip/lookup',
    { ip: limited.ip, expected_provider: 'ipquery' },
    expect.anything()
  )
})

test('lets root switch a rate-limited source in the dialog and looks up the same IP after saving', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ data: { success: true, data: limited } })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: { ...limited, provider: 'ipwhois', status: 'ok', asn: 'AS15169' },
      },
    })
  let finishSave!: () => void
  const put = vi.spyOn(api, 'put').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishSave = () => resolve({ data: { success: true } })
      })
  )
  await renderGeoIpPage(ROLE.SUPER_ADMIN)
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Source IP' })
  )
  expect(await dialog.findByRole('alert')).toHaveTextContent(/ipapi.co.*limit/i)
  const source = dialog.getByRole('combobox', { name: 'GeoIP source' })
  expect(source).toHaveDisplayValue('ipapi.co')
  expect(source).toHaveAccessibleDescription(/entire site/)
  await user.selectOptions(source, 'ipwho.is')
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'GeoIPProvider',
    value: 'ipwhois',
  })
  expect(source).toBeDisabled()
  expect(source).toHaveDisplayValue('ipwho.is')
  expect(post).toHaveBeenCalledTimes(1)
  finishSave()
  expect(await dialog.findByText('AS15169')).toBeVisible()
  expect(source).toBeEnabled()
  expect(source).toHaveDisplayValue('ipwho.is')
  expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
  expect(post).toHaveBeenCalledTimes(2)
  expect(post).toHaveBeenLastCalledWith(
    '/api/geoip/lookup',
    { ip: limited.ip, expected_provider: 'ipwhois' },
    expect.anything()
  )
})

test('retries with the saved source when a node has not applied the change yet', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ data: { success: true, data: limited } })
    .mockRejectedValueOnce({ response: { status: 409 } })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          ...limited,
          provider: 'ipwhois',
          status: 'ok',
          city: 'Example city',
        },
      },
    })
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
  await renderGeoIpPage(ROLE.SUPER_ADMIN)
  const source = await screen.findByRole('combobox', { name: 'GeoIP source' })
  await user.selectOptions(source, 'ipwho.is')
  expect(
    await screen.findByText(/selected GeoIP source is not active yet/)
  ).toBeVisible()
  expect(source).toHaveDisplayValue('ipwho.is')
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Example city')).toBeVisible()
  expect(post).toHaveBeenLastCalledWith(
    '/api/geoip/lookup',
    { ip: limited.ip, expected_provider: 'ipwhois' },
    expect.anything()
  )
})

test('clears the previous result without a new lookup when root disables GeoIP', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { ...limited, status: 'ok', city: 'Example city' },
    },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  await renderGeoIpPage(ROLE.SUPER_ADMIN)
  expect(await screen.findByText('Example city')).toBeVisible()
  const source = screen.getByRole('combobox', { name: 'GeoIP source' })
  await userEvent.selectOptions(source, 'Disabled')
  expect(await screen.findByText('GeoIP lookups are disabled.')).toBeVisible()
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'GeoIPProvider',
    value: 'disabled',
  })
  expect(screen.queryByText('Example city')).not.toBeInTheDocument()
  expect(post).toHaveBeenCalledTimes(1)
})

test('keeps the previous source and results when saving from the dialog fails', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { ...limited, status: 'ok', city: 'Example city' },
    },
  })
  vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: false, message: 'Save failed' },
  })
  const error = vi.spyOn(toast, 'error')
  await renderGeoIpPage(ROLE.SUPER_ADMIN)
  const source = await screen.findByRole('combobox', { name: 'GeoIP source' })
  await userEvent.selectOptions(source, 'ipwho.is')
  await waitFor(() => expect(error).toHaveBeenCalledWith('Save failed'))
  await waitFor(() => expect(source).toBeEnabled())
  expect(source).toHaveDisplayValue('ipapi.co')
  expect(screen.getByText('Example city')).toBeVisible()
  expect(post).toHaveBeenCalledTimes(1)
})

test('keeps the source read-only and allows retry for a non-root administrator', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ data: { success: true, data: limited } })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: { ...limited, status: 'ok', asn: 'AS15169' },
      },
    })
  await renderGeoIpPage(ROLE.ADMIN)
  expect(await screen.findByRole('alert')).toHaveTextContent(/ipapi.co.*limit/i)
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: 'GeoIP source' })
  ).not.toBeInTheDocument()
  expect(post).toHaveBeenCalledTimes(1)
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('AS15169')).toBeVisible()
})

test('lets a root user open the disabled source from an IP and review each option before saving', async () => {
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
  await renderGeoIpPage(ROLE.SUPER_ADMIN)
  const link = await screen.findByRole('link', { name: 'GeoIP source' })
  expect(link).toHaveAttribute('href', '/system-settings/security/geoip')
  const providers = [
    'Disabled',
    'ipwho.is',
    'ipapi.co',
    'ipquery.io',
    'freeipapi.com',
    'ip.guide',
  ]
  const dialogSource = screen.getByRole('combobox', { name: 'GeoIP source' })
  expect(dialogSource).toHaveValue('disabled')
  expect(dialogSource).toHaveAccessibleDescription(
    /other providers may receive this IP/
  )
  expect(
    within(dialogSource)
      .getAllByRole('option')
      .map((option) => option.textContent)
  ).toEqual(providers)
  await user.click(link)
  expect(await screen.findByRole('heading', { name: 'GeoIP' })).toBeVisible()
  const source = screen.getByRole('combobox', { name: 'GeoIP source' })
  expect(source).toHaveDisplayValue('Disabled')
  expect(source).toHaveAccessibleDescription(/No IP addresses are shared/)
  expect(
    within(source)
      .getAllByRole('option')
      .map((option) => option.textContent)
  ).toEqual(providers)
  expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled()
  const order = { name: 'Automatic fallback' }
  expect(screen.queryByRole('list', order)).not.toBeInTheDocument()

  await user.selectOptions(source, 'ipwho.is')
  expect(source).toHaveAccessibleDescription(
    /public IP address only when someone clicks/
  )
  const fallbacks = screen.getByRole('list', order)
  expect(fallbacks).toHaveClass('flex-wrap')
  expect(
    within(fallbacks)
      .getAllByRole('listitem')
      .map((item) => item.textContent)
  ).toEqual(['ipapi.co', 'ipquery.io', 'freeipapi.com', 'ip.guide'])
  await user.selectOptions(source, 'freeipapi.com')
  expect(
    within(fallbacks)
      .getAllByRole('listitem')
      .map((item) => item.textContent)
  ).toEqual(['ipwho.is', 'ipapi.co', 'ipquery.io', 'ip.guide'])
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(source).toHaveValue('disabled')
  expect(screen.queryByRole('list', order)).not.toBeInTheDocument()
  expect(put).not.toHaveBeenCalled()
})

test('treats a retired source as disabled without automatically saving a remote provider', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: [{ key: 'GeoIPProvider', value: 'mmdb' }] },
  })
  const put = vi.spyOn(api, 'put')
  await renderGeoIpPage()
  const source = await screen.findByRole('combobox', { name: 'GeoIP source' })
  expect(source).toHaveValue('disabled')
  expect(source).toHaveAccessibleDescription(/No IP addresses are shared/)
  expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled()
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
  await renderGeoIpPage()
  const source = await screen.findByRole('combobox', { name: 'GeoIP source' })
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
