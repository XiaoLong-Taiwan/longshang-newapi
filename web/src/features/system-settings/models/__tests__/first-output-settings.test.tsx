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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { GlobalSettingsCard } from '../global-settings-card'

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <GlobalSettingsCard
          defaultValues={{
            global: {
              pass_through_request_enabled: false,
              thinking_model_blacklist: '[]',
              chat_completions_to_responses_policy: '{}',
            },
            general_setting: {
              ping_interval_enabled: false,
              ping_interval_seconds: 60,
            },
            relay_first_output: {
              enabled: true,
              retry_until_client_disconnect: true,
              hedge_delay_seconds: 15,
              round_timeout_seconds: 25,
              request_timeout_seconds: 0,
              max_parallel_attempts: 3,
              refill_on_failure: true,
              cycle_delay_millis: 50,
            },
          }}
        />
      </SettingsPageProvider>
    </>
  )
}

beforeEach(() => {
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

function renderSettings() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Fixture />
    </QueryClientProvider>
  )
}

test('saving first output settings sends one atomic policy option', async () => {
  renderSettings()
  expect(
    screen.getByRole('spinbutton', { name: 'Backup delay (seconds)' })
  ).toHaveValue(15)
  expect(
    screen.getByRole('spinbutton', { name: 'Round timeout (seconds)' })
  ).toHaveValue(25)
  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Backup delay (seconds)' }),
    { target: { value: '10' } }
  )
  expect(
    screen.getByRole('spinbutton', { name: 'Overall relay timeout (seconds)' })
  ).toBeDisabled()
  fireEvent.click(
    screen.getByRole('switch', { name: 'Retry until client disconnects' })
  )
  expect(
    screen.getByRole('spinbutton', { name: 'Overall relay timeout (seconds)' })
  ).toBeEnabled()
  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Overall relay timeout (seconds)' }),
    { target: { value: '120' } }
  )
  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Maximum parallel attempts' }),
    { target: { value: '4' } }
  )
  fireEvent.change(
    screen.getByRole('spinbutton', {
      name: 'Retry cycle delay (milliseconds)',
    }),
    { target: { value: '75' } }
  )
  fireEvent.click(
    screen.getByRole('switch', { name: 'Replace failed attempts immediately' })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'RelayFirstOutputPolicy',
    value: JSON.stringify({
      enabled: true,
      retry_until_client_disconnect: false,
      hedge_delay_seconds: 10,
      round_timeout_seconds: 25,
      request_timeout_seconds: 120,
      max_parallel_attempts: 4,
      refill_on_failure: false,
      cycle_delay_millis: 75,
    }),
  })
})

test('a round timeout at or below the backup delay shows validation and prevents saving', async () => {
  renderSettings()
  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Round timeout (seconds)' }),
    { target: { value: '15' } }
  )
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  expect(
    await screen.findByText('The round timeout must exceed the backup delay')
  ).toBeVisible()
  expect(api.put).not.toHaveBeenCalled()
})
