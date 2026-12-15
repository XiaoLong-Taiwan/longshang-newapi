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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ChannelDiagnostics } from '../channel-diagnostics'

const i18n = createInstance()
await i18n.init({ lng: 'en', resources: {}, initAsync: false })
const clients: QueryClient[] = []

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
})

it('previews entered routing filters, retries a failure, and displays conversion capabilities', async () => {
  let fail = true
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/capabilities') {
      return {
        data: {
          success: true,
          data: {
            gateway_version: 'v1-test',
            schema_version: 1,
            unsupported_endpoints: ['POST /v1/files'],
            providers: [
              {
                channel_type: 1,
                name: 'Fixture provider',
                conversions: { OpenAI: 'available', Audio: 'unsupported' },
              },
            ],
          },
        },
      }
    }
    if (fail) throw new Error('temporarily unavailable')
    return {
      data: {
        success: true,
        data: {
          memory_cache_enabled: true,
          channels: [
            {
              id: 1,
              name: 'Primary channel',
              priority: 10,
              weight: 20,
              reason: 'eligible',
              upstream_model: 'mapped-model',
              available_keys: 2,
            },
            {
              id: 2,
              name: 'Other group',
              priority: 1,
              weight: 5,
              reason: 'group_mismatch',
              upstream_model: 'original',
              available_keys: 1,
            },
          ],
        },
      },
    }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <ChannelDiagnostics />
      </QueryClientProvider>
    </I18nextProvider>
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Channel diagnostics' }))
  await user.clear(screen.getByLabelText('Group'))
  await user.type(screen.getByLabelText('Group'), 'vip')
  await user.type(screen.getByLabelText('Model'), 'original')
  await user.click(screen.getByRole('button', { name: 'Preview routing' }))
  const retry = await screen.findByRole('button', { name: 'Retry' })
  fail = false
  await user.click(retry)
  expect(await screen.findByText('mapped-model')).toBeVisible()
  expect(screen.getByText('Group mismatch')).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/channel/routing/preview', {
    params: { group: 'vip', model: 'original', path: '/v1/chat/completions' },
  })
  await user.click(screen.getByRole('tab', { name: 'API capabilities' }))
  await waitFor(() =>
    expect(screen.getByText('Fixture provider')).toBeVisible()
  )
  expect(screen.getByText('POST /v1/files')).toBeVisible()
  expect(screen.getByText('Available')).toBeVisible()
})
