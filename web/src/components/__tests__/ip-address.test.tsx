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
  provider: 'ipwhois',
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
    'ipwho.is',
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

it('keeps location fields paired on wide dialogs and gives each network value a full row', async () => {
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: report },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IpAddress ip={report.ip} />
    </QueryClientProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: report.ip }))
  const location = await screen.findByRole('region', {
    name: 'Approximate location',
  })
  const network = screen.getByRole('region', { name: 'Network' })
  expect(within(location).getByText('Example city').closest('dl')).toHaveClass(
    'grid-cols-1',
    '@2xs/ip:grid-cols-2'
  )
  for (const value of [
    report.asn,
    report.network,
    report.organization,
    report.isp,
  ]) {
    const field = within(network).getByText(value)
    expect(field.closest('dl')).toHaveClass('grid-cols-1')
    expect(field).toHaveClass('min-w-0', 'wrap-anywhere')
  }
})

it('shows identical organization and ISP once and keeps long IPv6 details readable and copyable', async () => {
  const user = userEvent.setup()
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue(undefined)
  const ip = '2001:4860:4860:1234:5678:9abc:def0:1234'
  const organization = 'Hoshin Multimedia Center Inc.'
  const network = '2001:4860:4860:1234:5678:9abc:def0::/112'
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        status: 'ok',
        provider: 'ipwhois',
        version: 6,
        ip,
        network,
        organization,
        isp: organization,
      },
    },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IpAddress ip={ip} />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: ip }))
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Source IP' })
  )
  expect(await dialog.findByText(network)).toHaveClass('wrap-anywhere')
  expect(dialog.getByText('Organization / ISP')).toBeVisible()
  expect(dialog.getAllByText(organization)).toHaveLength(1)
  expect(dialog.queryByText('Approximate location')).not.toBeInTheDocument()
  const address = dialog.getByText(ip, { selector: 'code' })
  expect(address).toHaveAttribute('dir', 'ltr')
  expect(address).toHaveClass('min-w-0', 'wrap-anywhere')
  expect(dialog.getByText('IPv6')).toBeVisible()
  const copy = dialog.getByRole('button', { name: 'Copy to clipboard' })
  expect(copy).toHaveClass('size-11', 'shrink-0')
  await user.click(copy)
  expect(write).toHaveBeenCalledWith(ip)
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
  ['disabled', 'disabled', 'GeoIP lookups are disabled.'],
  ['not_configured', 'mmdb', 'GeoIP lookups are disabled.'],
  ['not_found', 'ipapi', 'No GeoIP data was found for this address.'],
])(
  'explains %s without showing invented location data',
  async (status, provider, message) => {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: { ip: '8.8.8.8', status, provider, version: 4 },
      },
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <IpAddress ip='8.8.8.8' />
      </QueryClientProvider>
    )
    await userEvent.click(screen.getByRole('button', { name: '8.8.8.8' }))
    expect(await screen.findByText(message)).toBeVisible()
    expect(
      screen.getByText(provider === 'ipapi' ? 'ipapi.co' : 'Disabled')
    ).toBeVisible()
    expect(screen.queryByText('Latitude')).not.toBeInTheDocument()
  }
)

it('identifies the fallback that returned the data without changing the configured source', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        ...report,
        provider: 'ipapi',
        fallback_provider: 'ipquery',
        attempted_providers: ['ipapi', 'ipwhois', 'ipquery'],
      },
    },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IpAddress ip={report.ip} />
    </QueryClientProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: report.ip }))
  expect(await screen.findByText(report.city)).toBeVisible()
  const notice = screen.getByRole('status')
  expect(notice).toHaveTextContent('Fallback provider')
  expect(notice).toHaveTextContent('ipquery.io')
  expect(screen.getByText('Primary provider')).toBeVisible()
  expect(screen.getByText('ipapi.co')).toBeVisible()
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  expect(post).toHaveBeenCalledTimes(1)
})

it.each([
  ['not_found', 'No GeoIP data was found for this address.'],
  ['rate_limited', 'All GeoIP providers have reached their lookup limits.'],
  ['unavailable', 'GeoIP lookup failed'],
])(
  'lists the sources tried on %s and clears the message on a successful retry',
  async (status, title) => {
    const user = userEvent.setup()
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            ip: report.ip,
            version: 4,
            provider: 'ipguide',
            status,
            attempted_providers: [
              'ipguide',
              'ipwhois',
              'ipapi',
              'ipquery',
              'freeipapi',
            ],
          },
        },
      })
      .mockResolvedValueOnce({ data: { success: true, data: report } })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <IpAddress ip={report.ip} />
      </QueryClientProvider>
    )
    await user.click(screen.getByRole('button', { name: report.ip }))
    const failure = await screen.findByRole('alert')
    expect(failure).toHaveTextContent(title)
    expect(failure).toHaveTextContent(
      /ip\.guide.*ipwho\.is.*ipapi\.co.*ipquery\.io.*freeipapi\.com/
    )
    expect(post).toHaveBeenCalledTimes(1)
    await user.click(within(failure).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText(report.city)).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText('Fallback provider')).not.toBeInTheDocument()
    expect(post).toHaveBeenCalledTimes(2)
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
