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
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'

import { IpAddress } from '../ip-address'

afterEach(() => vi.restoreAllMocks())

const report = {
  ip: '8.8.8.8',
  provider: 'mmdb',
  version: 4,
  status: 'ok',
  country: 'Example',
  country_code: 'EX',
  region: 'Example region',
  city: 'Example city',
  latitude: 0,
  longitude: -78.123456,
  timezone: 'America/Guayaquil',
  asn: 'AS123',
  organization: 'Example network',
  isp: 'Example ISP',
  network: '8.8.8.0/24',
}

it('opens on Enter, copies the address and returns focus without opening the enclosing row', async () => {
  const user = userEvent.setup()
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue(undefined)
  const onRowClick = vi.fn()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: report },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <div onClick={onRowClick}>
        <IpAddress ip='8.8.8.8' />
      </div>
    </QueryClientProvider>
  )
  const button = screen.getByRole('button', { name: '8.8.8.8' })
  expect(button).toHaveAttribute('aria-haspopup', 'dialog')
  expect(post).not.toHaveBeenCalled()
  await user.tab()
  await user.keyboard('{Enter}')
  const dialog = await screen.findByRole('dialog', { name: 'Source IP' })
  expect(await within(dialog).findByText('AS123')).toBeVisible()
  expect(post).toHaveBeenCalledWith(
    '/api/geoip/lookup',
    { ip: '8.8.8.8' },
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  )
  for (const text of [
    'IPv4',
    'Local MMDB',
    'Example (EX)',
    'Example region',
    'Example city',
    '0°',
    '-78.123456°',
    'America/Guayaquil',
    'Example network',
    'Example ISP',
    '8.8.8.0/24',
  ]) {
    expect(within(dialog).getByText(text)).toBeVisible()
  }
  await user.click(
    within(dialog).getByRole('button', { name: 'Copy to clipboard' })
  )
  expect(write).toHaveBeenCalledWith('8.8.8.8')
  await user.keyboard('{Escape}')
  await waitFor(() => expect(button).toHaveFocus())
  expect(onRowClick).not.toHaveBeenCalled()
})

it('keeps masked, malformed and non-IP input as plain text', () => {
  const inputs = [
    '***.2.3.4',
    '256.0.0.1',
    'example.org',
    '192.0.2.1/33',
    '::1/129',
    '[::1]:65536',
    'fe80::1%eth0',
    '—',
  ]
  render(inputs.map((ip) => <IpAddress key={ip} ip={ip} />))
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
  for (const value of inputs) expect(screen.getByText(value)).toBeVisible()
})

it('cancels an open lookup when a row refreshes and waits for a click on the replacement address', async () => {
  const user = userEvent.setup()
  const client = createAppQueryClient()
  const post = vi
    .spyOn(api, 'post')
    .mockImplementation(() => new Promise(() => {}))
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <IpAddress ip='8.8.8.8' />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: '8.8.8.8' }))
  expect(await screen.findByRole('status')).toHaveAccessibleName('Loading...')
  const signal = post.mock.calls[0][2]?.signal
  rerender(
    <QueryClientProvider client={client}>
      <IpAddress ip='1.1.1.1' />
    </QueryClientProvider>
  )
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(signal?.aborted).toBe(true)
  expect(post).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: '1.1.1.1' })).toBeVisible()
})

it.each([
  ['192.0.2.1:80', '192.0.2.1'],
  ['[2001:db8::1]:443', '2001:db8::1'],
  ['192.0.2.0/24', '192.0.2.0'],
  ['2001:db8::/32', '2001:db8::'],
  ['::ffff:192.0.2.1', '::ffff:192.0.2.1'],
])('keeps %s visible and submits only its literal IP', async (value, ip) => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { ip, status: 'non_public', provider: 'ipapi', version: 6 },
    },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IpAddress ip={value} />
    </QueryClientProvider>
  )
  const trigger = screen.getByRole('button', { name: value })
  expect(trigger).toHaveClass('wrap-anywhere', 'whitespace-normal')
  await user.click(trigger)
  expect(
    await screen.findByText(
      'Private and reserved IP addresses are not sent to GeoIP providers.'
    )
  ).toBeVisible()
  expect(post).toHaveBeenCalledWith(
    '/api/geoip/lookup',
    { ip },
    expect.anything()
  )
  expect(screen.queryByText('ipapi.co')).not.toBeInTheDocument()
})

it.each([
  ['disabled', 'GeoIP lookups are disabled.'],
  ['not_configured', 'No local GeoIP database is configured.'],
  ['not_found', 'No GeoIP data was found for this address.'],
])(
  'explains %s without showing invented location data',
  async (status, message) => {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: { ip: '8.8.8.8', status, provider: 'mmdb', version: 4 },
      },
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <IpAddress ip='8.8.8.8' />
      </QueryClientProvider>
    )
    await userEvent.click(screen.getByRole('button', { name: '8.8.8.8' }))
    expect(await screen.findByText(message)).toBeVisible()
    expect(screen.queryByText('Latitude')).not.toBeInTheDocument()
  }
)

it('offers manual retry after a failed lookup and shows partial ASN records without coordinates', async () => {
  const user = userEvent.setup()
  const redirect = vi.fn()
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValueOnce({ response: { status: 500 } })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          ip: '2606:4700:4700::1111',
          version: 6,
          provider: 'ipwhois',
          status: 'unavailable',
        },
      },
    })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          ip: '2606:4700:4700::1111',
          version: 6,
          provider: 'ipwhois',
          status: 'ok',
          asn: 'AS13335',
        },
      },
    })
  render(
    <QueryClientProvider client={createAppQueryClient(redirect)}>
      <IpAddress ip='2606:4700:4700::1111' />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: '2606:4700:4700::1111' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'GeoIP lookup failed'
  )
  expect(post).toHaveBeenCalledTimes(1)
  expect(redirect).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('ipwho.is')).toBeVisible()
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('AS13335')).toBeVisible()
  expect(screen.queryByText('Latitude')).not.toBeInTheDocument()
})

it('formats coordinates in the current language and updates an open dialog on language changes', async () => {
  const i18n = createInstance()
  await i18n.init({ lng: 'en', fallbackLng: false, resources: {} })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: report },
  })
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={new QueryClient()}>
        <IpAddress ip='8.8.8.8' />
      </QueryClientProvider>
    </I18nextProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: '8.8.8.8' }))
  for (const language of [
    'en',
    'fr',
    'zhCN',
    'ru',
    'zhTW',
    'vi',
    'ja',
    'invalid_language',
  ]) {
    await act(() => i18n.changeLanguage(language))
    const comma = ['fr', 'ru', 'vi'].includes(language)
    expect(
      await screen.findByText(comma ? '-78,123456°' : '-78.123456°')
    ).toBeVisible()
  }
})
