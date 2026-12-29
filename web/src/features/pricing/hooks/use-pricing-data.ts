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
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useStatus } from '@/hooks/use-status'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { getPricing } from '../api'

export function usePricingData(enabled = true, { inlineErrors = false } = {}) {
  const { status } = useStatus()
  const user = useAuthStore((state) => state.auth.user)

  const { data, isLoading, error, refetch } = useQuery({
    // Groups and prices are account-specific. Never reuse a signed-in
    // catalog for public visitors, even after signing out on this page.
    queryKey: user ? ['pricing', user.id, user.group] : ['pricing'],
    queryFn: async () => requireServerSuccess(await getPricing()),
    meta: inlineErrors
      ? { errorToast: false, errorRedirect: false }
      : undefined,
    staleTime: 5 * 60 * 1000,
    enabled,
  })

  // Ensure rates never reach zero to prevent division errors
  const priceRate = useMemo(
    () => Math.max((status?.price as number) ?? 1, 0.001),
    [status?.price]
  )
  const usdExchangeRate = useMemo(
    () => Math.max((status?.usd_exchange_rate as number) ?? priceRate, 0.001),
    [status?.usd_exchange_rate, priceRate]
  )

  // A catalog requires a model array. Vendor metadata is optional.
  const catalog = enabled && Array.isArray(data?.data) ? data : undefined
  const vendors = useMemo(
    () => (Array.isArray(catalog?.vendors) ? catalog.vendors : []),
    [catalog]
  )
  const models = useMemo(() => {
    if (!catalog) return []

    const vendorMap = new Map(vendors.map((v) => [v.id, v]))

    return catalog.data.map((model) => {
      const vendor = model.vendor_id
        ? vendorMap.get(model.vendor_id)
        : undefined
      return {
        ...model,
        key: model.model_name,
        vendor_name: vendor?.name,
        vendor_icon: vendor?.icon,
        vendor_description: vendor?.description,
        group_ratio: catalog.group_ratio,
      }
    })
  }, [catalog, vendors])

  return {
    models,
    vendors,
    groupRatio: catalog?.group_ratio ?? {},
    groupCategories: catalog?.group_categories,
    usableGroup: catalog?.usable_group ?? {},
    endpointMap: catalog?.supported_endpoint ?? {},
    autoGroups: catalog?.auto_groups ?? [],
    modelOrder: catalog?.model_order,
    isLoading,
    hasCatalog: Boolean(catalog) && !error,
    error,
    refetch,
    priceRate,
    usdExchangeRate,
  }
}
