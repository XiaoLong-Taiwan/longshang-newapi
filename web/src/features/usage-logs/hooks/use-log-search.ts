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
import { hashKey, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'

import type { LogCategory } from '../types'

const route = getRouteApi('/_authenticated/usage-logs/$section')

export function useLogSearch(category: LogCategory) {
  const searchParams = route.useSearch()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const applySearch = useCallback(
    (filters: Record<string, unknown>) => {
      const search = { ...filters, page: 1 }
      // Changing the query key will fetch the destination. Mark cached pages
      // stale without also refetching the outgoing filters. An identical
      // search needs an explicit refresh because the key won't change.
      const refetchType =
        hashKey([searchParams]) === hashKey([search]) ? 'active' : 'none'
      void queryClient.invalidateQueries({
        queryKey: ['logs', category],
        refetchType,
      })
      if (category === 'common') {
        void queryClient.invalidateQueries({
          queryKey: ['usage-logs-stats'],
          refetchType,
        })
      }
      void navigate({
        to: '/usage-logs/$section',
        params: { section: category },
        search,
      })
    },
    [category, navigate, queryClient, searchParams]
  )

  return { searchParams, applySearch }
}
