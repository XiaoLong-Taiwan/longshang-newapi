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
import { queryOptions } from '@tanstack/react-query'

import { api } from '@/lib/api'
import { canRetryQuery } from '@/lib/query-client'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { GroupMonitor } from './monitor'

export type Report = {
  as_of: number
  interval_minutes?: number
  groups: GroupMonitor[]
}

export async function getGroupHealth() {
  const result = await api.get<{
    success: boolean
    message?: string
    data: Report
  }>('/api/group-health')
  return requireServerSuccess(result.data).data
}

export const groupHealthQueryOptions = queryOptions({
  queryKey: ['group-health'],
  queryFn: getGroupHealth,
  refetchInterval: 60_000,
  staleTime: 15_000,
  retry: (failureCount, error) => failureCount < 1 && canRetryQuery(error),
  meta: { errorToast: false, errorRedirect: false },
})
