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
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'

import { ProfileDropdown } from '@/components/profile-dropdown'
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { LayoutProvider } from '@/context/layout-provider'
import { SearchProvider } from '@/context/search-provider'
import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { AppHeader } from '../app-header'
import { AppSidebar } from '../app-sidebar'
import { PublicHeader } from '../public-header'

let client: QueryClient

afterEach(() => {
  client?.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
})

async function renderHeader(header: React.ReactElement) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(STATUS_QUERY_KEY, {
    HeaderNavModules: { rankings: { enabled: true, requireAuth: true } },
  })
  client.setQueryData(['notice'], { success: true, data: '' })
  useSystemConfigStore.setState({ loading: false })
  const root = createRootRoute({ component: () => header })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/channel-health' }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

const publicHeader = (
  <PublicHeader
    siteName='New API'
    showNotifications={false}
    showThemeSwitch={false}
    showLanguageSwitcher={false}
    showAuthButtons={false}
  />
)

it('shares the public page width and keeps the mobile toolbar flush with the viewport', async () => {
  await renderHeader(publicHeader)
  const banner = await screen.findByRole('banner')
  const nav = within(banner).getByRole('navigation')
  expect(nav.parentElement).toHaveClass('public-page-frame', 'lg:pt-3')
  expect(nav.parentElement).not.toHaveClass('max-w-7xl')
  expect(nav.parentElement).not.toHaveClass('pt-3')
  expect(nav).toHaveClass('min-h-16', 'px-3', 'sm:px-4', 'lg:rounded-xl')
  expect(
    within(nav).getByRole('button', { name: 'Toggle navigation menu' })
  ).toHaveClass('size-11')
})

it('uses the larger desktop type for both visible and measured navigation labels', async () => {
  await renderHeader(<PublicHeader />)
  const nav = within(await screen.findByRole('navigation'))
  for (const label of nav.getAllByText('Group status')) {
    expect(label).toHaveClass('lg:text-base', 'font-medium')
  }
  expect(nav.getByRole('button', { name: 'Sign in' })).toHaveClass(
    'lg:text-base'
  )
})

it('enlarges account menu text on desktop while keeping role and group one size smaller', async () => {
  const user = userEvent.setup()
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'Taylor',
    role: ROLE.SUPER_ADMIN,
    group: 'default',
  })
  await renderHeader(<ProfileDropdown />)
  await user.click(await screen.findByRole('button', { name: 'T' }))
  const menu = await screen.findByRole('menu')
  expect(menu).toHaveClass('w-56', 'lg:w-max', 'lg:min-w-56', 'lg:max-w-80')
  expect(menu).toHaveClass('lg:*:data-[slot=dropdown-menu-item]:text-base')
  expect(within(menu).getByText('Taylor')).toHaveClass(
    'text-sm',
    'lg:text-base'
  )
  const metadata = within(menu).getByText('Super Admin').parentElement
  expect(metadata).toContainElement(within(menu).getByText('default'))
  expect(metadata).toHaveClass('text-xs', 'lg:text-sm')
  expect(within(menu).getByRole('menuitem', { name: 'Profile' })).toBeVisible()
  expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
})

it('blurs the backdrop and increases the public navigation contrast when scrolling over content', async () => {
  vi.stubGlobal('scrollY', 0)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  await renderHeader(publicHeader)
  const nav = within(await screen.findByRole('banner')).getByRole('navigation')
  expect(nav).toHaveClass(
    'bg-card',
    'backdrop-blur-md',
    '[@media(prefers-reduced-transparency:reduce)]:bg-card!',
    'supports-backdrop-filter:bg-card/45'
  )

  vi.stubGlobal('scrollY', 150)
  fireEvent.scroll(window)
  expect(nav).toHaveClass(
    'backdrop-blur-md',
    'supports-backdrop-filter:bg-card/80'
  )
  vi.stubGlobal('scrollY', 0)
  fireEvent.scroll(window)
  expect(nav).toHaveClass('supports-backdrop-filter:bg-card/45')
})

it('enlarges the public site name and reserves room next to the logo on desktop only', async () => {
  await renderHeader(publicHeader)
  const home = await screen.findByRole('link', { name: 'New API' })
  expect(within(home).getByText('New API')).toHaveClass('text-sm', 'lg:text-lg')
  expect(home.parentElement).toHaveClass('lg:w-[clamp(15rem,16vw,19rem)]')
})

it('keeps the public home link named when the title is hidden on phones and narrow tablets', async () => {
  const name = 'A custom site name wider than the navigation bar'
  await renderHeader(<PublicHeader siteName={name} homeUrl='/channel-health' />)
  const home = await screen.findByRole('link', { name })
  expect(home).toHaveAttribute('aria-label', name)
  expect(home).toHaveAttribute('href', '/channel-health')
  expect(home).toHaveAttribute('title', name)
  expect(home).toHaveClass(
    'min-w-7',
    'h-9',
    'flex-wrap',
    'content-start',
    'overflow-clip'
  )
  expect(within(home).getByRole('img').parentElement).toHaveClass(
    'size-7',
    'shrink-0'
  )
  const label = within(home).getByText(name)
  expect(label).toHaveClass('max-md:hidden', 'shrink-0', 'whitespace-nowrap')
  expect(label).not.toHaveClass('truncate')
})

it('opens keyboard-accessible mobile navigation and returns focus on Escape', async () => {
  const user = userEvent.setup()
  await renderHeader(publicHeader)
  const trigger = await screen.findByRole('button', {
    name: 'Toggle navigation menu',
  })
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await user.click(trigger)
  const drawer = await screen.findByRole('dialog', { name: 'New API' })
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const home = within(drawer).getByRole('link', { name: 'Home' })
  expect(home).toHaveAttribute('aria-current', 'page')
  expect(home).toHaveClass('text-sm')
  expect(drawer.contains(document.activeElement)).toBe(true)
  await user.keyboard('{Escape}')
  await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
  expect(trigger).toHaveFocus()
})

it('lets guests open group status from desktop and mobile navigation even when rankings requires sign-in', async () => {
  const user = userEvent.setup()
  const router = await renderHeader(publicHeader)
  expect(
    await screen.findByRole('link', { name: 'Group status' })
  ).toHaveAttribute('href', '/channel-health')
  const trigger = screen.getByRole('button', { name: 'Toggle navigation menu' })
  await user.click(trigger)
  const drawer = await screen.findByRole('dialog', { name: 'New API' })
  await user.click(within(drawer).getByRole('link', { name: 'Group status' }))
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/channel-health')
  )
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
})

it('keeps console controls compact around the logo and expands search on wider screens', async () => {
  await renderHeader(
    <SearchProvider>
      <SidebarProvider>
        <AppHeader
          showTopNav={false}
          showNotifications={false}
          showConfigDrawer={false}
          showProfileDropdown={false}
        />
      </SidebarProvider>
    </SearchProvider>
  )

  const search = await screen.findByRole('button', { name: 'Search' })
  expect(
    screen.getByRole('button', { name: 'Toggle Sidebar' }).parentElement
  ).toHaveClass('gap-1', 'px-2', 'min-[21rem]:gap-2', 'min-[21rem]:px-3')
  expect(search).toHaveClass(
    'h-9',
    'w-9',
    'items-center',
    'justify-center',
    'sm:justify-start'
  )
  expect(search.querySelector('svg')).not.toHaveClass('absolute')
  expect(search).toHaveClass('[&>span]:hidden', 'sm:[&>span]:inline')
  expect(search.closest('header')).toHaveClass('@container/console-header')
  expect(search).toHaveClass('@max-2xl/console-header:max-w-9')
})

it('opens the mobile console sidebar without duplicating header navigation', async () => {
  const user = userEvent.setup()
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const media = matchMedia(query)
    if (query === '(max-width: 767px)') Object.assign(media, { matches: true })
    return media
  })
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
  await renderHeader(
    <LayoutProvider>
      <SidebarProvider>
        <SidebarTrigger />
        <AppSidebar />
      </SidebarProvider>
    </LayoutProvider>
  )

  await user.click(screen.getByRole('button', { name: 'Toggle Sidebar' }))
  const sidebar = within(await screen.findByRole('dialog', { name: 'Sidebar' }))
  expect(sidebar.getByRole('link', { name: 'Channels' })).toHaveAttribute(
    'href',
    '/channels'
  )
  for (const label of [
    'Header navigation',
    'Home',
    'Model Square',
    'Rankings',
  ]) {
    expect(sidebar.queryByText(label)).not.toBeInTheDocument()
  }
  expect(sidebar.getByRole('link', { name: 'Group status' })).toHaveAttribute(
    'href',
    '/channel-health'
  )
})

it('offers group status in the console header for regular users', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'alice', role: ROLE.USER })
  await renderHeader(
    <SidebarProvider>
      <AppHeader
        showSearch={false}
        showNotifications={false}
        showConfigDrawer={false}
        showProfileDropdown={false}
      />
    </SidebarProvider>
  )
  expect(
    await screen.findByRole('link', { name: 'Group status' })
  ).toHaveAttribute('href', '/channel-health')
})

it('keeps a confirmation before leaving for a restricted module and supports cancel', async () => {
  const user = userEvent.setup()
  const router = await renderHeader(publicHeader)
  await user.click(await screen.findByRole('link', { name: 'Console' }))
  const dialog = await screen.findByRole('dialog', { name: 'Sign in required' })
  expect(within(dialog).queryByText(/seconds/)).not.toBeInTheDocument()
  const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
  const signIn = within(dialog).getByRole('button', { name: 'Sign in now' })
  for (const action of [cancel, signIn]) {
    expect(action).toHaveClass('h-11', 'sm:h-10', 'px-4', 'text-base')
  }
  await user.click(cancel)
  expect(router.state.location.pathname).toBe('/')
  expect(screen.queryByRole('link', { name: 'Docs' })).not.toBeInTheDocument()
})
it('provides mobile notifications without adding a second desktop trigger', async () => {
  await renderHeader(<PublicHeader />)
  const bell = await screen.findByRole('button', { name: 'Notifications' })
  expect(bell.closest('.hidden.lg\\:flex')).toBeNull()
})

it('highlights only the internal page when documentation opens the same URL in another tab', async () => {
  const user = userEvent.setup()
  await renderHeader(
    <PublicHeader
      siteName='Test Site'
      navLinks={[
        { title: 'Docs', href: '/', external: true },
        { title: 'Home', href: '/' },
      ]}
    />
  )
  const docs = await screen.findByRole('link', { name: 'Docs' })
  expect(docs).toHaveAttribute('target', '_blank')
  expect(docs).not.toHaveAttribute('aria-current')
  expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute(
    'aria-current',
    'page'
  )
  await user.click(
    screen.getByRole('button', { name: 'Toggle navigation menu' })
  )
  const drawer = within(
    await screen.findByRole('dialog', { name: 'Test Site' })
  )
  expect(drawer.getByRole('link', { name: 'Home' })).toHaveAttribute(
    'aria-current',
    'page'
  )
  expect(drawer.getByRole('link', { name: 'Docs' })).not.toHaveAttribute(
    'aria-current'
  )
})
