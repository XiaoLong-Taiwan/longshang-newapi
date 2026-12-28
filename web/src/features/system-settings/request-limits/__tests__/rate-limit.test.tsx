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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { RateLimitSection } from '../rate-limit-section'

it('preserves empty edits, rejects an invalid zero and accepts zero for unlimited requests', async () => {
  const user = userEvent.setup()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const node = document.createElement('div')
  const defaults = {
    ModelRequestRateLimitEnabled: true,
    ModelRequestRateLimitDurationMinutes: 1,
    ModelRequestRateLimitCount: 50,
    ModelRequestRateLimitSuccessCount: 8,
    ModelRequestRateLimitGroup: '{}',
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsPageProvider actionsContainer={node}>
        <RateLimitSection defaultValues={defaults} />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const count = screen.getByRole('spinbutton', {
    name: 'Max requests per period',
  })
  const success = screen.getByRole('spinbutton', {
    name: 'Max successful requests',
  })
  const save = within(node).getByRole('button', { name: 'Save rate limits' })
  await user.clear(count)
  expect(count).toHaveValue(null)
  await user.type(count, '0')
  await user.clear(success)
  expect(success).toHaveValue(null)
  await user.click(save)
  await waitFor(() => expect(success).toHaveAttribute('aria-invalid', 'true'))
  await user.type(success, '0')
  await user.click(save)
  expect(put).not.toHaveBeenCalled()
  await user.clear(success)
  await user.type(success, '8')
  await user.click(save)
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/option/',
      expect.objectContaining({ key: 'ModelRequestRateLimitCount', value: 0 })
    )
  )
})
