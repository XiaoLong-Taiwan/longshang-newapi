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
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { topupInfoOptions } from '../api'
import { useTopupInfo } from '../hooks/use-topup-info'

it('shares the overview request with the wallet and drops rewards when switching users', async () => {
  const previous = useAuthStore.getState().auth.user
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          pay_methods: [{ type: 'paypal', name: 'PayPal', min_topup: '2' }],
          paypal_min_topup: 2,
          amount_options: [5, 10],
          social_binding_rewards: [
            { provider: 'github', claimed: true, quota: 500000 },
          ],
        },
      },
    })
    .mockImplementationOnce(() => new Promise(() => {}))
  try {
    useAuthStore.getState().auth.setUser({ id: 7, username: 'first', role: 1 })
    await client.fetchQuery(topupInfoOptions(7))
    const { result, unmount } = renderHook(useTopupInfo, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })
    expect(result.current.topupInfo?.social_binding_rewards?.[0]?.claimed).toBe(
      true
    )
    expect(result.current.topupInfo?.pay_methods[0]?.min_topup).toBe(2)
    expect(result.current.presetAmounts.map((item) => item.value)).toEqual([
      5, 10,
    ])
    expect(get).toHaveBeenCalledTimes(1)
    act(() =>
      useAuthStore
        .getState()
        .auth.setUser({ id: 8, username: 'second', role: 1 })
    )
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    expect(result.current.topupInfo).toBeNull()
    expect(result.current.presetAmounts).toEqual([])
    unmount()
  } finally {
    act(() => useAuthStore.getState().auth.setUser(previous))
    client.clear()
    get.mockRestore()
  }
})

it('exposes missing payment configuration as retryable without confusing it with disabled gateways', async ({
  onTestFinished,
}) => {
  const previous = useAuthStore.getState().auth.user
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => {
    act(() => useAuthStore.getState().auth.setUser(previous))
    client.clear()
  })
  useAuthStore.getState().auth.setUser({ id: 7, username: 'wallet', role: 1 })
  vi.spyOn(api, 'get')
    .mockRejectedValueOnce(new Error('503'))
    .mockResolvedValueOnce({ data: { success: true, data: null } })
    .mockResolvedValueOnce({
      data: { success: true, data: { enable_online_topup: false } },
    })
  const { result } = renderHook(useTopupInfo, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await waitFor(() => expect(result.current.failed).toBe(true))
  await act(async () => {
    await result.current.refetch()
  })
  await waitFor(() => expect(result.current.failed).toBe(true))
  await act(async () => {
    await result.current.refetch()
  })
  await waitFor(() => expect(result.current.failed).toBe(false))
  expect(result.current.topupInfo?.enable_online_topup).toBe(false)
})
