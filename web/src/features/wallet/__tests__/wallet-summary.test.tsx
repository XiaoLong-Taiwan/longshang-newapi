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
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, it, vi, onTestFinished } from 'vitest'

import { api } from '@/lib/api'

import { WalletStatsCard } from '../components/wallet-stats-card'
import { useWalletSummary } from '../hooks/use-wallet-summary'

function Summary({ id }: { id: number }) {
  const balance = useWalletSummary(id)
  return (
    <WalletStatsCard
      user={balance.data ?? null}
      loading={balance.isLoading}
      failed={balance.isError}
      onRetry={() => void balance.refetch()}
      updatedAt={balance.dataUpdatedAt}
    />
  )
}
async function show() {
  const i18n = createInstance()
  await i18n.init({
    lng: 'en',
    resources: { en: { translation: {} } },
    fallbackLng: false,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => client.clear())
  const wallet = (id: number) => (
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <Summary id={id} />
      </I18nextProvider>
    </QueryClientProvider>
  )
  const view = render(wallet(7))
  return { client, i18n, changeUser: () => view.rerender(wallet(8)) }
}
const data = { id: 7, quota: 0, used_quota: 0, request_count: 12345678 }
it.each([null, {}, { ...data, id: 8 }])(
  'does not invent a zero balance on absent or unrelated data %j',
  async (invalid) => {
    vi.spyOn(api, 'get')
      .mockResolvedValueOnce({ data: { success: true, data: invalid } })
      .mockResolvedValueOnce({
        data: { success: true, data: { ...data, request_count: 0 } },
      })
    await show()
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.queryByText('Current Balance')).not.toBeInTheDocument()
    await userEvent.setup().click(retry)
    expect(await screen.findByText('Current Balance')).toBeVisible()
    expect(screen.getByText('0')).toBeVisible()
  }
)
it('keeps only same-account amounts with the last update after a refresh failure', async () => {
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { success: true, data } })
    .mockRejectedValue(new Error('503'))
  const { client, changeUser } = await show()
  await screen.findByText('12,345,678')
  await act(() => client.invalidateQueries())
  expect(await screen.findByText(/Last updated/)).toBeVisible()
  expect(screen.getByText('12,345,678')).toBeVisible()
  changeUser()
  await waitFor(() =>
    expect(screen.queryByText('12,345,678')).not.toBeInTheDocument()
  )
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeEnabled()
  expect(screen.queryByText(/Last updated/)).not.toBeInTheDocument()
})
it('wraps small-card labels and formats the full request count as the user switches languages', async () => {
  vi.spyOn(api, 'get').mockResolvedValueOnce({ data: { success: true, data } })
  const { i18n } = await show()
  expect(await screen.findByText('API Requests')).not.toHaveClass('truncate')
  for (const [language, value] of [
    ['zhCN', '12,345,678'],
    ['zhTW', '12,345,678'],
    ['fr', '12\u202f345\u202f678'],
    ['ru', '12\u00a0345\u00a0678'],
    ['vi', '12.345.678'],
    ['ja', '12,345,678'],
    ['en', '12,345,678'],
    ['invalid locale', '12,345,678'],
  ]) {
    await act(() => i18n.changeLanguage(language))
    expect(screen.getByText(value, { normalizer: (x) => x })).toBeVisible()
  }
})
