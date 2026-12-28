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
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, onTestFinished, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'

import { SubscriptionsProvider } from '../subscriptions-provider'
import { SubscriptionsTable } from '../subscriptions-table'

it('retries failed subscription plans before offering to create the first plan', async () => {
  let unavailable = true
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/subscription/admin/plans' && unavailable) {
      unavailable = false
      return { data: { success: false, message: 'Service unavailable' } }
    }
    return { data: { success: true, data: [] } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => client.clear())
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SubscriptionsProvider>
          <SubscriptionsTable />
        </SubscriptionsProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Failed to load subscription plans'
  )
  expect(screen.getByRole('alert')).toHaveTextContent('Service unavailable')
  expect(
    screen.queryByText('No subscription plans yet')
  ).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('No subscription plans yet')).toBeVisible()
  expect(screen.queryByText(/Click "Create Plan"/)).not.toBeInTheDocument()
  await act(() =>
    client.setQueryData(['system-options'], {
      success: true,
      data: [
        { key: 'payment_setting.compliance_confirmed', value: 'true' },
        { key: 'payment_setting.compliance_terms_version', value: 'v1' },
      ],
    })
  )
  expect(await screen.findByText(/Click "Create Plan"/)).toBeVisible()
})
