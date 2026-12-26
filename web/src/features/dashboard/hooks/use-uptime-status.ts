import { useQuery } from '@tanstack/react-query'

import { requireServerSuccess } from '@/lib/server-error-message'

import { getUptimeStatus } from '../api'

/** Public status is shared across the home page and the dashboard. */
export function useUptimeStatus(enabled = true) {
  return useQuery({
    queryKey: ['uptime', 'status'],
    queryFn: async () =>
      requireServerSuccess(await getUptimeStatus()).data ?? [],
    staleTime: 60_000,
    retry: false,
    enabled,
  })
}
