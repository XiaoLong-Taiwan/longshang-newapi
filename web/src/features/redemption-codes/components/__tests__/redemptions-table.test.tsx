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
import { expect, it, onTestFinished, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { formatTimestampToDate } from '@/lib/format'

import { REDEMPTION_STATUS } from '../../constants'
import type { Redemption } from '../../types'
import { RedemptionsProvider } from '../redemptions-provider'
import { RedemptionsTable } from '../redemptions-table'

const used: Redemption = {
  id: 812,
  name: 'Referral',
  key: 'abcdefgh0123456789abcdefghijklmn',
  user_id: 1,
  status: REDEMPTION_STATUS.USED,
  quota: 500000,
  created_time: 1711110000,
  expired_time: 1788888888,
  redeemed_time: 1722222222,
  used_user_id: 53,
}
const unused: Redemption = {
  ...used,
  id: 813,
  name: 'Promo',
  key: 'abcdefgheeeeggggiiiikkkkiihhggff',
  status: REDEMPTION_STATUS.ENABLED,
  expired_time: 0,
  redeemed_time: 0,
  used_user_id: 0,
}

async function renderMobileCodes(items: Redemption[], failFirst = false) {
  const originalMatchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...originalMatchMedia(query),
    matches: query.includes('max-width') || originalMatchMedia(query).matches,
  }))
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  let unavailable = failFirst
  const get = vi.spyOn(api, 'get').mockImplementation(async () => {
    if (unavailable) {
      unavailable = false
      throw new Error('unavailable')
    }
    return { data: { success: true, data: { items, total: items.length } } }
  })
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const codes = createRoute({
    getParentRoute: () => auth,
    path: 'redemption-codes/',
    component: () => (
      <TooltipProvider>
        <RedemptionsProvider>
          <RedemptionsTable />
        </RedemptionsProvider>
      </TooltipProvider>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([codes])]),
    history: createMemoryHistory({
      initialEntries: [
        failFirst ? '/redemption-codes/?filter=absent' : '/redemption-codes/',
      ],
    }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => client.clear())
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return get
}

it('retries failed redemption searches and distinguishes no matches from no codes', async () => {
  const get = await renderMobileCodes([], true)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Failed to load redemption codes'
  )
  expect(
    screen.queryByText('No Redemption Codes Found')
  ).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('No matching results')).toBeVisible()
  expect(get.mock.calls[0][0]).toContain('keyword=absent')
  expect(get.mock.calls[1]).toEqual(get.mock.calls[0])
  await userEvent.click(screen.getByLabelText('Reset'))
  expect(await screen.findByText('No Redemption Codes Found')).toBeVisible()
})

it('shows redemption details on demand and keeps real codes masked on mobile', async () => {
  const user = userEvent.setup()
  await renderMobileCodes([used, unused])
  await screen.findByText(used.name)
  expect(screen.queryByRole('button', { name: 'View' })).not.toBeInTheDocument()
  expect(screen.queryByText('User 53')).not.toBeInTheDocument()
  const [first, second] = screen.getAllByRole('button', { name: 'Details' })
  await user.click(first)
  expect(first).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('812')).toBeVisible()
  expect(screen.getByText('User 53')).toBeVisible()
  for (const time of [
    used.created_time,
    used.expired_time,
    used.redeemed_time,
  ]) {
    expect(screen.getByText(formatTimestampToDate(time))).toBeVisible()
  }
  expect(screen.queryByText(used.key)).not.toBeInTheDocument()
  await user.click(first)
  await user.click(second)
  expect(screen.getByText('Never')).toBeVisible()
  expect(screen.queryByText('User 0')).not.toBeInTheDocument()
})

it('selects redemption codes on mobile for copy, deletion and clearing', async () => {
  const user = userEvent.setup()
  await renderMobileCodes([used, unused])
  await screen.findByText(used.name)
  const rows = screen.getAllByRole('checkbox', { name: /^Select row/ })
  await user.click(rows[1])
  await user.click(screen.getByRole('button', { name: 'Copy selected codes' }))
  expect(await navigator.clipboard.readText()).toBe(
    [unused.name, unused.key].join('\t')
  )
  await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
  expect(rows[0]).toBeChecked()
  expect(rows[1]).toBeChecked()
  await user.click(
    screen.getByRole('button', { name: 'Delete selected redemption codes' })
  )
  expect(await screen.findByRole('alertdialog')).toHaveAccessibleName(
    'Delete 2 redemption codes?'
  )
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  await user.click(screen.getByRole('button', { name: 'Clear selection' }))
  expect(rows[0]).not.toBeChecked()
  expect(rows[1]).not.toBeChecked()
})
