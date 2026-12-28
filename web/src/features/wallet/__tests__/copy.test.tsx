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
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { beforeEach, expect, it, vi } from 'vitest'

import { BillingHistoryDialog } from '@/features/wallet/components/dialogs/billing-history-dialog'
import { resources } from '@/i18n/testing-resources'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { PaymentWebhookHistory } from '../components/dialogs/payment-webhook-history'
import { RechargeFormCard } from '../components/recharge-form-card'
import { SubscriptionPlansCard } from '../components/subscription-plans-card'

const i18n = createInstance()

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'zhCN',
    fallbackLng: false,
    nsSeparator: false,
    resources,
    interpolation: { escapeValue: false },
  })
})

it('translates each order status across all interface languages without treating unknown states as pending', async ({
  onTestFinished,
}) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => client.clear())
  const statuses = ['success', 'pending', 'expired', 'failed', 'unrecognized']
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: statuses.length,
        items: statuses.map((status, id) => ({
          id,
          status,
          amount: 10,
          money: 10,
          trade_no: `order-${id}`,
          payment_method: 'stripe',
          create_time: 1,
        })),
      },
    },
  })
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <BillingHistoryDialog open onOpenChange={vi.fn()} />
      </I18nextProvider>
    </QueryClientProvider>
  )
  const cards = await screen.findAllByRole('article', {}, { timeout: 15_000 })
  expect(cards).toHaveLength(statuses.length)
  for (const [language, { translation }] of Object.entries(resources)) {
    await act(() => i18n.changeLanguage(language))
    const keys = ['Success', 'Pending', 'Expired', 'Failed', 'Unknown'] as const
    for (const [id, key] of keys.entries()) {
      const label = translation[key]
      if (language !== 'en') expect(label).not.toBe(key)
      expect(within(cards[id]).getByText(label)).toBeVisible()
    }
  }
})

it('distinguishes unknown and missing order states in webhook history when the language changes', async ({
  onTestFinished,
}) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => client.clear())
  const items = ['expired', 'unrecognized', undefined].map((status, index) => ({
    event_id: `event-${index}`,
    request_id: `request-${index}`,
    created_at: 1,
    status: 200,
    other: {
      op: {
        params: {
          provider: 'stripe',
          trade_no: `order-${index}`,
          order_status: status,
        },
      },
    },
  }))
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items, total: items.length } },
  })
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <PaymentWebhookHistory
          open
          initialTradeNo=''
          onClose={vi.fn()}
          onViewOrder={vi.fn()}
        />
      </I18nextProvider>
    </QueryClientProvider>
  )
  expect(await screen.findByRole('cell', { name: '已过期' })).toBeVisible()
  expect(screen.getByRole('cell', { name: '未知' })).toBeVisible()
  expect(screen.getByRole('cell', { name: '—' })).toBeVisible()
  await act(() => i18n.changeLanguage('fr'))
  expect(screen.getByRole('cell', { name: 'Expiré' })).toBeVisible()
  expect(screen.getByRole('cell', { name: 'Inconnu' })).toBeVisible()
  expect(screen.getByRole('cell', { name: '—' })).toBeVisible()
})

it('shows a retry action after billing history fails and loads records after retry', async () => {
  await i18n.changeLanguage('en')
  vi.spyOn(api, 'get')
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValue({
      data: {
        success: true,
        data: {
          total: 1,
          items: [
            {
              id: 1,
              status: 'success',
              amount: 10,
              money: 10,
              trade_no: 'recovered-order',
              payment_method: 'stripe',
              create_time: 1,
            },
          ],
        },
      },
    })
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <I18nextProvider i18n={i18n}>
        <BillingHistoryDialog open onOpenChange={vi.fn()} />
      </I18nextProvider>
    </QueryClientProvider>
  )
  await userEvent
    .setup()
    .click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('recovered-order')).toBeVisible()
})

it('isolates billing history when the signed-in user changes', async () => {
  await i18n.changeLanguage('en')
  const originalUser = useAuthStore.getState().auth.user
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          total: 1,
          items: [
            {
              id: 1,
              status: 'success',
              trade_no: 'first-user-order',
              create_time: 1,
              amount: 10,
              money: 10,
              payment_method: 'stripe',
            },
          ],
        },
      },
    })
    .mockImplementation(() => new Promise(() => {}))
  try {
    act(() =>
      useAuthStore
        .getState()
        .auth.setUser({ id: 1001, username: 'first', role: 1 })
    )
    render(
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>
          <BillingHistoryDialog open onOpenChange={vi.fn()} />
        </I18nextProvider>
      </QueryClientProvider>
    )
    expect(await screen.findByText('first-user-order')).toBeVisible()
    act(() =>
      useAuthStore
        .getState()
        .auth.setUser({ id: 1002, username: 'second', role: 1 })
    )
    expect(screen.queryByText('first-user-order')).not.toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(2)
  } finally {
    act(() => useAuthStore.getState().auth.setUser(originalUser))
    client.clear()
  }
})

it('shows the credited token quantity after the conversion rate changes', async ({
  onTestFinished,
}) => {
  const previous = useSystemConfigStore.getState().config
  onTestFinished(() => useSystemConfigStore.getState().setConfig(previous))
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'TOKENS',
      quotaPerUnit: 1000000,
    },
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            id: 1,
            status: 'success',
            amount: 1.5,
            credit_quota: 750000,
            money: 1.5,
            trade_no: 'fractional-order',
            payment_method: 'alipay',
            create_time: 1,
          },
        ],
      },
    },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <BillingHistoryDialog open onOpenChange={vi.fn()} />
      </I18nextProvider>
    </QueryClientProvider>
  )
  await screen.findByText('fractional-order')
  expect(screen.getByText('750000')).toBeVisible()
})

it.each([
  { priceRatio: 7.3, paid: '584', saved: '146', full: '146' },
  { priceRatio: 0.000123, paid: '0.0098', saved: '0.0025', full: '0.0025' },
])(
  'translates recharge presets and minimum amount without changing precision at price ratio $priceRatio',
  async ({ priceRatio, paid, saved, full }) => {
    render(
      <I18nextProvider i18n={i18n}>
        <RechargeFormCard
          topupInfo={{
            enable_online_topup: true,
            enable_stripe_topup: false,
            pay_methods: [],
            min_topup: 1,
            stripe_min_topup: 1,
            amount_options: [100, 20],
            discount: {},
          }}
          presetAmounts={[{ value: 100, discount: 0.8 }, { value: 20 }]}
          selectedPreset={null}
          topupAmount={1}
          paymentAmount={priceRatio}
          priceRatio={priceRatio}
          calculating={false}
          paymentLoading={null}
          redemptionCode=''
          redeeming={false}
          onSelectPreset={vi.fn()}
          onTopupAmountChange={vi.fn()}
          onPaymentMethodSelect={vi.fn()}
          onRedemptionCodeChange={vi.fn()}
          onRedeem={vi.fn()}
        />
      </I18nextProvider>
    )
    expect(screen.getByRole('button', { name: /^100 / })).toHaveTextContent(
      `优惠 20%支付 ${paid} • 节省 ${saved}`
    )
    expect(screen.getByRole('button', { name: /^20 / })).toHaveTextContent(
      `支付 ${full}`
    )
    expect(screen.getByPlaceholderText('最低 1')).toBeVisible()
    await act(() => i18n.changeLanguage('en'))
    expect(screen.getByRole('button', { name: /^100 / })).toHaveTextContent(
      `20% OFFPay ${paid} • Save ${saved}`
    )
    expect(screen.getByRole('button', { name: /^20 / })).toHaveTextContent(
      `Pay ${full}`
    )
    expect(screen.getByPlaceholderText('Minimum 1')).toBeVisible()
  }
)

it('keeps webhook verification separate from settlement and restores both filter contexts', async ({
  onTestFinished,
}) => {
  await i18n.changeLanguage('en')
  const originalUser = useAuthStore.getState().auth.user
  useAuthStore
    .getState()
    .auth.setUser({ id: 1001, username: 'admin', role: 10 })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => {
    act(() => useAuthStore.getState().auth.setUser(originalUser))
    client.clear()
  })
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    const webhook = url === '/api/user/topup/webhooks'
    const detail = url.includes('trade_no=pending-order')
    return {
      data: {
        success: true,
        data: {
          total: webhook ? 21 : 1,
          items: webhook
            ? [
                {
                  event_id: 'event-a',
                  created_at: 1,
                  status: 200,
                  request_id: 'request-a',
                  other: {
                    op: {
                      params: {
                        provider: 'stripe',
                        verified: true,
                        trade_no: 'pending-order',
                        order_status: 'pending',
                      },
                    },
                  },
                },
              ]
            : [
                {
                  id: 1,
                  trade_no: detail ? 'pending-order' : 'order-a',
                  status: 'pending',
                  amount: 10,
                  money: 7.5,
                  payment_provider: 'epay',
                  payment_method: 'epay:store:alipay',
                  create_time: 1,
                },
              ],
        },
      },
    }
  })
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <BillingHistoryDialog open onOpenChange={vi.fn()} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  const user = userEvent.setup()
  expect(await screen.findByText('order-a')).toBeVisible()
  expect(screen.getByText('Epay · store')).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Pending over one hour' })
  )
  await user.click(
    await screen.findByRole('button', { name: 'Order webhooks' })
  )
  expect(await screen.findByText('pending-order')).toBeVisible()
  expect(screen.getByText('Yes')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Next' }))
  expect(get).toHaveBeenLastCalledWith('/api/user/topup/webhooks', {
    params: { p: 2, page_size: 20, trade_no: 'order-a' },
  })
  await user.click(await screen.findByRole('button', { name: 'pending-order' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/user/topup?p=1&page_size=10&trade_no=pending-order'
    )
  )
  expect(
    await screen.findByText('pending-order', { selector: 'code' })
  ).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Back to webhook history' })
  )
  expect(
    await screen.findByRole('button', { name: 'pending-order' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled()
  await user.keyboard('{Escape}')
  expect(
    await screen.findByRole('button', { name: 'Pending over one hour' })
  ).toHaveAttribute('aria-pressed', 'true')
})

it('reports confirmed PayPal currency and completion without guessing legacy currency', async () => {
  await i18n.changeLanguage('en')
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 2,
        items: [
          {
            id: 1,
            status: 'success',
            trade_no: 'order-paypal',
            payment_provider: 'paypal',
            payment_currency: 'USD',
            payment_method: 'paypal',
            money: 7.5,
            amount: 10,
            create_time: 1,
            complete_time: 123,
          },
          {
            id: 2,
            status: 'pending',
            trade_no: 'order-legacy',
            payment_method: 'stripe',
            money: 9,
            amount: 10,
            create_time: 1,
          },
        ],
      },
    },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <BillingHistoryDialog open onOpenChange={vi.fn()} />
      </I18nextProvider>
    </QueryClientProvider>
  )
  expect(await screen.findByText('USD 7.5')).toBeVisible()
  expect(screen.getByText('9')).toBeVisible()
  expect(screen.getAllByText('Finish Time')).toHaveLength(2)
  expect(
    screen.queryByRole('button', { name: 'Order webhooks' })
  ).not.toBeInTheDocument()
})

it('separates cancelled and expired subscriptions, and keeps them visible on refresh failure', async () => {
  await i18n.changeLanguage('en')
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  let failed = true
  const subscriptions = ['active', 'expired', 'cancelled'].map(
    (status, id) => ({
      subscription: {
        id: id + 1,
        status,
        plan_id: 1,
        end_time: id === 0 ? 4102444800 : 1,
      },
    })
  )
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/subscription/plans') {
      return { data: { success: true, data: [] } }
    }
    if (failed) return { data: { success: false, message: 'Unavailable' } }
    return {
      data: {
        success: true,
        data: {
          billing_preference: 'wallet_first',
          subscriptions: subscriptions.slice(0, 1),
          all_subscriptions: subscriptions,
        },
      },
    }
  })
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <SubscriptionPlansCard topupInfo={null} />
      </I18nextProvider>
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.queryByText('No Active')).not.toBeInTheDocument()
  failed = false
  await user.click(retry)
  expect(await screen.findByText('1 active')).toBeVisible()
  expect(screen.getByText('1 expired')).toBeVisible()
  expect(screen.getByText('1 Cancelled')).toBeVisible()
  failed = true
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible()
  expect(screen.getByText('1 active')).toBeVisible()
})
