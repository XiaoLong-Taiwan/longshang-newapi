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

import { getSelf } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { UserWalletData } from '../types'

export function useWalletSummary(userId: number) {
  return useQuery({
    queryKey: ['wallet', 'summary', userId],
    enabled: userId > 0,
    retry: false,
    gcTime: 0,
    meta: { errorToast: false, errorRedirect: false },
    queryFn: async () => {
      const response = requireServerSuccess(await getSelf())
      const user: UserWalletData | undefined = response?.data
      if (
        response?.success !== true ||
        !user ||
        user.id !== userId ||
        ![user.quota, user.used_quota, user.request_count].every(
          Number.isFinite
        )
      ) {
        throw new Error('Unable to load wallet balance')
      }
      return user
    },
  })
}
