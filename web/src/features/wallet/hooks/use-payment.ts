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
import i18next from 'i18next'
import { useState, useCallback, useRef } from 'react'
import { toast } from 'sonner'

import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import {
  calculateAmount,
  calculatePayPalAmount,
  requestPayPalPayment,
  calculateStripeAmount,
  calculateWaffoAmount,
  calculateWaffoPancakeAmount,
  requestPayment,
  requestStripePayment,
  isApiSuccess,
} from '../api'
import { PAYMENT_TYPES } from '../constants'
import {
  isStripePayment,
  isWaffoPayment,
  isWaffoPancakePayment,
  submitPaymentForm,
} from '../lib'
import type {
  TrackCheckout,
  AmountRequest,
  AmountResponse,
  PaymentResponse,
  StripePaymentResponse,
} from '../types'

// ============================================================================
// Payment Hook
// ============================================================================

type AmountCalculator = (request: AmountRequest) => Promise<AmountResponse>

export interface PaymentAmountCalculators {
  paypal?: AmountCalculator
  regular: AmountCalculator
  stripe: AmountCalculator
  waffo: AmountCalculator
  waffoPancake: AmountCalculator
}

const defaultPaymentAmountCalculators: PaymentAmountCalculators = {
  paypal: calculatePayPalAmount,
  regular: calculateAmount,
  stripe: calculateStripeAmount,
  waffo: calculateWaffoAmount,
  waffoPancake: calculateWaffoPancakeAmount,
}

export async function requestPaymentQuote(
  topupAmount: number,
  paymentType: string,
  calculators: PaymentAmountCalculators = defaultPaymentAmountCalculators
) {
  let calculator = calculators.regular
  if (paymentType === PAYMENT_TYPES.PAYPAL) {
    calculator = calculators.paypal ?? calculatePayPalAmount
  } else if (isStripePayment(paymentType)) {
    calculator = calculators.stripe
  } else if (isWaffoPayment(paymentType)) {
    calculator = calculators.waffo
  } else if (isWaffoPancakePayment(paymentType)) {
    calculator = calculators.waffoPancake
  }

  const response = await calculator({ amount: topupAmount })
  const amount = Number(response.data)
  if (!isApiSuccess(response) || !Number.isFinite(amount) || amount <= 0) {
    throw createServerError(response, i18next.t('Payment request failed'))
  }
  return {
    amount,
    conversion:
      paymentType === PAYMENT_TYPES.PAYPAL ? response.conversion : undefined,
    quotedUSD: paymentType === PAYMENT_TYPES.PAYPAL ? response.data : undefined,
  }
}

export function usePayment(track?: TrackCheckout) {
  const [quote, setQuote] =
    useState<Awaited<ReturnType<typeof requestPaymentQuote>>>()
  const [calculating, setCalculating] = useState(false)
  const [processing, setProcessing] = useState(false)

  // Typing a new quantity or choosing another method supersedes an in-flight quote.
  const latestQuote = useRef(0)
  const calculatePaymentAmount = useCallback(
    async (
      topupAmount: number,
      paymentType: string | undefined,
      confirm = false
    ) => {
      const id = ++latestQuote.current
      setQuote(undefined)
      if (!paymentType || topupAmount <= 0) {
        setCalculating(false)
        return 0
      }
      setCalculating(true)
      try {
        const result = await requestPaymentQuote(topupAmount, paymentType)
        if (id !== latestQuote.current) return 0
        setQuote(result)
        return result.amount
      } catch (error) {
        if (id === latestQuote.current) {
          if (confirm) {
            handleServerError(error, i18next.t('Payment request failed'))
          }
        }
        return 0
      } finally {
        if (id === latestQuote.current) setCalculating(false)
      }
    },
    []
  )

  const quotedUSD = quote?.quotedUSD
  // Process payment
  const processPayment = useCallback(
    async (topupAmount: number, paymentType: string) => {
      try {
        setProcessing(true)

        const isStripe = isStripePayment(paymentType)
        const amount = Math.floor(topupAmount)

        let response: PaymentResponse | StripePaymentResponse
        if (paymentType === PAYMENT_TYPES.PAYPAL) {
          response = await requestPayPalPayment({
            amount,
            payment_method: PAYMENT_TYPES.PAYPAL,
            quoted_amount: quotedUSD,
          })
        } else {
          response = isStripe
            ? await requestStripePayment({
                amount,
                payment_method: 'stripe',
              })
            : await requestPayment({
                amount,
                payment_method: paymentType,
              })
        }

        if (!isApiSuccess(response)) {
          handleServerError(response, i18next.t('Payment request failed'))
          return false
        }

        // Hosted checkout providers return a payment URL.
        if (
          (isStripe || paymentType === PAYMENT_TYPES.PAYPAL) &&
          response.data?.pay_link
        ) {
          if (typeof response.data.order_id === 'string') {
            track?.(response.data.order_id)
          }
          if (paymentType === PAYMENT_TYPES.PAYPAL) {
            window.location.assign(response.data.pay_link as string)
          } else {
            window.open(response.data.pay_link as string, '_blank')
          }
          toast.success(i18next.t('Redirecting to payment page...'))
          return true
        }

        // Epay returns a signed form for the selected gateway.
        if (
          !isStripe &&
          paymentType !== PAYMENT_TYPES.PAYPAL &&
          response.data
        ) {
          const { url, order_id } = response as PaymentResponse
          if (url) {
            if (order_id) track?.(order_id)
            submitPaymentForm(url, response.data)
            toast.success(i18next.t('Redirecting to payment page...'))
            return true
          }
        }

        return false
      } catch (error) {
        handleServerError(error, i18next.t('Payment request failed'))
        return false
      } finally {
        setProcessing(false)
      }
    },
    [track, quotedUSD]
  )

  return {
    amount: quote?.amount ?? 0,
    conversion: quote?.conversion,
    calculating,
    processing,
    calculatePaymentAmount,
    processPayment,
  }
}
