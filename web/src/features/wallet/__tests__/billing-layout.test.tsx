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
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, it, onTestFinished, vi } from 'vitest'

import { resources } from '@/i18n/testing-resources'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { BillingHistoryDialog } from '../components/dialogs/billing-history-dialog'

const order = {
  id: 1,
  user_id: 42,
  status: 'pending',
  trade_no:
    'order-with-very-long-unbroken-identifier-0123456789abcdef0123456789',
  amount: 10,
  money: 7.5,
  payment_currency: 'USD',
  payment_method: 'epay:store:alipay',
  create_time: 1,
}

async function renderHistory(options: {
  mobile?: boolean
  admin?: boolean
  language?: string
  total?: number
}) {
  let resize = (_width: number) => {}
  vi.stubGlobal(
    'ResizeObserver',
    class extends ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        super(callback)
        const original = this.observe.bind(this)
        this.observe = (target, ...rest) => {
          original(target, ...rest)
          if (target.hasAttribute('data-billing-content')) {
            resize = (width: number) => {
              act(() =>
                callback(
                  [{ target, contentRect: { width } } as ResizeObserverEntry],
                  this
                )
              )
            }
          }
        }
      }
    }
  )
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const i18n = createInstance()
  await i18n.init({
    lng: options.language ?? 'en',
    fallbackLng: false,
    nsSeparator: false,
    resources,
    interpolation: { escapeValue: false },
  })
  const originalUser = useAuthStore.getState().auth.user
  useAuthStore.getState().auth.setUser({
    id: 1001,
    username: 'viewer',
    role: options.admin ? 10 : 1,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => {
    act(() => useAuthStore.getState().auth.setUser(originalUser))
    client.clear()
  })
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { total: options.total ?? 11, items: [order] },
    },
  })
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <BillingHistoryDialog open onOpenChange={vi.fn()} />
      </I18nextProvider>
    </QueryClientProvider>
  )
  await screen.findByRole('article')
  resize(options.mobile ? 320 : 760)
  return { get, i18n, resize }
}

it('translates the closed admin status selector initially, after selection and on language change', async () => {
  const user = userEvent.setup()
  const { get, i18n } = await renderHistory({ admin: true, language: 'zhTW' })
  const status = screen.getByLabelText('狀態')
  expect(status).toHaveTextContent('全部')
  await user.click(status)
  await user.click(await screen.findByRole('option', { name: '待確認' }))
  expect(status).toHaveTextContent('待確認')
  expect(get).toHaveBeenLastCalledWith(
    '/api/user/topup?p=1&page_size=10&status=pending'
  )
  await act(() => i18n.changeLanguage('fr'))
  expect(screen.getByLabelText('Statut')).toHaveTextContent('En attente')
})

it('formats payments and pagination totals on language changes and falls back for invalid locales', async () => {
  const { i18n } = await renderHistory({ mobile: true, total: 123450 })
  const nav = screen.getByRole('navigation', { name: 'Page' })
  for (const [language, total, payment] of [
    ['zhCN', '12,345', '7.5'],
    ['zhTW', '12,345', '7.5'],
    ['fr', '12\u202f345', '7,5'],
    ['ru', '12\u00a0345', '7,5'],
    ['vi', '12.345', '7,5'],
    ['ja', '12,345', '7.5'],
    ['en', '12,345', '7.5'],
    ['not a language', '12,345', '7.5'],
  ]) {
    await act(() => i18n.changeLanguage(language))
    expect(screen.getByText(`USD ${payment}`)).toBeVisible()
    expect(nav.querySelector('[aria-current=page]')?.textContent).toBe(
      `1 / ${total}`
    )
  }
})

it('switches overdue orders to pending and clears the overdue condition for other statuses', async () => {
  const user = userEvent.setup()
  const { get } = await renderHistory({ admin: true })
  const status = screen.getByLabelText('Status')
  const overdue = screen.getByRole('button', { name: 'Pending over one hour' })
  await user.click(status)
  await user.click(await screen.findByRole('option', { name: 'Success' }))
  await user.click(overdue)
  expect(status).toHaveTextContent('Pending')
  expect(overdue).toHaveAttribute('aria-pressed', 'true')
  expect(get).toHaveBeenLastCalledWith(
    '/api/user/topup?p=1&page_size=10&status=pending&stale=true'
  )
  await user.click(status)
  await user.click(await screen.findByRole('option', { name: 'Failed' }))
  expect(overdue).toHaveAttribute('aria-pressed', 'false')
  expect(get).toHaveBeenLastCalledWith(
    '/api/user/topup?p=1&page_size=10&status=failed'
  )
})

it('clears all filters from a filtered empty state on mobile', async () => {
  const user = userEvent.setup()
  const { get } = await renderHistory({ admin: true, mobile: true })
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  get.mockResolvedValueOnce({
    data: { success: true, data: { total: 0, items: [] } },
  })
  const overdue = screen.getByRole('button', { name: 'Pending over one hour' })
  await user.click(overdue)
  await user.click(
    await screen.findByRole('button', { name: 'Clear all filters' })
  )
  expect(screen.getByLabelText('Status')).toHaveTextContent('All')
  expect(overdue).toHaveAttribute('aria-pressed', 'false')
  expect(get).toHaveBeenLastCalledWith('/api/user/topup?p=1&page_size=10')
  expect(await screen.findByRole('article')).toBeVisible()
})

it('returns to the last available page without losing the filter when the last order disappears', async () => {
  const user = userEvent.setup()
  const { get } = await renderHistory({ admin: true, mobile: true })
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  await user.click(screen.getByLabelText('Status'))
  await user.click(await screen.findByRole('option', { name: 'Pending' }))
  get
    .mockResolvedValueOnce({
      data: { success: true, data: { total: 10, items: [] } },
    })
    .mockResolvedValue({
      data: { success: true, data: { total: 10, items: [order] } },
    })
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  expect(await screen.findByText('1 / 1')).toBeVisible()
  expect(get.mock.calls.slice(-2)).toEqual([
    ['/api/user/topup?p=2&page_size=10&status=pending'],
    ['/api/user/topup?p=1&page_size=10&status=pending'],
  ])
  expect(screen.getByRole('article')).toBeVisible()
})

it('queries only the settled provider and keeps previous orders readable until the response arrives', async () => {
  const { get } = await renderHistory({ admin: true })
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  get.mockImplementationOnce(async () => {
    await pending
    return {
      data: {
        success: true,
        data: { total: 1, items: [{ ...order, trade_no: 'updated' }] },
      },
    }
  })
  const provider = screen.getByLabelText('Provider')
  for (const value of ['a', 'ab', 'abc']) {
    fireEvent.change(provider, { target: { value } })
  }
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/user/topup?p=1&page_size=10&provider=abc'
    )
  )
  expect(get).toHaveBeenCalledTimes(2)
  expect(screen.getByText(order.trade_no)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Complete Order' })).toBeDisabled()
  release()
  expect(await screen.findByText('updated')).toBeVisible()
})

it('keeps mobile admin filters collapsed by default and preserves an applied status when reopened', async () => {
  const user = userEvent.setup()
  await renderHistory({ mobile: true, admin: true })
  const filters = screen.getByRole('button', { name: 'Filter' })
  expect(filters).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByLabelText('Provider')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Order number')).toBeVisible()
  await user.click(filters)
  await user.click(screen.getByLabelText('Status'))
  await user.click(await screen.findByRole('option', { name: 'Pending' }))
  await user.click(filters)
  expect(filters).toHaveAttribute('aria-expanded', 'false')
  expect(filters).toHaveTextContent('1')
  await user.click(filters)
  expect(screen.getByLabelText('Status')).toHaveTextContent('Pending')
  expect(screen.getByRole('button', { name: 'Webhook history' })).toBeVisible()
})

it('keeps mobile amounts and full copy value accessible while secondary admin details expand by keyboard', async () => {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  await renderHistory({ mobile: true, admin: true })
  const card = within(screen.getByRole('article'))
  expect(card.getByText('USD 7.5')).toBeVisible()
  expect(card.getByText('Topup Amount')).toBeVisible()
  expect(card.getByText('Alipay')).toBeVisible()
  expect(card.getByText('Pending')).toBeVisible()
  const details = card.getByRole('button', { name: 'Details' })
  expect(details).toHaveAttribute('aria-expanded', 'false')
  expect(card.queryByText('Finish Time')).not.toBeInTheDocument()
  expect(
    card.queryByRole('button', { name: 'Complete Order' })
  ).not.toBeInTheDocument()
  expect(card.getByText(order.trade_no)).toHaveClass(
    'group-data-closed/order:truncate'
  )
  await user.click(card.getByRole('button', { name: 'Copy to clipboard' }))
  expect(copy).toHaveBeenCalledWith(order.trade_no)
  details.focus()
  await user.keyboard('{Enter}')
  expect(details).toHaveAttribute('aria-expanded', 'true')
  expect(card.getByText(order.trade_no)).toHaveClass('wrap-anywhere')
  expect(card.getByText('Epay · store')).toBeVisible()
  expect(card.getByText('Finish Time')).toBeVisible()
  expect(card.getByRole('button', { name: 'Order webhooks' })).toBeVisible()
  await user.click(card.getByRole('button', { name: 'Complete Order' }))
  expect(
    await screen.findByRole('alertdialog', { name: 'Complete Order' })
  ).toBeVisible()
})

it('groups page size and touch navigation in the mobile footer without exposing admin actions to users', async () => {
  const user = userEvent.setup()
  const { get } = await renderHistory({ mobile: true })
  const nav = screen.getByRole('navigation', { name: 'Page' })
  expect(nav.closest('[data-slot=dialog-footer]')).toBeInTheDocument()
  expect(within(nav).getByLabelText('Rows per page')).toHaveTextContent(
    '10 / page'
  )
  expect(within(nav).getByRole('button', { name: 'Previous' })).toBeDisabled()
  expect(
    screen.queryByRole('button', { name: 'Filter' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Details' }))
  expect(screen.getByText('Finish Time')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Complete Order' })
  ).not.toBeInTheDocument()
  await user.click(within(nav).getByRole('button', { name: 'Next' }))
  expect(get).toHaveBeenLastCalledWith('/api/user/topup/self?p=2&page_size=10')
  expect(await screen.findByRole('button', { name: 'Next' })).toBeDisabled()
})

it('retains expanded details across dialog width changes, using two columns only on compact entries', async () => {
  const { resize } = await renderHistory({ mobile: true, admin: true })
  const user = userEvent.setup()
  const amount = screen.getByText('USD 7.5')
  expect(amount.closest('dl')).not.toHaveClass('sm:grid-cols-4')
  await user.click(screen.getByRole('button', { name: 'Details' }))
  resize(760)
  expect(
    screen.queryByRole('button', { name: 'Details' })
  ).not.toBeInTheDocument()
  expect(screen.getByText('Finish Time')).toBeVisible()
  resize(600)
  expect(screen.getByRole('button', { name: 'Details' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(screen.getByText('Finish Time')).toBeVisible()
})
