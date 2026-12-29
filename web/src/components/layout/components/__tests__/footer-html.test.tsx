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
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'

import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY, type StatusData } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { Footer } from '../footer'

let queryClient: QueryClient

function renderFooter(footerHtml = '', status: StatusData = {}): void {
  useSystemConfigStore.getState().setConfig({ footerHtml })
  queryClient = new QueryClient()
  queryClient.setQueryData(STATUS_QUERY_KEY, status)
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterContextProvider router={router}>
        <Footer />
      </RouterContextProvider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  queryClient.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
})

test('the site footer wraps available links and keeps legal links separate', () => {
  renderFooter('', {
    HeaderNavModules: {
      rankings: { enabled: true, requireAuth: true },
      about: false,
    },
    docs_link: 'https://docs.example.com',
    privacy_policy_enabled: true,
  })
  const nav = screen.getByRole('navigation', { name: 'Footer' })
  expect(nav).toHaveClass('flex-wrap', 'justify-center', 'md:justify-end')
  const links = within(nav).getAllByRole('link')
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    '/pricing',
    '/channel-health',
    'https://docs.example.com',
  ])
  for (const link of links) expect(link).toHaveClass('min-h-11')
  const docs = within(nav).getByRole('link', { name: 'Docs' })
  expect(docs).toHaveAttribute('target', '_blank')
  expect(docs).toHaveAttribute('rel', 'noopener noreferrer')
  expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
    'href',
    '/privacy-policy'
  )
})

test('the footer omits empty navigation until the only available module is accessible', () => {
  renderFooter('', {
    HeaderNavModules: {
      pricing: false,
      rankings: { enabled: true, requireAuth: true },
      groupHealth: false,
      about: false,
    },
  })
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  act(() => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, role: ROLE.USER, username: 'alice' })
  })
  const nav = within(screen.getByRole('navigation', { name: 'Footer' }))
  expect(nav.getByRole('link')).toHaveAttribute('href', '/rankings')
})

test('demo sites retain their resource columns without a second footer menu', () => {
  useSystemConfigStore.getState().setConfig({ demoSiteEnabled: true })
  renderFooter()
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  expect(
    screen.getByRole('link', { name: 'footer.columns.docs.links.quickStart' })
  ).toHaveAttribute('href', 'https://docs.newapi.pro/getting-started/')
})

describe('custom footer HTML', () => {
  test('project attribution stays centered when its text wraps', () => {
    renderFooter('<p>Support</p>')

    const projectLink = document.querySelector(
      'footer a[href="https://github.com/QuantumNous/new-api"]'
    )
    expect(projectLink?.parentElement).toHaveClass(
      'text-center',
      'min-w-0',
      '[overflow-wrap:anywhere]'
    )
  })

  test('custom footer follows the home page gutters and wraps long site names', () => {
    renderFooter('<p>Support</p>')
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    const content = document.querySelector('footer > div')
    expect(content).toHaveClass('public-page-frame')
    expect(content).not.toHaveClass('max-w-6xl')
    expect(content?.querySelector('.custom-footer')).toHaveClass(
      'min-w-0',
      'wrap-anywhere'
    )
  })

  test('footer HTML with an inline event handler renders without the handler', () => {
    renderFooter(
      '<a href="https://example.com">Support</a><img src="x" onerror="alert(1)">'
    )

    expect(document.querySelector('footer img')).not.toBeNull()
    expect(document.querySelector('footer [onerror]')).toBeNull()
  })

  test('footer link opening a new tab keeps target and gains noopener', () => {
    renderFooter(
      '<a href="https://example.com/support" target="_blank">Support</a>'
    )

    const link = document.querySelector(
      'footer a[href="https://example.com/support"]'
    )

    expect(link).toHaveAttribute('target', '_blank')
    expect(link?.getAttribute('rel')?.split(' ')).toEqual(
      expect.arrayContaining(['noopener', 'noreferrer'])
    )
  })

  test('footer HTML renders in the page DOM so anchors and page styles reach it', () => {
    renderFooter(
      '<p id="contact">Contact: <a href="https://example.com">example.com</a></p>'
    )

    expect(document.querySelector('#contact')).toHaveTextContent(
      'Contact: example.com'
    )
  })
})
