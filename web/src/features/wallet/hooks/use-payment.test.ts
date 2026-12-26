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
import { act, renderHook } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { PAYMENT_TYPES } from '../constants'
import { requestPaymentQuote, usePayment } from './use-payment'

describe('payment amount routing', () => {
  test('uses the dedicated Waffo amount calculator', async () => {
    const calls: string[] = []
    const { amount } = await requestPaymentQuote(120, PAYMENT_TYPES.WAFFO, {
      regular: async () => {
        calls.push('regular')
        return { success: true, data: '1' }
      },
      stripe: async () => {
        calls.push('stripe')
        return { success: true, data: '2' }
      },
      waffo: async (request) => {
        calls.push(`waffo:${request.amount}`)
        return { success: true, data: '18.75' }
      },
      waffoPancake: async () => {
        calls.push('pancake')
        return { success: true, data: '4' }
      },
    })

    expect(amount).toBe(18.75)
    expect(calls).toEqual(['waffo:120'])
  })
})

test.each(['success', 'failure'])(
  'ignores a late %s after a newer channel quote',
  async (outcome) => {
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(api, 'post')
      .mockImplementationOnce(async () => {
        await pending
        if (outcome === 'failure') throw new Error('earlier request failed')
        return { data: { success: true, data: '12.00' } }
      })
      .mockResolvedValueOnce({ data: { success: true, data: '1.50' } })
    const { result } = renderHook(usePayment)
    let first!: Promise<number>
    await act(async () => {
      first = result.current.calculatePaymentAmount(
        2500000,
        PAYMENT_TYPES.ALIPAY
      )
      await result.current.calculatePaymentAmount(
        750000,
        PAYMENT_TYPES.WAFFO_PANCAKE
      )
    })
    expect(result.current.amount).toBe(1.5)
    await act(async () => {
      release()
      await first
    })
    expect(result.current.amount).toBe(1.5)
    expect(result.current.calculating).toBe(false)
  }
)

test('clears the preview without requesting a quote below all channel minimums', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValueOnce({
    data: { success: true, data: '1.50' },
  })
  const { result } = renderHook(usePayment)
  await act(async () => {
    await result.current.calculatePaymentAmount(750000, PAYMENT_TYPES.ALIPAY)
  })
  expect(result.current.amount).toBe(1.5)
  await act(async () => {
    await result.current.calculatePaymentAmount(1, undefined)
  })
  expect(result.current.amount).toBe(0)
  expect(post).toHaveBeenCalledTimes(1)
})

test('uses the returned USD quote only for its PayPal confirmation and clears the exchange rate for other methods', async () => {
  const conversion = {
    cny_amount: '70.123',
    usd_cny: '7.0123',
    source: 'frankfurter',
    published: '2026-01-12',
  }
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: { message: 'success', data: '10.00', conversion },
    })
    .mockResolvedValueOnce({ data: { message: 'success', data: {} } })
    .mockResolvedValueOnce({ data: { message: 'success', data: '15.00' } })
  const { result } = renderHook(usePayment)
  await act(async () => {
    await result.current.calculatePaymentAmount(10, PAYMENT_TYPES.PAYPAL, true)
  })
  expect(result.current.conversion).toEqual(conversion)
  await act(async () => {
    await result.current.processPayment(10, PAYMENT_TYPES.PAYPAL)
  })
  expect(post).toHaveBeenNthCalledWith(
    2,
    '/api/user/paypal/pay',
    { amount: 10, payment_method: 'paypal', quoted_amount: '10.00' },
    expect.anything()
  )
  await act(async () => {
    await result.current.calculatePaymentAmount(15, PAYMENT_TYPES.STRIPE, true)
  })
  expect(result.current.conversion).toBeUndefined()
})
