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
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { beforeEach, expect, it, vi } from 'vitest'

import { Button } from '@/components/ui/button'
import en from '@/i18n/locales/en.json'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { CheckoutNotice } from '../components/checkout-notice'
import { PaymentConfirmDialog } from '../components/dialogs/payment-confirm-dialog'
import { useCheckoutStatus } from '../hooks/use-checkout-status'

const i18n = createInstance()
beforeEach(async () => {
  sessionStorage.clear()
  await i18n.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: false,
    nsSeparator: false,
    resources: { en },
    interpolation: { escapeValue: false },
  })
})
const settled = vi.fn()
function Checkout({
  userId,
  returned,
}: {
  userId: number
  returned?: 'success' | 'cancel' | 'fail'
}) {
  const checkout = useCheckoutStatus(userId, settled, returned)
  return (
    <>
      <Button
        type='button'
        onClick={() => checkout.track('local-order', 'subscription')}
      >
        Subscribe
      </Button>
      <CheckoutNotice checkout={checkout} onHistory={vi.fn()} />
    </>
  )
}
function show(userId: number, returned?: 'success' | 'cancel' | 'fail') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <Checkout userId={userId} returned={returned} />
      </QueryClientProvider>
    </I18nextProvider>
  )
}

it('treats a success URL only as a hint and never queries another account’s pending order', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: { success: true, data: { status: 'pending' } } })
  const view = show(10, 'success')
  expect(
    await screen.findByText('Check your order status in billing history.')
  ).toBeVisible()
  expect(get).not.toHaveBeenCalled()
  const user = userEvent.setup()
  await user.click(screen.getByText('Subscribe'))
  await waitFor(() => expect(get).toHaveBeenCalledTimes(1))
  view.unmount()
  show(11, 'success')
  expect(screen.queryByText('local-order')).not.toBeInTheDocument()
  expect(get).toHaveBeenCalledTimes(1)
  expect(settled).not.toHaveBeenCalled()
})

it('restores only the local order after checkout and refreshes on confirmed settlement', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: { success: true, data: { status: 'pending' } } })
  const user = userEvent.setup()
  const view = show(10)
  await user.click(screen.getByText('Subscribe'))
  expect(await screen.findByText('Payment confirmation pending')).toBeVisible()
  view.unmount()
  const returned = show(10, 'success')
  expect(await screen.findByText('Payment confirmation pending')).toBeVisible()
  expect(settled).not.toHaveBeenCalled()
  expect(get).toHaveBeenLastCalledWith(
    '/api/user/topup/status',
    expect.objectContaining({
      params: { trade_no: 'local-order', kind: 'subscription' },
    })
  )
  get.mockResolvedValueOnce({
    data: { success: true, data: { status: 'success' } },
  })
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  await waitFor(() => expect(settled).toHaveBeenCalledTimes(1))
  expect(await screen.findByText('Payment confirmed')).toBeVisible()
  returned.unmount()
  show(10)
  expect(screen.queryByText('local-order')).not.toBeInTheDocument()
})

it('keeps token units separate from the PayPal reference rate and its fallback', async ({
  onTestFinished,
}) => {
  const previous = useSystemConfigStore.getState().config
  onTestFinished(() => useSystemConfigStore.getState().setConfig(previous))
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'TOKENS',
      quotaPerUnit: 500000,
      usdExchangeRate: 7.3,
    },
  })
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    onConfirm: vi.fn(),
    topupAmount: 5000000,
    paymentAmount: 10,
    paymentMethod: { name: 'PayPal', type: 'paypal', currency: 'USD' },
    calculating: false,
    processing: false,
  }
  const quote = { cny_amount: '70.123', usd_cny: '7.0123' }
  const view = render(
    <I18nextProvider i18n={i18n}>
      <PaymentConfirmDialog
        {...props}
        conversion={{
          ...quote,
          source: 'frankfurter',
          published: '2026-01-12',
        }}
      />
    </I18nextProvider>
  )
  expect(await screen.findByText('1 USD = 7.0123 CNY')).toBeVisible()
  expect(screen.getByText('Payment Method')).toHaveClass('text-base')
  expect(screen.getByText('PayPal')).toHaveClass('text-base', 'wrap-anywhere')
  expect(screen.getByText('5000000')).toBeVisible()
  expect(screen.getByText(/Frankfurter.*2026-01-12/)).toBeVisible()
  expect(screen.getByText('CNY 70.123')).toBeVisible()
  await act(async () =>
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <PaymentConfirmDialog
          {...props}
          conversion={{ ...quote, source: 'configured' }}
        />
      </I18nextProvider>
    )
  )
  expect(
    screen.getByText('Reference rate unavailable. Using the configured rate.')
  ).toBeVisible()
  expect(screen.queryByText(/Frankfurter/)).not.toBeInTheDocument()
})

it('shows paused automatic checking after six pending responses and permits manual recovery', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: { success: true, data: { status: 'pending' } } })
  const user = userEvent.setup()
  show(12)
  await user.click(screen.getByText('Subscribe'))
  expect(
    await screen.findByText('Checking payment automatically')
  ).toBeVisible()
  const refresh = screen.getByRole('button', { name: 'Refresh' })
  for (let i = 1; i < 6; i++) {
    await user.click(refresh)
    await waitFor(() => expect(refresh).toBeEnabled())
  }
  expect(await screen.findByText('Automatic checks paused')).toBeVisible()
  expect(screen.getByText(/Last check time/)).toBeVisible()
  get.mockRejectedValueOnce(new Error('503'))
  await user.click(refresh)
  expect(await screen.findByText('Unable to confirm payment')).toBeVisible()
  expect(
    screen.queryByText('Checking payment automatically')
  ).not.toBeInTheDocument()
  get.mockResolvedValueOnce({
    data: { success: true, data: { status: 'success' } },
  })
  await user.click(refresh)
  expect(await screen.findByText('Payment confirmed')).toBeVisible()
  expect(screen.queryByText('Automatic checks paused')).not.toBeInTheDocument()
})
