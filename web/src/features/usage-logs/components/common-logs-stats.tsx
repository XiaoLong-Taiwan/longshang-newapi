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
import { getRouteApi } from '@tanstack/react-router'
import { useEffect, useEffectEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatLogQuota,
  formatNumber,
  formatTimestampToDate,
} from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getLogStats, getUserLogStats } from '../api'
import { buildApiParams } from '../lib/utils'
import { useLogsViewScope, useUsageLogsContext } from './usage-logs-provider'

const route = getRouteApi('/_authenticated/usage-logs/$section')

function StatBadge(props: {
  label: string
  value: string | number
  accent: string
}) {
  return (
    <span className='border-border/60 bg-muted/25 inline-flex min-h-7 max-w-full min-w-0 flex-wrap items-center gap-1.5 rounded-md border px-2 py-1 text-xs shadow-xs'>
      <span className={cn('h-3.5 w-0.5 rounded-full', props.accent)} />
      <span className='text-muted-foreground'>{props.label}</span>
      <span className='text-foreground/85 min-w-0 overflow-x-auto font-mono font-semibold whitespace-nowrap tabular-nums'>
        {props.value}
      </span>
    </span>
  )
}

export function CommonLogsStats() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const userId = useAuthStore((state) => state.auth.user?.id)
  const { isAdminView: isAdmin, viewAccess } = useLogsViewScope()
  const { page, pageSize, ...searchParams } = route.useSearch()
  const { sensitiveVisible } = useUsageLogsContext()

  const query = useQuery({
    queryKey: ['usage-logs-stats', userId, viewAccess, searchParams],
    staleTime: 30_000,
    meta: { errorToast: false, errorRedirect: false },
    retry: false,
    queryFn: async () => {
      const params = buildApiParams({
        page: 1,
        pageSize: 1,
        searchParams,
        columnFilters: [],
        isAdmin,
      })

      const result = isAdmin
        ? requireServerSuccess(await getLogStats(params))
        : requireServerSuccess(await getUserLogStats(params))

      const stats = result?.data
      if (
        !result?.success ||
        !stats ||
        ![stats.quota, stats.rpm, stats.tpm].every(Number.isFinite)
      ) {
        throw new Error('Unable to load usage statistics')
      }
      return stats
    },
  })
  // Refresh the moving RPM/TPM window on navigation without polling idle tabs.
  const refreshStaleStats = useEffectEvent(() => {
    if (query.isStale && !query.isFetching) void query.refetch()
  })
  useEffect(() => {
    refreshStaleStats()
  }, [page, pageSize])
  const stats = query.data

  if (query.isError && !stats) {
    return (
      <ErrorState
        className='min-h-20 py-2'
        title={t('Unable to load usage statistics')}
        onRetry={() => void query.refetch()}
      />
    )
  }
  if (!stats) {
    return (
      <div
        role='status'
        aria-label={t('Loading')}
        className='flex min-w-0 flex-wrap items-center gap-2'
      >
        <Skeleton className='h-7 w-[150px] rounded-md' />
        <Skeleton className='h-7 w-[100px] rounded-md' />
        <Skeleton className='h-7 w-[120px] rounded-md' />
      </div>
    )
  }

  return (
    <div
      className='flex flex-wrap items-center gap-1.5 sm:gap-2'
      aria-busy={query.isFetching}
    >
      {query.isError && (
        <div
          role='alert'
          className='text-destructive flex w-full flex-wrap items-center gap-2 text-xs'
        >
          <span>
            {t('Refresh failed. Showing the last successful snapshot.')}{' '}
            {t('Last updated')}{' '}
            {formatTimestampToDate(query.dataUpdatedAt, 'milliseconds')}
          </span>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t('Retry')}
          </Button>
        </div>
      )}
      <StatBadge
        label={t('Usage')}
        value={sensitiveVisible ? formatLogQuota(stats.quota) : '••••'}
        accent='bg-sky-500/70'
      />
      <StatBadge
        label={t('RPM')}
        value={sensitiveVisible ? formatNumber(stats.rpm, locale) : '••••'}
        accent='bg-rose-500/65'
      />
      <StatBadge
        label={t('TPM')}
        value={sensitiveVisible ? formatNumber(stats.tpm, locale) : '••••'}
        accent='bg-slate-400/70'
      />
    </div>
  )
}
