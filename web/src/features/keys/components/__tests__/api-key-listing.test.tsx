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
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { ApiKeys } from '../../index'
import { apiKeySchema, type ApiKey } from '../../types'
import { ApiKeyQuotaCell } from '../api-key-quota-cell'
import { useApiKeysColumns } from '../api-keys-columns'

const now = 1_700_000_000_000
const key = apiKeySchema.parse({
  id: 7,
  name: 'production',
  key: 'demo********1234',
  status: 1,
  remain_quota: 40_000_000,
  used_quota: 60_000_000,
  unlimited_quota: false,
  expired_time: -1,
  created_time: 0,
  accessed_time: 0,
  group: 'default',
  model_limits_enabled: false,
})
const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  nsSeparator: false,
  initAsync: false,
})
const clients: QueryClient[] = []

function QuotaTable(props: { apiKey: ApiKey }) {
  const columns = useApiKeysColumns(now).filter(
    (column) => column.id === 'quota'
  )
  // This test fixture renders TanStack Table directly without React Compiler.
  // eslint-disable-next-line react/incompatible-library
  const table = useReactTable({
    columns,
    data: [props.apiKey],
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <table>
      <thead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id}>
            {group.headers.map((header) => (
              <th key={header.id}>
                {flexRender(
                  header.column.columnDef.header,
                  header.getContext()
                )}
              </th>
            ))}
          </tr>
        ))}
      </thead>
      <tbody>
        {table.getRowModel().rows.map((row) => (
          <tr key={row.id}>
            {row.getVisibleCells().map((cell) => (
              <td key={cell.id}>
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function renderQuota(apiKey: ApiKey = key) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, enabled: false } },
  })
  clients.push(client)
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <QuotaTable apiKey={apiKey} />
      </QueryClientProvider>
    </I18nextProvider>
  )
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.clear()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: {} } })
})
afterEach(() => {
  cleanup()
  toast.dismiss()
  vi.useRealTimers()
  localStorage.clear()
  clients.splice(0).forEach((client) => client.clear())
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})

it('shows desktop remaining and used amounts side by side without labels, with the currency only in the header', () => {
  renderQuota()
  expect(
    screen.getByRole('columnheader', { name: 'Quota ($)' })
  ).toBeInTheDocument()
  const trigger = screen.getByRole('button', {
    name: /Remaining 80; Remaining percentage 40%; Used amount 120/,
  })
  expect(trigger).toHaveTextContent('80120')
  expect(trigger).not.toHaveTextContent(/Remaining|Used amount/)
  expect(
    trigger.querySelector('[data-slot="api-key-quota-values"]')
  ).toHaveClass('grid-cols-2')
  expect(within(trigger).getByText('80')).toHaveClass('text-left')
  expect(within(trigger).getByText('120')).toHaveClass('text-right')
  expect(trigger.parentElement).toHaveClass('max-w-45')
  expect(trigger).not.toHaveTextContent('$')
  expect(trigger.querySelector('svg')).toBeNull()
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
})

it.each([
  ['unused', 500000, 0, 100, 'text-emerald-500'],
  ['low remaining', 150000, 350000, 30, 'text-amber-500'],
  ['critical remaining', 50000, 450000, 10, 'text-rose-500'],
  ['exhausted', 0, 500000, 0, null],
  ['overdrawn', -50000, 500000, 0, null],
  ['zero total', 0, 0, 0, null],
  ['negative total', -500000, 100000, 0, null],
])(
  'renders the %s progress without invalid values or hiding negative balances',
  (_label, remaining, used, percentage, color) => {
    renderQuota({ ...key, remain_quota: remaining, used_quota: used })
    const button = screen.getByRole('button')
    const progress = screen.getByRole('progressbar')
    expect(progress).toHaveAttribute('aria-valuenow', String(percentage))
    if (color) expect(progress).toHaveClass(color)
    if (remaining < 0) {
      expect(
        within(button).getByText(remaining === -500000 ? '-1' : '-0.1')
      ).toHaveClass('text-destructive')
    }
  }
)

it('shows unlimited with cumulative usage and explains it on demand', async () => {
  renderQuota({ ...key, unlimited_quota: true })
  const button = screen.getByRole('button', { name: /Unlimited/ })
  expect(button).toHaveTextContent('Unlimited')
  expect(button).toHaveTextContent('Unlimited120')
  expect(button).not.toHaveTextContent(/Remaining|Used amount/)
  expect(within(button).getByText('Unlimited')).toHaveClass('text-left')
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  await userEvent.click(button)
  const detail = await screen.findByRole('dialog')
  expect(within(detail).getByText('120')).toBeInTheDocument()
  expect(detail).toHaveTextContent(
    'This API key has no quota limit. Requests still require available wallet or subscription quota.'
  )
})

it('keeps small custom-currency amounts exact and shows full values in the detail', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      customCurrencySymbol: '🐱',
    },
  })
  renderQuota({ ...key, remain_quota: 1900, used_quota: 1100 })
  expect(
    screen.getByRole('columnheader', { name: 'Quota (🐱)' })
  ).toBeInTheDocument()
  const button = screen.getByRole('button')
  expect(button).toHaveTextContent('0.0038')
  expect(button).not.toHaveTextContent('🐱')
  await userEvent.click(button)
  const detail = await screen.findByRole('dialog')
  expect(within(detail).getByText('0.0022')).toBeInTheDocument()
  expect(within(detail).getByText('0.006')).toBeInTheDocument()
})

it.each([
  ['disabled', { status: 2 }],
  ['expired status', { status: 3 }],
  ['exhausted status', { status: 4 }],
  ['expired timestamp', { expired_time: now / 1000 - 1 }],
])('renders the %s progress bar in a neutral color', (_label, overrides) => {
  renderQuota({ ...key, ...overrides })
  expect(screen.getByRole('progressbar')).toHaveClass(
    'text-muted-foreground/60'
  )
})

it('recalculates the progress when remaining quota is edited', () => {
  const { rerender } = render(
    <I18nextProvider i18n={i18n}>
      <ApiKeyQuotaCell apiKey={key} now={now} />
    </I18nextProvider>
  )
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
  rerender(
    <I18nextProvider i18n={i18n}>
      <ApiKeyQuotaCell
        apiKey={{ ...key, remain_quota: 90_000_000 }}
        now={now}
      />
    </I18nextProvider>
  )
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '60')
  expect(screen.getByText('180')).toBeInTheDocument()
})

it('opens details with the keyboard and restores focus when Escape closes them', async () => {
  renderQuota()
  const user = userEvent.setup()
  const button = screen.getByRole('button')
  act(() => button.focus())
  await user.keyboard('{Enter}')
  const detail = await screen.findByRole('dialog')
  expect(within(detail).getByText('80')).toBeInTheDocument()
  expect(within(detail).getByText('120')).toBeInTheDocument()
  expect(within(detail).getByText('200')).toBeInTheDocument()
  expect(within(detail).getByText('Remaining percentage')).toBeInTheDocument()
  expect(within(detail).getByText('40%')).toBeInTheDocument()
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(button).toHaveFocus()
})

it('keeps a long amount within its column while showing the full amount in details', async () => {
  renderQuota({ ...key, remain_quota: 123456789000000, used_quota: 0 })
  const button = screen.getByRole('button')
  expect(button).toHaveClass('w-full', 'min-w-0')
  expect(within(button).getByText('246,913,578')).toHaveClass('truncate')
  await userEvent.click(button)
  expect(
    within(await screen.findByRole('dialog')).getAllByText('246,913,578')
  ).toHaveLength(2)
})

function KeysPage() {
  return (
    <>
      <ApiKeys />
      <Toaster />
    </>
  )
}

async function renderKeysPage(
  status = 1,
  overrides: Partial<ApiKey> = {},
  systemStatus: Record<string, unknown> = {},
  list: { total?: number; failOnce?: boolean; initialEntry?: string } = {}
) {
  let failOnce = list.failOnce
  let currentKey = { ...key, status, ...overrides }
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url.startsWith('/api/token/')) {
      if (failOnce) {
        failOnce = false
        return { data: { success: false, message: 'Unavailable' } }
      }
      const items =
        url.includes('p=2') || url.includes('status=2')
          ? [{ ...currentKey, name: 'standby', id: 99, status: 2 }]
          : [currentKey]
      const total = url.includes('status=2') ? 1 : (list.total ?? 1)
      return {
        data: { success: true, data: { items, total } },
      }
    }
    return { data: { success: true, data: { default: { ratio: 1 } } } }
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url.startsWith('/api/token/search?')) {
      const item = url.includes('status=2')
        ? { ...currentKey, name: 'standby', id: 99, status: 2 }
        : currentKey
      return { data: { success: true, data: { items: [item], total: 1 } } }
    }
    return { data: { success: true, data: { key: 'fake-key-for-test-only' } } }
  })
  const put = vi.spyOn(api, 'put').mockImplementation(async (_url, data) => {
    const update = data as { id: number; status: number }
    currentKey = { ...currentKey, status: update.status }
    return { data: { success: true, data: currentKey } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(['status'], systemStatus)
  clients.push(client)
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const keysRoute = createRoute({
    getParentRoute: () => auth,
    path: 'keys/',
    component: KeysPage,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([keysRoute])]),
    history: createMemoryHistory({
      initialEntries: [list.initialEntry ?? '/keys/'],
    }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  if (vi.isFakeTimers()) {
    await act(() => vi.advanceTimersByTimeAsync(0))
  } else if (!list.failOnce) {
    await screen.findByText(currentKey.name, {}, { timeout: 5000 })
  }
  return { post, put, client, router }
}

it('shows key actions and filters without a dashboard access-token prompt', async () => {
  await renderKeysPage()
  expect(screen.getByRole('button', { name: 'Create API Key' })).toBeVisible()
  expect(
    screen.getByPlaceholderText('Filter by name, ID, or key...')
  ).toBeVisible()
  expect(screen.queryByText('Use an API key for model requests.')).toBeNull()
  expect(
    screen.queryByRole('link', {
      name: 'Manage access tokens for the dashboard API',
    })
  ).toBeNull()
})

it('combines creation and last use while keeping expiry, models and IP restrictions separate', async () => {
  await renderKeysPage()
  for (const name of ['Name', 'API Key', 'Group', 'Models', 'IP Restriction']) {
    expect(screen.getByRole('columnheader', { name })).toBeInTheDocument()
  }
  expect(screen.getByRole('columnheader', { name: 'Time' })).toBeInTheDocument()
  expect(
    screen.getByRole('columnheader', { name: 'Expires' })
  ).toBeInTheDocument()
  const timeCell = screen.getByRole('cell', { name: /Created.*Last Used/ })
  expect(within(timeCell).getByText('Last Used')).toBeInTheDocument()
  const quotaHeader = screen.getByRole('columnheader', { name: 'Quota ($)' })
  const quotaTrigger = screen.getByRole('button', {
    name: /Remaining 80; Remaining percentage 40%; Used amount 120/,
  })
  expect(quotaHeader).not.toHaveClass('pr-8')
  expect(quotaTrigger.closest('td')).not.toHaveClass('pr-8')
})

it('uses one search field for names and keys and keeps the status filter when restarting pagination', async () => {
  vi.useFakeTimers()
  const { post, router } = await renderKeysPage(
    1,
    {},
    {},
    {
      initialEntry: '/keys/?page=2',
      total: 21,
    }
  )
  const input = screen.getByLabelText('Filter by name, ID, or key...')
  expect(screen.queryByRole('button', { name: 'Search by API key' })).toBeNull()
  expect(screen.queryByPlaceholderText('Filter by API key...')).toBeNull()
  expect(input).toHaveAttribute('autocomplete', 'off')
  expect(input).toHaveAttribute('spellcheck', 'false')
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: '測試' } })
  await act(() => vi.advanceTimersByTimeAsync(500))
  expect(post).not.toHaveBeenCalled()
  fireEvent.compositionEnd(input)
  await act(() => vi.advanceTimersByTimeAsync(500))
  expect(post).toHaveBeenLastCalledWith('/api/token/search?p=1&size=20', {
    query: '測試',
  })
  expect(router.state.location.searchStr).not.toContain('page=')
  expect(router.state.location.searchStr).not.toContain('filter=')
  await act(async () =>
    router.navigate({ to: '/keys', search: { status: ['2'] } })
  )
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(post).toHaveBeenLastCalledWith(
    '/api/token/search?status=2&p=1&size=20',
    {
      query: '測試',
    }
  )
  fireEvent.change(input, { target: { value: 'A'.repeat(48) } })
  expect(input).toHaveAttribute('type', 'password')
  fireEvent.change(input, { target: { value: 'stand' } })
  expect(input).toHaveAttribute('type', 'text')
})

it('restores dates hidden by the old default and preserves unrelated column preferences', async () => {
  localStorage.setItem(
    'api-keys:column-visibility',
    JSON.stringify({
      created_time: false,
      accessed_time: false,
      expired_time: false,
      model_limits: false,
    })
  )
  await renderKeysPage()
  expect(screen.getByRole('columnheader', { name: 'Time' })).toBeInTheDocument()
  expect(
    screen.getByRole('columnheader', { name: 'Expires' })
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('columnheader', { name: 'Models' })
  ).not.toBeInTheDocument()
})

it.each([
  [1, 'Disable', 2, 'Disabled'],
  [2, 'Enable', 1, 'Enabled'],
])(
  'keeps status %s toggling at its original row button without fetching a full key',
  async (status, action, nextStatus, nextLabel) => {
    const { post, put } = await renderKeysPage(status)
    const user = userEvent.setup()
    const button = screen.getByRole('button', { name: action })
    act(() => button.focus())
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/token/?status_only=true', {
        id: 7,
        status: nextStatus,
      })
    )
    await screen.findByText(nextLabel)
    expect(post).not.toHaveBeenCalled()
  }
)

it('keeps expired status when the server refuses reactivation', async () => {
  const { put, post } = await renderKeysPage(3)
  put.mockResolvedValue({ data: { success: false, message: 'Token expired' } })
  await userEvent.click(screen.getByRole('button', { name: 'Enable' }))
  await screen.findByText('Token expired')
  expect(screen.getByText('Expired')).toBeInTheDocument()
  expect(screen.queryByText('Enabled')).not.toBeInTheDocument()
  expect(post).not.toHaveBeenCalled()
})

it.each([true, false])(
  'fetches a full key only on explicit copy and honors permission success=%s',
  async (success) => {
    const user = userEvent.setup()
    const { post } = await renderKeysPage()
    post.mockResolvedValue(
      success
        ? { data: { success: true, data: { key: 'fake-key-for-test-only' } } }
        : { data: { success: false, message: 'Verification required' } }
    )
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(post).not.toHaveBeenCalled()
    await user.click(screen.getByRole('menuitem', { name: 'Copy Key' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/token/7/key'))
    if (success) {
      await waitFor(() =>
        expect(copy).toHaveBeenCalledWith('sk-fake-key-for-test-only')
      )
    } else {
      await screen.findByText('Verification required')
      expect(copy).not.toHaveBeenCalled()
    }
  }
)

it('opens an AstrLink link with fetched group models for an unlimited key', async () => {
  const user = userEvent.setup()
  const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
  const { post } = await renderKeysPage(
    1,
    {
      name: '测试gpt',
      group: 'gpt-ultrafast',
      model_limits_enabled: false,
      model_limits: '',
    },
    {
      system_name: 'New API',
      server_address: 'https://relay.example.com/',
    }
  )
  const getSpy = vi.mocked(api.get)
  const previousImpl = getSpy.getMockImplementation()
  getSpy.mockImplementation(async (url, config) => {
    if (url === '/api/user/models') {
      return {
        data: { success: true, data: ['gpt-5.4', 'gpt-5.4-mini'] },
      }
    }
    return previousImpl
      ? previousImpl(url, config)
      : { data: { success: true, data: {} } }
  })

  try {
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(post).not.toHaveBeenCalled()
    await user.click(screen.getByRole('menuitem', { name: 'AstrLink' }))

    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/token/7/key'))
    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1))
    expect(getSpy).toHaveBeenCalledWith('/api/user/models', {
      params: { group: 'gpt-ultrafast' },
    })

    const [openedUrl, target, features] = openSpy.mock.calls[0]
    expect(target).toBe('_blank')
    expect(features).toBe('noopener')
    expect(String(openedUrl)).toMatch(/^astrlink:\/\/v1\/providers\/import\?/)
    const params = new URLSearchParams(
      String(openedUrl).slice('astrlink://v1/providers/import?'.length)
    )
    expect(params.get('kind')).toBe('newapi')
    expect(params.get('name')).toBe('New API - 测试gpt')
    expect(params.get('base_url')).toBe('https://relay.example.com')
    expect(params.get('api_key')).toBe('sk-fake-key-for-test-only')
    expect(params.get('models')).toBe('gpt-5.4,gpt-5.4-mini')
  } finally {
    openSpy.mockRestore()
  }
})

it('uses explicit model limits for AstrLink without fetching user models', async () => {
  const user = userEvent.setup()
  const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
  const { post } = await renderKeysPage(
    1,
    {
      name: '限定模型',
      group: 'default',
      model_limits_enabled: true,
      model_limits: 'gpt-5.4,claude-sonnet-4-6',
    },
    {
      system_name: 'New API',
      server_address: 'https://relay.example.com/',
    }
  )
  const getSpy = vi.mocked(api.get)
  getSpy.mockClear()

  try {
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'AstrLink' }))

    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/token/7/key'))
    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1))
    expect(getSpy).not.toHaveBeenCalledWith(
      '/api/user/models',
      expect.anything()
    )
    expect(getSpy).not.toHaveBeenCalledWith('/api/user/models')

    const params = new URLSearchParams(
      String(openSpy.mock.calls[0][0]).slice(
        'astrlink://v1/providers/import?'.length
      )
    )
    expect(params.get('models')).toBe('gpt-5.4,claude-sonnet-4-6')
  } finally {
    openSpy.mockRestore()
  }
})

it('merges models across custom auto_groups and still opens AstrLink if model lookup fails', async () => {
  const user = userEvent.setup()
  const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
  await renderKeysPage(
    1,
    {
      name: '自动分组',
      group: 'auto',
      auto_groups: ['vip', 'default'],
      model_limits_enabled: false,
    },
    {
      server_address: 'https://relay.example.com',
    }
  )
  const getSpy = vi.mocked(api.get)
  const previousImpl = getSpy.getMockImplementation()
  getSpy.mockImplementation(async (url, config) => {
    if (url === '/api/user/models') {
      const group = (config as { params?: { group?: string } } | undefined)
        ?.params?.group
      if (group === 'vip') {
        return { data: { success: true, data: ['claude-opus-4-6', 'gpt-5.4'] } }
      }
      if (group === 'default') {
        return { data: { success: true, data: ['gpt-5.4', 'deepseek-chat'] } }
      }
    }
    return previousImpl
      ? previousImpl(url, config)
      : { data: { success: true, data: {} } }
  })

  try {
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'AstrLink' }))

    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1))
    const params = new URLSearchParams(
      String(openSpy.mock.calls[0][0]).slice(
        'astrlink://v1/providers/import?'.length
      )
    )
    expect(params.get('models')).toBe('claude-opus-4-6,gpt-5.4,deepseek-chat')

    // Degrade cleanly if model lookup rejects on a later click.
    openSpy.mockClear()
    getSpy.mockImplementation(async (url, config) => {
      if (url === '/api/user/models') {
        throw new Error('network error')
      }
      return previousImpl
        ? previousImpl(url, config)
        : { data: { success: true, data: {} } }
    })
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'AstrLink' }))
    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1))
    const degradedParams = new URLSearchParams(
      String(openSpy.mock.calls[0][0]).slice(
        'astrlink://v1/providers/import?'.length
      )
    )
    expect(degradedParams.has('models')).toBe(false)
  } finally {
    openSpy.mockRestore()
  }
})

it('does not open AstrLink when resolving the API key fails', async () => {
  const user = userEvent.setup()
  const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
  const { post } = await renderKeysPage()
  post.mockResolvedValue({
    data: { success: false, message: 'Verification required' },
  })

  try {
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'AstrLink' }))

    await screen.findByText('Verification required')
    expect(openSpy).not.toHaveBeenCalled()
  } finally {
    openSpy.mockRestore()
  }
})

it('keeps full mobile information without group or quota section headings', async () => {
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === '(width < 40rem)',
  }))
  i18n.addResourceBundle('zh', 'translation', zh.translation)
  await i18n.changeLanguage('zh')
  try {
    await renderKeysPage()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByText('额度 ($)')).not.toBeInTheDocument()
    expect(screen.getByText('($)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /剩余 80;/ })).toBeInTheDocument()
    expect(screen.getByText('80')).toBeInTheDocument()
    expect(screen.getByText('120')).toBeInTheDocument()
    expect(screen.getByText(zh.translation['Created'])).toBeInTheDocument()
    expect(screen.getByText(zh.translation['Last Used'])).toBeInTheDocument()
    expect(screen.getByText(zh.translation['Expires'])).toBeInTheDocument()
    expect(
      screen.queryByText(zh.translation['Group'], { exact: true })
    ).not.toBeInTheDocument()
    expect(screen.getByText('default')).toBeInTheDocument()
    expect(screen.getByText('1x')).toBeInTheDocument()
    expect(screen.getByText(zh.translation['Models'])).toBeInTheDocument()
    expect(
      screen.getByText(zh.translation['IP Restriction'])
    ).toBeInTheDocument()
  } finally {
    await i18n.changeLanguage('en')
  }
})

it('opens a restricted IP from the desktop list and returns to the other addresses', async () => {
  const user = userEvent.setup()
  const { post } = await renderKeysPage(1, {
    allow_ips: '192.0.2.1\n2001:db8::/32',
  })
  post.mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        ip: '192.0.2.1',
        version: 4,
        status: 'non_public',
        provider: 'disabled',
      },
    },
  })
  await user.click(screen.getByRole('button', { name: /IP Restriction: 2 IP/ }))
  const list = await screen.findByRole('dialog', { name: 'IP Restriction' })
  await user.click(within(list).getByRole('button', { name: '192.0.2.1' }))
  expect(await screen.findByRole('dialog', { name: 'Source IP' })).toBeVisible()
  await user.keyboard('{Escape}')
  expect(
    await screen.findByRole('button', { name: '2001:db8::/32' })
  ).toBeVisible()
})

it('keeps mobile quota readable and opens complete model and IP restrictions by tapping', async () => {
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === '(width < 40rem)',
  }))
  await renderKeysPage(1, {
    name: 'production-with-a-long-key-name',
    used_quota: 2245080000,
    unlimited_quota: true,
    model_limits_enabled: true,
    model_limits: 'model-alpha,model-beta-with-a-long-name',
    allow_ips: '192.0.2.1\n2001:db8::1',
  })
  const quota = screen.getByRole('button', {
    name: /Unlimited; Used amount 4,490.16/,
  })
  expect(quota).toHaveTextContent('Remaining($)UnlimitedUsed amount4,490.16')
  expect(quota.parentElement).toHaveClass('w-full')
  expect(quota.parentElement).not.toHaveClass('max-w-45')
  expect(quota.querySelector('[data-slot="api-key-quota-values"]')).toHaveClass(
    'grid-cols-[auto_minmax(0,1fr)]'
  )
  expect(within(quota).getByText('Unlimited')).toHaveClass(
    'text-right',
    'text-sm',
    'font-normal'
  )
  expect(within(quota).getByText('4,490.16')).toHaveClass(
    'tabular-nums',
    'text-sm',
    'font-normal',
    'text-right'
  )
  await userEvent.click(screen.getByRole('button', { name: /Models: 2 model/ }))
  let details = await screen.findByRole('dialog')
  expect(within(details).getByText('model-alpha')).toBeVisible()
  expect(within(details).getByText('model-beta-with-a-long-name')).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await userEvent.click(
    screen.getByRole('button', { name: /IP Restriction: 2 IP/ })
  )
  details = await screen.findByRole('dialog')
  expect(
    within(details).getByRole('button', { name: '192.0.2.1' })
  ).toBeVisible()
  expect(
    within(details).getByRole('button', { name: '2001:db8::1' })
  ).toBeVisible()
})

it('keeps selection beside the mobile title and uses the full width for key actions and all three dates', async () => {
  const matchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === '(width < 40rem)' || matchMedia(query).matches,
  }))
  const name = 'production-client-'.repeat(20)
  const { post } = await renderKeysPage(1, {
    name,
    created_time: now / 1000,
    accessed_time: now / 1000 + 3600,
    expired_time: Math.floor(Date.now() / 1000) + 86400,
  })
  const title = screen.getByText(name)
  expect(title).toHaveClass('wrap-anywhere')
  expect(title.parentElement).toHaveClass('min-w-0')
  expect(title.closest('.bg-card')).toHaveClass('rounded-xl', 'min-w-0', 'p-3')
  const header = screen.getByRole('checkbox', {
    name: 'Select row 1',
  }).parentElement
  expect(header).toContainElement(title)
  expect(header).toContainElement(screen.getByText('Enabled'))
  expect(header).not.toContainElement(screen.getByText(`sk-${key.key}`))
  expect(header).not.toContainElement(screen.getByRole('progressbar'))
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
  const masked = screen.getByRole('button', { name: `sk-${key.key}` })
  const actions = masked.closest('.flex-wrap')
  expect(masked).toHaveClass('max-sm:shrink', 'max-sm:h-9')
  expect(screen.getByRole('button', { name: 'Copy API key' })).toHaveClass(
    'max-sm:size-9'
  )
  expect(
    screen.getByRole('button', { name: 'Disable' }).parentElement
  ).toHaveClass('max-sm:shrink-0', 'max-sm:[&>button]:size-9')
  for (const name of ['Copy API key', 'Disable', 'Edit', 'Open menu']) {
    const button = screen.getByRole('button', { name })
    expect(button).toBeEnabled()
    expect(actions).toContainElement(button)
  }
  expect(post).not.toHaveBeenCalledWith('/api/token/7/key')
  const dates = screen.getByText('Expires').closest('.grid-cols-3')
  expect(dates).toContainElement(screen.getByText('Created'))
  expect(dates).toContainElement(screen.getByText('Last Used'))
  expect(dates).toHaveClass('wrap-anywhere', '[&_time]:whitespace-normal')
  expect(dates?.querySelectorAll('time')).toHaveLength(3)
})

it('keeps mobile search beside filters and expands the status controls below them', async () => {
  const matchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === '(width < 40rem)',
  }))
  const user = userEvent.setup()
  await renderKeysPage()
  const input = screen.getByLabelText('Filter by name, ID, or key...')
  const filters = screen.getByRole('button', { name: 'Filters' })
  const panel = input.closest('[data-slot=collapsible]')
  expect(panel).toHaveClass(
    'grid',
    'grid-cols-[minmax(0,1fr)_auto]',
    '[&>[data-slot=collapsible-content]]:col-span-full'
  )
  expect(panel).toContainElement(filters)
  expect(filters).toHaveAttribute('aria-expanded', 'false')
  await user.click(input)
  await user.tab()
  expect(filters).toHaveFocus()
  await user.keyboard('{Enter}')
  const status = screen.getByRole('button', { name: /^Status/ })
  expect(
    status.closest('[data-slot=collapsible-content]')
  ).not.toContainElement(input)
  await user.click(filters)
  expect(input).toBeVisible()
  fireEvent.change(input, { target: { value: 'sk-synthetic' } })
  expect(input).toHaveAttribute('type', 'password')
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(input).toHaveValue('')
  expect(filters).toHaveAttribute('aria-expanded', 'false')
})

it('clears selection when moving between pages, including a return to the original page', async () => {
  const user = userEvent.setup()
  await renderKeysPage(1, {}, {}, { total: 21 })
  await user.click(screen.getByLabelText('Select row'))
  expect(screen.getByLabelText('Delete selected API keys')).toBeEnabled()
  await user.click(screen.getByLabelText('Go to next page'))
  await screen.findByText('standby', {}, { timeout: 5000 })
  expect(screen.getByLabelText('Select row')).not.toBeChecked()
  expect(
    screen.queryByLabelText('Delete selected API keys')
  ).not.toBeInTheDocument()
  await user.click(screen.getByLabelText('Go to previous page'))
  await screen.findByText('production', {}, { timeout: 5000 })
  expect(screen.getByLabelText('Select row')).not.toBeChecked()
})

it('keeps the named deletion targets frozen if the list refreshes during confirmation', async () => {
  const user = userEvent.setup()
  const { client, post } = await renderKeysPage()
  await user.click(screen.getByLabelText('Select row'))
  await user.click(screen.getByLabelText('Delete selected API keys'))
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('production')
  expect(dialog).not.toHaveTextContent(key.key)
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: { items: [{ ...key, id: 99, name: 'standby' }], total: 1 },
    },
  })
  await act(async () => {
    await client.refetchQueries({ queryKey: ['keys'] })
  })
  await screen.findByText('standby', {}, { timeout: 5000 })
  expect(dialog).not.toHaveTextContent('standby')
  post.mockResolvedValue({ data: { success: true, data: 1 } })
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  expect(post).toHaveBeenCalledWith('/api/token/batch', { ids: [7] })
})

it('retrieves matching keys and total from all pages when filtering by status', async () => {
  const user = userEvent.setup()
  await renderKeysPage(1, {}, {}, { total: 21 })
  await user.click(screen.getByLabelText('Select row'))
  await user.click(screen.getByRole('button', { name: /^Status/ }))
  await user.click(await screen.findByText('Disabled'))
  await user.keyboard('{Escape}')
  await screen.findByText('standby', {}, { timeout: 5000 })
  expect(screen.getByText('Total: 1')).toBeVisible()
  expect(screen.queryByLabelText('Go to next page')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Rows per page')).toBeEnabled()
  expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
})

it('restores the visible name, status and results on browser navigation', async () => {
  const { router } = await renderKeysPage()
  const name = screen.getByPlaceholderText('Filter by name, ID, or key...')
  const status = () => screen.getByRole('button', { name: /^Status/ })
  await act(async () =>
    router.navigate({
      to: '/keys',
      search: { filter: 'standby', status: ['2'] },
    })
  )
  await screen.findByText('standby', {}, { timeout: 5000 })
  expect(name).toHaveValue('standby')
  expect(status()).toHaveTextContent('Disabled')
  await act(async () => router.history.back())
  await screen.findByText('production', {}, { timeout: 5000 })
  expect(name).toHaveValue('')
  expect(status()).not.toHaveTextContent('Disabled')
  await act(async () => router.history.forward())
  await screen.findByText('standby', {}, { timeout: 5000 })
  expect(name).toHaveValue('standby')
  expect(status()).toHaveTextContent('Disabled')
})

it('retries the failed list instead of inviting users to create their first key', async () => {
  await renderKeysPage(1, {}, {}, { failOnce: true })
  const retry = await screen.findByRole(
    'button',
    { name: 'Retry' },
    { timeout: 5000 }
  )
  expect(screen.queryByText('No API Keys Found')).not.toBeInTheDocument()
  await userEvent.click(retry)
  expect(
    await screen.findByText('production', {}, { timeout: 5000 })
  ).toBeVisible()
})

it('keeps key searches out of URLs and query identities and clears both pending and submitted input on reset', async () => {
  const user = userEvent.setup()
  const { post, router, client } = await renderKeysPage(
    1,
    {},
    {},
    {
      initialEntry: '/keys/?token=old-synthetic-test',
    }
  )
  expect(router.state.location.searchStr).not.toContain('token=')
  expect(post).not.toHaveBeenCalled()
  post.mockResolvedValue({
    data: { success: true, data: { items: [], total: 0 } },
  })
  const input = screen.getByLabelText('Filter by name, ID, or key...')
  await user.click(input)
  await user.paste('sk-synthetic-test')
  expect(input).toHaveAttribute('type', 'password')
  await waitFor(
    () =>
      expect(post).toHaveBeenCalledWith('/api/token/search?p=1&size=20', {
        query: 'sk-synthetic-test',
      }),
    { timeout: 3000 }
  )
  expect(router.state.location.searchStr).not.toContain('synthetic-test')
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((query) => query.queryKey)
    )
  ).not.toContain('synthetic-test')
  expect(await screen.findByText('Try adjusting your search')).toBeVisible()
  fireEvent.change(input, { target: { value: 'sk-synthetic-pending' } })
  await user.click(screen.getByLabelText('Reset'))
  expect(input).toHaveValue('')
  expect(input).toHaveAttribute('type', 'text')
  expect(
    await screen.findByText('production', {}, { timeout: 5000 })
  ).toBeVisible()
  expect(router.state.location.searchStr).not.toContain('token=')
})

it('lets mobile users select, copy and clear keys without offering desktop column controls', async () => {
  const original = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...original(query),
    matches: query === '(width < 40rem)',
  }))
  const user = userEvent.setup()
  const { post } = await renderKeysPage()
  expect(screen.getByLabelText('Filter by name, ID, or key...')).toBeVisible()
  expect(screen.queryByLabelText('Show columns')).not.toBeInTheDocument()
  await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
  expect(screen.getByRole('checkbox', { name: 'Select row 1' })).toBeChecked()
  const actions = screen.getByRole('toolbar')
  expect(actions).toHaveClass('sticky', 'shrink-0')
  expect(actions.parentElement).toContainElement(
    screen.getByRole('checkbox', { name: 'Select all' })
  )
  expect(actions.parentElement).not.toContainElement(
    screen.getByLabelText('Rows per page')
  )
  expect(screen.getByLabelText('Delete selected API keys')).toBeEnabled()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  post.mockResolvedValue({
    data: { success: true, data: { keys: { 7: 'test-only' } } },
  })
  await user.click(screen.getByLabelText('Copy selected keys'))
  await waitFor(() =>
    expect(copy).toHaveBeenCalledWith('production\tsk-test-only')
  )
  await user.click(screen.getByLabelText('Clear selection'))
  expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
})

it('updates the displayed key status at the expiration deadline', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  await renderKeysPage(1, { expired_time: now / 1000 + 5 })
  await act(() => vi.advanceTimersByTimeAsync(4999))
  expect(screen.getByText('Enabled')).toBeVisible()
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(screen.getByText('Expired')).toBeVisible()
  expect(screen.queryByText('Enabled')).not.toBeInTheDocument()
})
