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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { TrackCheckout } from '../types'

export type CheckoutReturn = 'pending' | 'success' | 'fail' | 'cancel'

const checkoutSchema = z.object({
  tradeNo: z.string().min(1).max(255),
  kind: z.enum(['topup', 'subscription']),
  createdAt: z.number().int().positive(),
})
type Checkout = z.infer<typeof checkoutSchema>
const automaticCheckLimit = 6
const statusSchema = z.enum(['pending', 'success', 'failed', 'expired'])

function readCheckout(key: string): Checkout | undefined {
  try {
    const data = checkoutSchema.safeParse(
      JSON.parse(sessionStorage.getItem(key) ?? 'null')
    )
    if (!data.success) return
    const age = Date.now() - data.data.createdAt
    if (age >= 0 && age < 24 * 60 * 60 * 1000) return data.data
  } catch {
    // Storage can be unavailable in a restricted browser.
  }
}

function saveCheckout(key: string, order?: Checkout) {
  try {
    if (order) sessionStorage.setItem(key, JSON.stringify(order))
    else sessionStorage.removeItem(key)
  } catch {
    // The tab can still track orders in memory.
  }
}

/** Session storage contains only an internal reference, never checkout
 * credentials. The server checks ownership and supplies the actual status. */
export function useCheckoutStatus(
  userId: number,
  onSettled: () => void,
  returned?: CheckoutReturn
) {
  const client = useQueryClient()
  const key = `wallet:checkout:v1:${userId}`
  const [order, setOrder] = useState(() => readCheckout(key))
  const [hint, setHint] = useState(returned)
  const processed = useRef<string | undefined>(undefined)
  const track = useCallback<TrackCheckout>(
    (tradeNo, kind = 'topup') => {
      const next = { tradeNo, kind, createdAt: Date.now() }
      saveCheckout(key, next)
      setHint(undefined)
      setOrder(next)
    },
    [key]
  )

  const queryKey = [
    'wallet-checkout',
    userId,
    order?.kind,
    order?.tradeNo,
  ] as const
  const query = useQuery({
    queryKey,
    enabled: !!order && userId > 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: (query) => query.state.data === 'pending',
    refetchOnReconnect: false,
    refetchInterval: (query) =>
      !query.state.error &&
      query.state.data === 'pending' &&
      query.state.dataUpdateCount < automaticCheckLimit
        ? 3000
        : false,
    queryFn: async () => {
      if (!order) throw new Error('Missing checkout')
      const result = await api.get('/api/user/topup/status', {
        params: { trade_no: order.tradeNo, kind: order.kind },
        skipBusinessError: true,
        skipErrorHandler: true,
      })
      return statusSchema.parse(requireServerSuccess(result.data).data?.status)
    },
  })
  const status = query.data
  useEffect(() => {
    if (
      !order ||
      !status ||
      status === 'pending' ||
      processed.current === order.tradeNo
    ) {
      return
    }
    processed.current = order.tradeNo
    saveCheckout(key)
    void client.invalidateQueries({ queryKey: ['billing-history', userId] })
    if (status !== 'success') return
    onSettled()
    void client.invalidateQueries({
      queryKey: ['wallet-subscriptions', userId],
    })
    void client.invalidateQueries({
      queryKey: ['usage-log-billing-source', false, userId],
    })
  }, [order, status, client, key, userId, onSettled])

  return {
    order,
    hint,
    track,
    status,
    error: query.isError,
    checking: query.isFetching,
    checkedAt: query.dataUpdatedAt,
    paused:
      query.isPaused ||
      (client.getQueryState(queryKey)?.dataUpdateCount ?? 0) >=
        automaticCheckLimit,
    refresh: query.refetch,
    dismiss: () => {
      saveCheckout(key)
      setOrder(undefined)
      setHint(undefined)
    },
  }
}
