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
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Gauge, HeartPulse, RefreshCw, Timer } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { getDashboardPerfMetricsSummary } from '@/features/performance-metrics/api'
import {
  formatLatency,
  formatThroughput,
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import { LOG_TYPE_ENUM } from '@/features/usage-logs/constants'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { formatNumber } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

const TOP_MODEL_LIMIT = 6
const MIN_RANKING_REQUESTS = 10

type Ranking = 'requests' | 'success' | 'latency'

export function PerformanceHealthPanel({
  defaultRanking = 'requests',
}: {
  defaultRanking?: Ranking
}) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const isAdmin = (user?.role ?? ROLE.GUEST) >= ROLE.ADMIN
  const logsVisible = useIsSidebarModuleVisible('/usage-logs/common')
  const [hours, setHours] = useState(24)
  const [ranking, setRanking] = useState<Ranking>(defaultRanking)
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
  const metrics = useQuery({
    queryKey: ['dashboard-perf-metrics-summary', user?.id, hours],
    queryFn: async () =>
      requireServerSuccess(await getDashboardPerfMetricsSummary(hours)).data,
    enabled: isAdmin,
    staleTime: 60_000,
    retry: false,
  })
  const data = metrics.data
  const models = useMemo(() => {
    const query = search.trim().toLowerCase()
    const filtered = (data?.models ?? []).filter((model) => {
      if (query && !model.model_name.toLowerCase().includes(query)) return false
      if (ranking === 'requests') return true
      if ((model.request_count ?? 0) < MIN_RANKING_REQUESTS) return false
      return ranking === 'success'
        ? Number.isFinite(model.success_rate)
        : model.avg_latency_ms > 0
    })
    return filtered.sort((a, b) => {
      const byVolume = (b.request_count ?? 0) - (a.request_count ?? 0)
      if (ranking === 'success') {
        return a.success_rate - b.success_rate || byVolume
      }
      if (ranking === 'latency') {
        return b.avg_latency_ms - a.avg_latency_ms || byVolume
      }
      return byVolume
    })
  }, [data?.models, search, ranking])

  if (!isAdmin) return null
  const summary = data?.summary
  const loading = metrics.isLoading
  const start = data?.window_start
  const end = data?.window_end
  const interval =
    start && end && end >= start
      ? { startTime: start * 1000, endTime: end * 1000 }
      : null

  return (
    <section className='bg-card min-w-0 overflow-hidden rounded-md border shadow-[var(--surface-shadow)]'>
      <div className='flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='success' size='sm'>
            <HeartPulse />
          </IconBadge>
          <h3 className='text-sm font-semibold'>{t('Performance health')}</h3>
          <Button
            size='icon-sm'
            variant='ghost'
            aria-label={t('Refresh')}
            disabled={metrics.isFetching}
            onClick={() => void metrics.refetch()}
          >
            <RefreshCw className={cn(metrics.isFetching && 'animate-spin')} />
          </Button>
        </div>
        <ToggleGroup
          variant='outline'
          size='sm'
          aria-label={t('Time range')}
          value={[String(hours)]}
          onValueChange={([value]) => {
            if (!value) return
            setHours(Number(value))
            setExpanded(false)
          }}
        >
          <ToggleGroupItem value='1'>{t('1 hour')}</ToggleGroupItem>
          <ToggleGroupItem value='24'>{t('24 hours')}</ToggleGroupItem>
          <ToggleGroupItem value='168'>{t('Last 7 days')}</ToggleGroupItem>
        </ToggleGroup>
      </div>

      {metrics.isError && (
        <ErrorState
          className='min-h-36 border-0'
          onRetry={() => void metrics.refetch()}
        />
      )}
      {!metrics.isError && (
        <div className='space-y-3 p-3 sm:p-4'>
          <div className='grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2'>
            <MetricCell
              icon={HeartPulse}
              label={t('Success rate')}
              value={formatUptimePct(summary?.success_rate ?? Number.NaN)}
              loading={loading}
              valueClassName={getSuccessRateTextClass(
                summary?.success_rate ?? Number.NaN
              )}
              tone='success'
            />
            <MetricCell
              icon={Timer}
              label={t('Average latency')}
              value={formatLatency(summary?.avg_latency_ms ?? 0)}
              loading={loading}
              tone='warning'
            />
            <MetricCell
              icon={Gauge}
              label={t('Throughput')}
              value={formatThroughput(summary?.avg_tps ?? 0)}
              loading={loading}
              tone='info'
            />
          </div>
          {loading && <Skeleton className='h-28 rounded-md' />}
          {metrics.isSuccess && !data?.models?.length && (
            <EmptyState
              title={t('No performance data available')}
              className='min-h-36'
            />
          )}
          {metrics.isSuccess && !!data?.models?.length && (
            <>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <ToggleGroup
                  className='max-w-full flex-wrap'
                  spacing={1}
                  variant='outline'
                  size='sm'
                  aria-label={t('Sort')}
                  value={[ranking]}
                  onValueChange={([value]) => {
                    if (
                      value === 'requests' ||
                      value === 'success' ||
                      value === 'latency'
                    ) {
                      setRanking(value)
                      setExpanded(false)
                    }
                  }}
                >
                  <ToggleGroupItem value='requests'>
                    {t('Most requests')}
                  </ToggleGroupItem>
                  <ToggleGroupItem value='success'>
                    {t('Lowest success rate')}
                  </ToggleGroupItem>
                  <ToggleGroupItem value='latency'>
                    {t('Highest latency')}
                  </ToggleGroupItem>
                </ToggleGroup>
                <Input
                  type='search'
                  className='h-8 sm:w-52'
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value)
                    setExpanded(false)
                  }}
                  aria-label={t('Search models')}
                  placeholder={t('Search models...')}
                />
              </div>
              {ranking !== 'requests' && (
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Ranking includes models with at least {{count}} requests.',
                    { count: MIN_RANKING_REQUESTS }
                  )}
                </p>
              )}
              <StaticDataTable
                className='max-h-96 overflow-auto text-xs tabular-nums'
                data={expanded ? models : models.slice(0, TOP_MODEL_LIMIT)}
                getRowKey={(model) => model.model_name}
                emptyContent={t('No matching models')}
                columns={[
                  {
                    id: 'model',
                    header: t('Model'),
                    cell: (model) =>
                      logsVisible && interval ? (
                        <Link
                          to='/usage-logs/$section'
                          params={{ section: 'common' }}
                          search={{
                            ...interval,
                            model: model.model_name,
                            type: [String(LOG_TYPE_ENUM.ERROR)],
                          }}
                          className='text-primary inline-flex max-w-64 items-center gap-1 text-xs break-all whitespace-normal hover:underline'
                          aria-label={t('View errors for {{model}}', {
                            model: model.model_name,
                          })}
                          title={t('View errors for {{model}}', {
                            model: model.model_name,
                          })}
                        >
                          {model.model_name}
                          <ArrowUpRight
                            aria-hidden
                            className='size-3.5 shrink-0'
                          />
                        </Link>
                      ) : (
                        model.model_name
                      ),
                  },
                  {
                    id: 'requests',
                    header: t('Requests'),
                    cell: (model) =>
                      model.request_count == null
                        ? '—'
                        : formatNumber(model.request_count),
                  },
                  {
                    id: 'success',
                    header: t('Success rate'),
                    cell: (model) => (
                      <span
                        className={getSuccessRateTextClass(model.success_rate)}
                      >
                        {formatUptimePct(model.success_rate)}
                      </span>
                    ),
                  },
                  {
                    id: 'latency',
                    header: t('Average latency'),
                    cell: (model) => formatLatency(model.avg_latency_ms),
                  },
                  {
                    id: 'tps',
                    header: t('Throughput'),
                    cell: (model) => formatThroughput(model.avg_tps),
                  },
                ]}
              />
              {models.length > TOP_MODEL_LIMIT && (
                <Button
                  variant='outline'
                  size='sm'
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? t('Collapse') : t('Show all models')}
                </Button>
              )}
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Success rate excludes business rejections and includes the current partial hour.'
                )}
              </p>
            </>
          )}
        </div>
      )}
    </section>
  )
}

function MetricCell(props: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  loading: boolean
  valueClassName?: string
  tone: IconBadgeTone
}) {
  const Icon = props.icon
  return (
    <div className='bg-muted/40 rounded-md px-3 py-2.5'>
      <div className='text-muted-foreground flex items-center gap-1.5 text-[11px] font-medium'>
        <IconBadge tone={props.tone} size='xs'>
          <Icon />
        </IconBadge>
        <span className='wrap-anywhere'>{props.label}</span>
      </div>
      {props.loading ? (
        <Skeleton className='mt-1.5 h-5 w-16' />
      ) : (
        <div
          className={cn(
            'mt-1.5 font-mono text-sm font-semibold tabular-nums',
            props.valueClassName
          )}
        >
          {props.value}
        </div>
      )}
    </div>
  )
}
