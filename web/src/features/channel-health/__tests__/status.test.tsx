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

import { toIntlLocale } from '@/i18n/languages'
import { resources } from '@/i18n/testing-resources'
import { api } from '@/lib/api'
import { formatNumber } from '@/lib/format'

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

function renderPage(
  groups: GroupMonitor[],
  instance = i18next,
  timestamp = asOf
) {
  client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })
  client.setQueryData(['group-health'], { as_of: timestamp, groups })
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
    level: 1,
    name: 'Group status',
  })
  expect(heading).toHaveClass('text-lg', 'sm:text-xl')
  expect(heading.closest('main')).toHaveClass(
    'public-page-frame',
    'pt-20',
    'lg:pt-24'
  )
  expect(heading.closest('.border-b')).toHaveClass('px-4', 'lg:px-0')
  expect(
    screen.getByText('No public group monitors yet').closest('.isolate')
  ).toHaveClass('px-4', 'lg:px-0')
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

it('matches the four history colors to the legend and reserves red for zero availability', () => {
  renderPage([
    {
      ...online,
      history: [
        { availability: 100, latency_ms: 0 },
        { availability: 100, latency_ms: 500, max_latency_ms: 2500 },
        { availability: 100, max_latency_ms: 10000 },
        { availability: 100, latency_ms: 500, max_latency_ms: 10001 },
        { availability: 100, latency_ms: 30000, max_latency_ms: null },
        { availability: 100, max_latency_ms: 30001 },
        { availability: 99.9, max_latency_ms: 300 },
        { availability: 50, max_latency_ms: 36000 },
        { availability: 0.01 },
        { availability: 0, max_latency_ms: 300 },
        { availability: 0, max_latency_ms: 36000 },
        { availability: 100 },
        { availability: null, max_latency_ms: null },
      ],
    },
  ])
  const cells = screen
    .getByRole('listitem')
    .querySelectorAll('span[aria-hidden="true"]')
  const entries = [
    ['Online (≤10s)', 'bg-success', 0, 2],
    ['Slow response (>10s) / Partial outage', 'bg-warning', 3, 8],
    ['Offline', 'bg-destructive', 9, 10],
    ['No data', 'bg-muted-foreground', 11, 12],
  ] as const
  expect(cells).toHaveLength(13)
  for (const [label, color, first, last] of entries) {
    const swatch = screen.getByText(label).querySelector('[aria-hidden="true"]')
    expect(swatch).toHaveClass(color)
    for (let i = first; i <= last; i++) {
      expect(cells[i]).toHaveClass(color)
      expect(cells[i].className).not.toMatch(/gradient|linear-|from-|to-/)
    }
  }
})

it('shows the selected interval and peak timing on hover and resets the strip on pointer leave', async () => {
  renderPage([
    {
      ...online,
      history: [
        { availability: null, latency_ms: null, max_latency_ms: null },
        { availability: 0, latency_ms: 36000, max_latency_ms: 36000 },
        { availability: 50, latency_ms: 18000, max_latency_ms: 36000 },
        { availability: 100, latency_ms: 200, max_latency_ms: 10000 },
        { availability: 100, latency_ms: 250, max_latency_ms: 10001 },
        { availability: 100, latency_ms: 300, max_latency_ms: 30000 },
        { availability: 100, latency_ms: 350, max_latency_ms: 30001 },
      ],
    },
  ])
  const slider = screen.getByRole('slider')
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(20, 0, 350, 36)
  )
  fireEvent.pointerMove(slider, { pointerType: 'mouse', clientX: 245 })
  const tooltip = await screen.findByRole('tooltip')
  expect(tooltip).toHaveTextContent('Slow response')
  expect(tooltip).toHaveTextContent('100.00%')
  expect(tooltip).toHaveTextContent(/Average latency\s*250ms/)
  expect(tooltip).toHaveTextContent(/Peak latency\s*10,001ms/)
  fireEvent.pointerMove(slider, { pointerType: 'mouse', clientX: 369 })
  expect(tooltip).toHaveTextContent('Very slow response')
  expect(tooltip).toHaveTextContent('30,001ms')
  expect(tooltip.querySelector('[aria-hidden="true"]')).toHaveClass(
    'bg-warning'
  )
  fireEvent.pointerMove(slider, { pointerType: 'mouse', clientX: 145 })
  expect(tooltip).toHaveTextContent('Partial outage')
  expect(tooltip).toHaveTextContent('50.00%')
  expect(tooltip.querySelector('[aria-hidden="true"]')).toHaveClass(
    'bg-warning'
  )
  fireEvent.pointerLeave(slider, { pointerType: 'mouse' })
  expect(screen.getByText('24 hours ago')).toBeVisible()
})

it('lets keyboard and touch users inspect zero, missing and legacy latencies from a single slider', async () => {
  const user = userEvent.setup()
  renderPage([
    {
      ...online,
      history: [
        { availability: null, latency_ms: null, max_latency_ms: null },
        { availability: 100 },
        { availability: 100, latency_ms: 0, max_latency_ms: 0 },
      ],
    },
  ])
  const slider = screen.getByRole('slider')
  act(() => slider.focus())
  const tooltip = await screen.findByRole('tooltip')
  expect(tooltip).toHaveTextContent(/Average latency\s*0ms/)
  expect(slider).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Peak latency 0ms')
  )
  fireEvent.change(slider, { target: { value: '1' } })
  expect(tooltip).toHaveTextContent('No latency data available')
  expect(tooltip).not.toHaveTextContent('0ms')
  fireEvent.keyDown(slider, { key: 'Escape' })
  expect(screen.getByText('24 hours ago')).toBeVisible()
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 300, 36)
  )
  fireEvent.pointerDown(slider, { pointerType: 'touch', clientX: 25 })
  fireEvent.pointerLeave(slider, { pointerType: 'touch' })
  const details = await screen.findByRole('region', { name: 'View details' })
  const row = screen.getByRole('listitem')
  expect(row).not.toContainElement(details)
  expect(slider).toHaveAttribute('aria-controls', details.id)
  expect(slider).toHaveFocus()
  expect(within(row).getByText('24 hours ago')).toBeVisible()
  expect(within(row).getByText('Current')).toBeVisible()
  expect(details).toHaveTextContent('No data')
  expect(details).toHaveClass(
    'bg-popover',
    'text-popover-foreground',
    'max-w-(--available-width)',
    'max-h-(--available-height)',
    'overflow-y-auto',
    'wrap-anywhere'
  )
  expect(slider).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('No data')
  )
  await user.pointer({
    keys: '[TouchA]',
    target: screen.getByRole('heading', { level: 1 }),
  })
  expect(details).not.toBeInTheDocument()
})

it('keeps touch details floating while scrubbing and stepping, then returns focus on close', async () => {
  const user = userEvent.setup()
  renderPage([online])
  const slider = screen.getByRole('slider')
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 480, 36)
  )
  fireEvent.pointerDown(slider, { pointerType: 'touch', clientX: 5 })
  const details = await screen.findByRole('region', { name: 'View details' })
  const controls = within(details)
  const previous = controls.getByRole('button', { name: 'Previous' })
  const next = controls.getByRole('button', { name: 'Next' })
  expect(previous).toBeDisabled()
  expect(details).toHaveTextContent('1 / 48')
  fireEvent.pointerMove(slider, { pointerType: 'touch', clientX: 465 })
  expect(details).toHaveTextContent('42.50%')
  expect(details).toHaveTextContent('47 / 48')
  // Touch browsers can blur the range before a button receives the tap.
  act(() => slider.focus())
  act(() => slider.blur())
  await user.click(next)
  expect(details).toHaveTextContent('100.00%')
  expect(next).toBeDisabled()
  await user.click(previous)
  expect(details).toHaveTextContent('47 / 48')
  await user.click(controls.getByRole('button', { name: 'Close' }))
  expect(details).not.toBeInTheDocument()
  expect(slider).toHaveFocus()
  expect(slider).not.toHaveAttribute('aria-controls')
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  fireEvent.pointerDown(slider, { pointerType: 'pen', clientX: 145 })
  const close = await screen.findByRole('button', { name: 'Close' })
  act(() => close.focus())
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('region', { name: 'View details' })).toBeNull()
  expect(slider).toHaveFocus()
})

it('keeps slow groups online but distinguishes their latest latency in the summary and rows', () => {
  renderPage([
    { ...online, latency_ms: 10000 },
    { ...online, name: 'Slow', latency_ms: 10001 },
    { ...online, name: 'Very slow', latency_ms: 30001 },
  ])
  expect(screen.getByText('3 of 3 groups online')).toBeVisible()
  expect(screen.getByText('Some groups are responding slowly')).toBeVisible()
  const [fast, slow, verySlow] = screen.getAllByRole('listitem')
  expect(within(fast).getByTitle('Online')).toHaveClass('text-success')
  expect(within(slow).getByTitle('Slow response')).toHaveClass('text-warning')
  expect(within(verySlow).getByTitle('Very slow response')).toHaveClass(
    'text-warning'
  )
})

it('keeps selected availability and latency when switching languages or falling back from an invalid locale', async () => {
  const instance = createInstance()
  await instance.init({ lng: 'en', resources, fallbackLng: false })
  const history = [...online.history]
  history[46] = { availability: 42.5, latency_ms: 1234, max_latency_ms: 3456 }
  renderPage([{ ...online, history }], instance)
  const slider = screen.getByRole('slider')
  fireEvent.change(slider, { target: { value: '46' } })
  for (const language of [...Object.keys(resources), 'invalid_locale']) {
    await act(async () => {
      await instance.changeLanguage(language)
    })
    expect(screen.getByText(instance.t('Actual request'))).toBeVisible()
    const locale = toIntlLocale(instance.resolvedLanguage || instance.language)
    expect(
      screen.getByRole('combobox', { name: instance.t('Provider') })
    ).toHaveDisplayValue(
      `${instance.t('All Vendors')} · ${formatNumber(1, locale)}`
    )
    const percent = new Intl.NumberFormat(locale, {
      style: 'percent',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
    expect(
      screen.getByText(percent.format(0.425), { normalizer: (value) => value })
    ).toBeVisible()
    expect(
      screen.getByText(percent.format(0.9125), { normalizer: (value) => value })
    ).toBeVisible()
    expect(
      screen.getByText(
        `${instance.t('Online')} (≤${instance.t('{{value}}s', { value: formatNumber(10, locale) })})`
      )
    ).toBeVisible()
    expect(slider).toHaveAttribute(
      'aria-valuetext',
      expect.stringContaining(
        `${instance.t('Peak latency')} ${instance.t('{{value}}ms', { value: formatNumber(3456, locale) })}`
      )
    )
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
  expect(within(offline).getByTitle('Offline')).toHaveClass('text-destructive')
  expect(within(pending).getByTitle('Awaiting first check')).toHaveClass(
    'text-muted-foreground'
  )
  expect(within(offline).getByText('Idle check')).toBeVisible()
  expect(within(offline).getByText('0.00%')).toBeVisible()
  expect(within(pending).queryByText('Idle check')).not.toBeInTheDocument()
  expect(within(pending).queryByText('Actual request')).not.toBeInTheDocument()
  expect(within(pending).getAllByText('—')).toHaveLength(2)
})

it('distinguishes missing samples, paused monitoring and an outage, and filters by model', async () => {
  const user = userEvent.setup()
  renderPage([
    { ...online, latency_ms: 30001 },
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
  expect(screen.getByTitle('No recent checks')).toHaveClass(
    'text-muted-foreground'
  )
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

it('refreshes an empty group report without showing monitoring instructions', async () => {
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
  expect(screen.getByText(/Last updated/)).toBeVisible()
  expect(screen.queryByText('How monitoring works')).not.toBeInTheDocument()
  expect(screen.queryByText(/Each segment represents/)).not.toBeInTheDocument()
  expect(screen.queryByText(/Every 12 min,/)).not.toBeInTheDocument()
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

it('identifies dates across midnight and marks available intervals colored by average when the peak is missing', async () => {
  const midnight = new Date(2026, 11, 28, 0, 15).getTime() / 1000
  const history = [...online.history]
  history[47] = { availability: 100, latency_ms: 1234 }
  renderPage([{ ...online, history }], i18next, midnight)
  const slider = screen.getByRole('slider')
  fireEvent.focus(slider)
  const tooltip = await screen.findByRole('tooltip')
  expect(tooltip).toHaveTextContent(/Dec 27.*23:45.*Dec 28.*00:15/)
  expect(tooltip).toHaveTextContent('Color based on average latency')
  expect(slider).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Color based on average latency')
  )
  fireEvent.change(slider, { target: { value: '46' } })
  expect(tooltip).not.toHaveTextContent('Color based on average latency')
})

it('keeps a rolling window stable during inspection then restores live data', async () => {
  renderPage([online])
  const slider = screen.getByRole('slider')
  act(() => slider.focus())
  const label = slider.getAttribute('aria-valuetext')
  await act(async () => {
    client.setQueryData(['group-health'], {
      as_of: asOf + 60,
      groups: [{ ...online, history: [{ availability: 0 }] }],
    })
  })
  expect(await screen.findByText('New data available')).toBeInTheDocument()
  expect(slider).toHaveAttribute('aria-valuetext', label)
  fireEvent.keyDown(slider, { key: 'Escape' })
  expect(slider).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('0.00%')
  )
})

it('offers the monitored providers with group counts in place of latency sorting', async () => {
  const user = userEvent.setup()
  renderPage([
    { ...online, model: 'openai/gpt-4o' },
    { ...online, name: 'Reserve', model: 'o3-mini', latency_ms: 1200 },
    { ...online, name: 'Writing', model: 'anthropic/claude-sonnet-4' },
    { ...online, name: 'Vision', model: 'Gemini-2.5-pro' },
    { ...online, name: 'Chat', model: 'zai-org/GLM-4.5' },
    { ...online, name: 'Search', model: 'x-ai/grok-4' },
    { ...online, name: 'Code', model: 'qwen3-coder' },
    { ...online, name: 'Reasoning', model: 'deepseek-reasoner' },
  ])
  expect(screen.queryByRole('button', { name: /Latency/ })).toBeNull()
  const provider = screen.getByRole('combobox', { name: 'Provider' })
  expect(provider).toHaveDisplayValue('All Vendors · 8')
  const controls = screen.getByRole('group', { name: 'Filters' })
  expect(controls).toContainElement(
    screen.getByRole('combobox', { name: 'Status' })
  )
  expect(controls).toContainElement(provider)
  expect(controls).toHaveClass('w-full', 'flex-wrap', '@xl/monitors:w-auto')
  const choices = within(provider)
  for (const name of ['Claude', 'Gemini', 'GLM', 'Grok', 'Qwen', 'DeepSeek']) {
    expect(
      choices.getByRole('option', { name: `${name} · 1` })
    ).toBeInTheDocument()
  }
  expect(choices.queryByRole('option', { name: /Other/ })).toBeNull()
  await user.selectOptions(provider, 'GPT · 2')
  expect(
    screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
  ).toEqual(['Primary', 'Reserve'])
  expect(screen.getByText('2 matching groups · 0 need attention')).toBeVisible()
  expect(screen.getByText('123ms')).toBeVisible()
  await user.selectOptions(provider, 'All Vendors · 8')
  expect(screen.getAllByRole('listitem')).toHaveLength(8)
  expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull()
})

it('prefers the monitored model, falls back to public group aliases and keeps unknown groups selectable', async () => {
  const user = userEvent.setup()
  renderPage([
    { ...online, name: 'GPT-Pro', model: 'claude-haiku-4' },
    { ...online, name: 'CC福利' },
    { ...online, name: '智譜' },
    { ...online, name: 'Custom' },
  ])
  const provider = screen.getByRole('combobox', { name: 'Provider' })
  await user.selectOptions(provider, 'Claude · 2')
  expect(screen.getByText('GPT-Pro')).toBeVisible()
  expect(screen.getByText('CC福利')).toBeVisible()
  await user.selectOptions(provider, 'GLM · 1')
  expect(within(screen.getByRole('listitem')).getByText('智譜')).toBeVisible()
  await user.selectOptions(provider, 'Other · 1')
  expect(within(screen.getByRole('listitem')).getByText('Custom')).toBeVisible()
})

it('intersects provider, status and text filters without changing the global summary and resets all three', async () => {
  const user = userEvent.setup()
  renderPage([
    online,
    { ...online, name: 'Backup', model: 'gpt-4o', status: 'stale' },
    { ...online, name: 'Slow', model: 'gpt-5', latency_ms: 15000 },
    { ...online, name: 'Backup B', model: 'grok-4', status: 'down' },
    { ...online, name: 'Backup C', model: 'gpt-4.1' },
  ])
  const status = screen.getByRole('combobox', { name: 'Status' })
  const provider = screen.getByRole('combobox', { name: 'Provider' })
  const search = screen.getByRole('searchbox')
  await user.selectOptions(status, 'issues')
  await user.tab()
  expect(provider).toHaveFocus()
  await user.selectOptions(provider, 'GPT · 3')
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  fireEvent.change(search, { target: { value: 'backup' } })
  expect(screen.getByText('1 matching groups · 1 need attention')).toBeVisible()
  expect(screen.getByText('3 of 5 groups online')).toBeVisible()
  expect(within(screen.getByRole('listitem')).getByText('Backup')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(search).toHaveValue('')
  expect(status).toHaveValue('all')
  expect(provider).toHaveDisplayValue('All Vendors · 5')
  expect(screen.getAllByRole('listitem')).toHaveLength(5)
})

it('keeps a missing provider selected with zero matches on refresh until filters are cleared', async () => {
  const user = userEvent.setup()
  renderPage([{ ...online, name: 'Codex福利' }])
  const provider = screen.getByRole('combobox', { name: 'Provider' })
  await user.selectOptions(provider, 'GPT · 1')
  await act(async () => {
    client.setQueryData(['group-health'], {
      as_of: asOf + 60,
      groups: [{ ...online, model: 'grok-4' }],
    })
  })
  expect(await screen.findByText('No matching groups')).toBeVisible()
  expect(provider).toHaveDisplayValue('GPT · 0')
  await user.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(provider).toHaveDisplayValue('All Vendors · 1')
  expect(within(provider).queryByRole('option', { name: /GPT/ })).toBeNull()
  expect(screen.getByText('grok-4')).toBeVisible()
})

it('updates histories in place across clock changes and insertions, including duplicate monitors', async () => {
  const duplicate = { ...online, latency_ms: 987 }
  renderPage([online, duplicate])
  const [slider, second] = screen.getAllByRole('slider')
  const bars =
    slider.parentElement?.querySelectorAll('span[aria-hidden="true"]') ?? []
  expect(bars.length).toBe(online.history.length)
  const history = [...online.history]
  history[history.length - 1] = { availability: 0 }
  await act(async () => {
    client.setQueryData(['group-health'], {
      as_of: asOf + 60,
      groups: [
        { ...online, name: 'Backup' },
        { ...online, history, latency_ms: 345 },
        duplicate,
      ],
    })
  })
  expect(await screen.findByText('345ms')).toBeVisible()
  const primary = screen.getAllByRole('slider', {
    name: 'Availability history for Primary',
  })
  expect(primary[0]).toBe(slider)
  expect(primary[1]).toBe(second)
  expect(slider).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('0.00%')
  )
  expect([...bars].every((bar) => bar.isConnected)).toBe(true)
})
