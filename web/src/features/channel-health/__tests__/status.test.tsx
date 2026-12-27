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
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next, { createInstance } from 'i18next'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, it, vi } from 'vitest'

import { resources } from '@/i18n/config'
import { api } from '@/lib/api'

import { ChannelHealth } from '..'
import type { GroupMonitor } from '../monitor'

vi.mock('@/components/layout', async () => {
  const { SectionPageLayout } =
    await import('@/components/layout/components/section-page-layout')
  return {
    SectionPageLayout,
    PublicLayout: ({ children }: { children: ReactNode }) => children,
  }
})

const asOf = 1796101200
const online: GroupMonitor = {
  name: 'Primary',
  model: 'chat-alpha',
  checked_at: asOf - 60,
  latency_ms: 123,
  status: 'up',
  source: 'traffic',
  availability: 91.25,
  history: [
    ...Array.from({ length: 45 }, () => ({ availability: null })),
    { availability: 0 },
    { availability: 42.5 },
    { availability: 100 },
  ],
}

let client: QueryClient
afterEach(() => client.clear())

function renderPage(groups: GroupMonitor[], instance = i18next) {
  client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })
  client.setQueryData(['group-health'], { as_of: asOf, groups })
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={instance}>
        <ChannelHealth />
      </I18nextProvider>
    </QueryClientProvider>
  )
}

it('uses the console section heading below fixed public navigation on phones and wider screens', () => {
  renderPage([])
  const heading = screen.getByRole('heading', {
    level: 2,
    name: 'Group status',
  })
  expect(heading).toHaveClass('text-lg', 'sm:text-xl')
  expect(heading.closest('main')).toHaveClass('w-full', 'pt-20', 'sm:pt-24')
})

it('keeps mobile refresh accessible without squeezing the heading or placing the timestamp beside it', () => {
  renderPage([])
  const refresh = screen.getByRole('button', { name: 'Refresh' })
  expect(refresh).toHaveClass('max-sm:size-11')
  expect(within(refresh).getByText('Refresh')).toHaveClass('max-sm:sr-only')
  expect(refresh.parentElement).not.toContainElement(
    screen.getByText(/Last updated/)
  )
})

it('fits long group and model names and adapts the search and history to the available panel width', () => {
  const group = { ...online, name: 'G'.repeat(80), model: 'm'.repeat(255) }
  renderPage([group])
  const row = screen.getByRole('listitem')
  expect(row.closest('[data-slot="card"]')).toHaveClass(
    '@container/monitors',
    'w-full'
  )
  expect(row).toHaveClass(
    'grid-cols-1',
    '@3xl/monitors:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]'
  )
  expect(
    within(row).getByRole('heading', { level: 3, name: group.name })
  ).toHaveClass('wrap-anywhere')
  expect(screen.getByText('Idle check model')).toHaveClass('wrap-anywhere')
  expect(screen.getByRole('searchbox').parentElement).toHaveClass(
    'w-full',
    '@xl/monitors:w-64'
  )
  expect(screen.getByRole('slider').parentElement).toHaveClass(
    'gap-0.5',
    '@3xl/monitors:gap-1'
  )
})

it('keeps the unpublished group placeholder compact on phones', () => {
  renderPage([])
  expect(
    screen
      .getByText('No public group monitors yet')
      .closest('[data-slot="empty"]')
  ).toHaveClass('max-sm:min-h-48')
})

it('shows the reported group availability and lets users inspect each interval without exposing request counts', () => {
  renderPage([online])
  expect(screen.getByText('All systems operational')).toBeVisible()
  expect(screen.getByText('91.25%')).toBeVisible()
  expect(screen.getByText('123ms')).toBeVisible()
  expect(screen.getByText('Actual request')).toBeVisible()
  expect(screen.getByText('Idle check model')).toHaveTextContent('chat-alpha')
  expect(screen.queryByText('Idle check')).not.toBeInTheDocument()
  const slider = screen.getByRole('slider', {
    name: 'Availability history for Primary',
  })
  expect(slider).toHaveAttribute('max', '47')
  expect(slider).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('100.00%')
  )
  fireEvent.change(slider, { target: { value: '46' } })
  expect(screen.getByText('42.50%')).toBeVisible()
  expect(slider).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('42.50%')
  )
  fireEvent.change(slider, { target: { value: '45' } })
  expect(screen.getByText('0.00%')).toBeVisible()
  fireEvent.change(slider, { target: { value: '0' } })
  expect(screen.getByText('—')).toBeVisible()
  expect(slider).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('No data')
  )
  fireEvent.blur(slider)
  expect(screen.getByText('24 hours ago')).toBeVisible()
})

it('keeps the selected availability when switching languages or falling back from an invalid locale', async () => {
  const instance = createInstance()
  await instance.init({ lng: 'en', resources, fallbackLng: false })
  renderPage([online], instance)
  const slider = screen.getByRole('slider')
  fireEvent.change(slider, { target: { value: '46' } })
  for (const language of [...Object.keys(resources), 'invalid_locale']) {
    await act(async () => {
      await instance.changeLanguage(language)
    })
    expect(screen.getByText(instance.t('Actual request'))).toBeVisible()
    expect(screen.getByText('42.50%')).toBeVisible()
    expect(screen.getByText('91.25%')).toBeVisible()
  }
})

it('distinguishes a failed idle check from a group with no observations', () => {
  renderPage([
    {
      ...online,
      name: 'Unavailable',
      status: 'down',
      source: 'probe',
      availability: 0,
      history: [{ availability: 0 }],
    },
    {
      ...online,
      name: 'New',
      status: 'pending',
      source: '',
      availability: null,
      checked_at: 0,
      history: [{ availability: null }],
    },
  ])
  const [offline, pending] = screen.getAllByRole('listitem')
  expect(within(offline).getByText('Idle check')).toBeVisible()
  expect(within(offline).getByText('0.00%')).toBeVisible()
  expect(within(pending).queryByText('Idle check')).not.toBeInTheDocument()
  expect(within(pending).queryByText('Actual request')).not.toBeInTheDocument()
  expect(within(pending).getAllByText('—')).toHaveLength(2)
})

it('distinguishes missing samples, paused monitoring and an outage, and filters by model', async () => {
  const user = userEvent.setup()
  renderPage([
    online,
    { ...online, name: 'Backup', model: 'beta', status: 'down' },
    { ...online, name: 'Paused', status: 'paused' },
    { ...online, name: 'Old', status: 'stale' },
    {
      ...online,
      name: 'New',
      status: 'pending',
      source: '',
      availability: null,
      checked_at: 0,
      history: Array.from({ length: 48 }, () => ({ availability: null })),
    },
  ])
  expect(screen.getByText('Some groups are offline')).toBeVisible()
  expect(screen.getByText('1 of 5 groups online')).toBeVisible()
  expect(screen.getByText('Monitoring paused')).toBeVisible()
  expect(screen.getByText('No recent checks')).toBeVisible()
  expect(screen.getByText('Awaiting first check')).toBeVisible()
  expect(screen.queryByText('0.00%')).not.toBeInTheDocument()
  const search = screen.getByRole('searchbox')
  await user.type(search, 'BETA')
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  expect(within(screen.getByRole('listitem')).getByText('Backup')).toBeVisible()
  await user.type(search, 'unknown')
  expect(screen.getByText('No matching groups')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(screen.getAllByRole('listitem')).toHaveLength(5)
})

it('does not claim full uptime before publication and only fetches a snapshot on refresh', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { as_of: asOf, interval_minutes: 12, groups: [online] },
    },
  })
  renderPage([])
  expect(screen.getByText('No public group monitors yet')).toBeVisible()
  expect(screen.queryByText('All systems operational')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText(online.name)).toBeVisible()
  expect(screen.getByText(/Every 12 min,/)).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/group-health')
})

it('keeps the last snapshot after HTTP 499 and lets the user refresh without an automatic replay', async () => {
  const user = userEvent.setup()
  const get = vi
    .spyOn(api, 'get')
    .mockRejectedValue({ response: { status: 499 } })
  renderPage([online])
  const refresh = screen.getByRole('button', { name: 'Refresh' })
  await user.click(refresh)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Refresh failed. Showing the last successful snapshot.'
  )
  expect(screen.getByText(online.name)).toBeVisible()
  expect(get).toHaveBeenCalledTimes(1)

  get.mockResolvedValueOnce({
    data: { success: true, data: { as_of: asOf, groups: [] } },
  })
  await user.click(refresh)
  expect(await screen.findByText('No public group monitors yet')).toBeVisible()
  expect(get).toHaveBeenCalledTimes(2)
})
