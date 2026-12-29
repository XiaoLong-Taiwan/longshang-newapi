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
import { I18nextProvider } from 'react-i18next'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'

import { SearchProvider } from '@/context/search-provider'
import { resources } from '@/i18n/testing-resources'
import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { CommandMenu } from '../command-menu'
import { Search } from '../search'

const adminEntries = ['Channels', 'Models', 'Users', 'Redemption Codes']
const superAdminEntries = [
  'System Info',
  'Plugins',
  'Request processing',
  'System Settings',
]

// jsdom lacks the Web Animations API the menu's scroll area waits on.
const getAnimationsDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

afterAll(() => {
  if (getAnimationsDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      'getAnimations',
      getAnimationsDescriptor
    )
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

afterEach(() => {
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  window.localStorage.clear()
})

async function renderSearch(role: number, sidebarModulesAdmin = '') {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'alice', role })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(STATUS_QUERY_KEY, {
    SidebarModulesAdmin: sidebarModulesAdmin,
  })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <SearchProvider>
          <Search />
          <CommandMenu />
        </SearchProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/dashboard/overview'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )

  const button = await screen.findByRole('button', { name: 'Search' })
  return { client, button }
}

async function searchEntriesFor(role: number, sidebarModulesAdmin = '') {
  const { button } = await renderSearch(role, sidebarModulesAdmin)
  await userEvent.click(button)
  const options = await screen.findAllByRole('option')
  return options.map((option) => option.textContent)
}

test('search subscribes to navigation settings only while open', async () => {
  const { client, button } = await renderSearch(ROLE.USER)
  const status = client.getQueryCache().find({ queryKey: STATUS_QUERY_KEY })
  expect(status?.getObserversCount()).toBe(0)

  await userEvent.click(button)
  expect(await screen.findByRole('option', { name: 'Wallet' })).toBeVisible()
  expect(status?.getObserversCount()).toBeGreaterThan(0)

  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(status?.getObserversCount()).toBe(0))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('regular users only find their own console pages in search', async () => {
  const entries = await searchEntriesFor(ROLE.USER)

  expect(entries).toEqual(
    expect.arrayContaining(['API Keys', 'Usage Logs', 'Wallet', 'Profile'])
  )
  for (const entry of [...adminEntries, ...superAdminEntries]) {
    expect(entries).not.toContain(entry)
  }
})

test('opening search provides a wider dialog with shared theme corners and a viewport-bounded results area', async () => {
  await searchEntriesFor(ROLE.USER)

  expect(
    screen.getByRole('button', { name: 'Search', hidden: true })
  ).toHaveClass('rounded-md', 'h-9', 'min-w-9')

  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveClass('sm:max-w-2xl', 'rounded-md!')
  const input = screen.getByRole('combobox')
  expect(input.closest('[data-slot=command]')).toHaveClass(
    'min-h-0',
    'rounded-md!'
  )
  expect(input.closest('[data-slot=input-group]')).toHaveClass(
    'h-12!',
    'rounded-md!'
  )
  expect(screen.getByRole('listbox')).toHaveClass(
    'max-h-[min(32rem,calc(var(--dialog-available-height)-6rem))]'
  )
})

test('admins find admin pages in search but not super admin pages', async () => {
  const entries = await searchEntriesFor(ROLE.ADMIN)

  expect(entries).toEqual(expect.arrayContaining(adminEntries))
  for (const entry of superAdminEntries) {
    expect(entries).not.toContain(entry)
  }
})

test('super admins find Request processing right after Plugins', async () => {
  const entries = await searchEntriesFor(ROLE.SUPER_ADMIN)

  expect(entries).toEqual(expect.arrayContaining(superAdminEntries))
  expect(entries.indexOf('Request processing')).toBe(
    entries.indexOf('Plugins') + 1
  )
})

test('pages hidden in the sidebar settings stay out of search', async () => {
  const entries = await searchEntriesFor(
    ROLE.USER,
    JSON.stringify({ personal: { enabled: true, topup: false } })
  )

  expect(entries).not.toContain('Wallet')
  expect(entries).toContain('Profile')
})

async function openSettingsSearch(
  initialEntry: string,
  role: number = ROLE.SUPER_ADMIN,
  sidebarModulesAdmin = ''
) {
  const instance = createInstance()
  await instance.init({ lng: 'zhTW', resources, nsSeparator: false })
  useAuthStore.getState().auth.setUser({ id: 1, username: 'alice', role })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(STATUS_QUERY_KEY, {
    SidebarModulesAdmin: sidebarModulesAdmin,
  })
  const root = createRootRoute({
    component: () => (
      <SearchProvider>
        <Search />
        <CommandMenu />
      </SearchProvider>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '$' }),
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={instance}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  const user = userEvent.setup()
  const button = await screen.findByRole('button', { name: '搜尋' })
  await user.click(button)
  expect(await screen.findByText('主題')).toBeVisible()
  return { user, button, client, router, input: screen.getByRole('combobox') }
}

test('matches the displayed Traditional Chinese title of a nested settings page', async () => {
  const { user, input, client } = await openSettingsSearch(
    '/system-settings/request-policies/group-health'
  )
  await user.type(input, '分組狀態')
  expect(screen.getByRole('option', { name: /分組狀態/ })).toBeVisible()
  client.clear()
})

test('finds translated task words and distinguishes the console page from its own settings', async () => {
  const { user, input, client, router, button } = await openSettingsSearch(
    '/dashboard/overview?range=week'
  )
  for (const [text, path] of [
    ['付款', /收費與支付.*支付閘道/],
    ['首頁', /站點與品牌.*站台基本資料/],
    ['重試', /請求策略.*工作階段與重試/],
  ] as const) {
    await user.type(input, text)
    expect(await screen.findByRole('option', { name: path })).toBeVisible()
    await user.clear(input)
  }
  await user.type(input, '分組狀態')
  expect(screen.getByRole('option', { name: '分組狀態' })).toBeVisible()
  await user.click(screen.getByRole('option', { name: /請求策略.*分組狀態/ }))
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(
      '/system-settings/request-policies/group-health'
    )
  )
  router.history.back()
  await waitFor(() =>
    expect(router.state.location.href).toBe('/dashboard/overview?range=week')
  )
  await user.click(button)
  expect(await screen.findByText('最近開啟的設定')).toBeVisible()
  expect(
    screen.getByRole('option', { name: /請求策略.*分組狀態/ })
  ).toBeVisible()
  client.clear()
})

test.each([
  [ROLE.ADMIN, ''],
  [ROLE.SUPER_ADMIN + 1, ''],
  [ROLE.SUPER_ADMIN, JSON.stringify({ admin: { setting: false } })],
])(
  'does not expose a hidden settings workspace from a nested URL for role %i',
  async (role, modules) => {
    const { user, input, client } = await openSettingsSearch(
      '/system-settings/site/system-info',
      role,
      modules
    )
    await user.type(input, '付款')
    expect(await screen.findByText('未找到結果。')).toBeVisible()
    expect(screen.queryByText('收費與支付')).not.toBeInTheDocument()
    expect(screen.queryByText('支付閘道')).not.toBeInTheDocument()
    client.clear()
  }
)

test('offers visible settings categories after an unmatched search without echoing the query', async () => {
  const { user, input, client, router } = await openSettingsSearch(
    '/dashboard/overview'
  )
  await user.type(input, '不相關字串')
  expect(await screen.findByText('未找到結果。')).toBeVisible()
  expect(screen.getByRole('listbox')).not.toHaveTextContent('不相關字串')
  screen.getByRole('button', { name: '站點與品牌' }).focus()
  await user.keyboard('{Enter}')
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/system-settings/site')
  )
  client.clear()
})
