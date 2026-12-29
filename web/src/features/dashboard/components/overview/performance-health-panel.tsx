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
import {
  ArrowUpRight,
  Gauge,
  HeartPulse,
  RefreshCw,
  Search,
  Timer,
} from 'lucide-react'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DataTablePagination,
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { getDashboardPerfMetricsSummary } from '@/features/performance-metrics/api'
import {
  formatLatency,
  formatThroughput,
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import type { PerfModelSummary } from '@/features/performance-metrics/types'
import { LOG_TYPE_ENUM } from '@/features/usage-logs/constants'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

const MODELS_PER_PAGE = 6
const MIN_RANKING_REQUESTS = 10
const columnHeaderClassName =
  'py-1.5 wrap-anywhere whitespace-normal normal-case'
const timeRangeClassName =
  'grid w-full grid-cols-3 items-stretch @2xl/health:flex @2xl/health:w-fit @2xl/health:flex-wrap @max-2xl/health:[&>button]:h-auto @max-2xl/health:[&>button]:min-h-9 @max-2xl/health:[&>button]:px-1 @max-2xl/health:[&>button]:py-1 @max-2xl/health:[&>button]:wrap-anywhere @max-2xl/health:[&>button]:whitespace-normal'

type Ranking = 'requests' | 'success' | 'latency'

function metricColumn(
  id: string,
  header: string,
  renderValue: (model: PerfModelSummary) => ReactNode
): StaticDataTableColumn<PerfModelSummary> {
  return {
    id,
    header,
    className: columnHeaderClassName,
    cell: (model) => (
      <>
        <span
          aria-hidden
          data-table-text='secondary'
          className='text-muted-foreground block @2xl/health:hidden'
        >
          {header}
        </span>
        {renderValue(model)}
      </>
    ),
  }
}

export function PerformanceHealthPanel({
  defaultRanking = 'requests',
}: {
  defaultRanking?: Ranking
}) {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const isAdmin = useAuthStore(
    (state) => (state.auth.user?.role ?? ROLE.GUEST) >= ROLE.ADMIN
  )
  const logsVisible = useIsSidebarModuleVisible('/usage-logs/common')
  const [hours, setHours] = useState(24)
  const [ranking, setRanking] = useState<Ranking>(defaultRanking)
  const [search, setSearch] = useState('')
  const [pageIndex, setPageIndex] = useState(0)
  const tableRef = useRef<HTMLTableElement>(null)
  const metrics = useQuery({
    queryKey: ['dashboard-perf-metrics-summary', userId, hours],
    queryFn: async () =>
      requireServerSuccess(await getDashboardPerfMetricsSummary(hours)).data,
    enabled: isAdmin && Boolean(userId),
    meta: { errorToast: false, errorRedirect: false },
    staleTime: 60_000,
    retry: false,
  })
  const data = metrics.data
  const rankedModels = useMemo(() => {
    const filtered = (data?.models ?? []).filter((model) => {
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
  }, [data?.models, ranking])
  const query = search.trim().toLowerCase()
  const models = useMemo(() => {
    if (!query) return rankedModels
    return rankedModels.filter((model) =>
      model.model_name.toLowerCase().includes(query)
    )
  }, [rankedModels, query])
  const pageCount = Math.max(1, Math.ceil(models.length / MODELS_PER_PAGE))
  const currentPageIndex = Math.min(pageIndex, pageCount - 1)
  if (pageIndex !== currentPageIndex) setPageIndex(currentPageIndex)
  const offset = currentPageIndex * MODELS_PER_PAGE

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
    <section className='bg-card @container/health min-w-0 overflow-hidden rounded-md border shadow-[var(--surface-shadow)]'>
      <div className='flex flex-wrap items-center justify-between gap-2 border-b p-3 @2xl/health:px-5'>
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
          className={timeRangeClassName}
          variant='outline'
          size='sm'
          aria-label={t('Time range')}
          value={[String(hours)]}
          onValueChange={([value]) => {
            if (!value) return
            setHours(Number(value))
            setPageIndex(0)
          }}
        >
          <ToggleGroupItem value='1'>{t('1 hour')}</ToggleGroupItem>
          <ToggleGroupItem value='24'>{t('24 hours')}</ToggleGroupItem>
          <ToggleGroupItem value='168'>{t('Last 7 days')}</ToggleGroupItem>
        </ToggleGroup>
      </div>

      {metrics.isError && !data && (
        <ErrorState
          className='min-h-36 border-0'
          onRetry={() => void metrics.refetch()}
        />
      )}
      {(!metrics.isError || data) && (
        <div className='space-y-3 p-3 @2xl/health:p-4'>
          {metrics.isError && data && (
            <Alert variant='destructive'>
              <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                <span>
                  {t('Refresh failed. Showing the last successful snapshot.')}{' '}
                  {t('Last updated')}{' '}
                  {formatTimestampToDate(metrics.dataUpdatedAt, 'milliseconds')}
                </span>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={metrics.isFetching}
                  onClick={() => void metrics.refetch()}
                >
                  {t('Retry')}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <div className='grid grid-cols-3 gap-1.5 @md/health:gap-2'>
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
          {data && !data.models?.length && (
            <EmptyState
              title={t('No performance data available')}
              className='min-h-36'
            />
          )}
          {!!data?.models?.length && (
            <>
              <div
                role='search'
                aria-label={t('Models')}
                className='flex flex-wrap items-center gap-2'
              >
                <InputGroup className='h-10 flex-[1_1_10rem] @2xl/health:h-8 @2xl/health:max-w-72'>
                  <InputGroupInput
                    type='search'
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value)
                      setPageIndex(0)
                    }}
                    aria-label={t('Search models')}
                    placeholder={t('Search models...')}
                  />
                  <InputGroupAddon>
                    <Search aria-hidden />
                  </InputGroupAddon>
                </InputGroup>
                <NativeSelect
                  className='max-w-full min-w-0 grow @md/health:grow-0 @max-2xl/health:[&_select]:min-h-10'
                  aria-label={t('Sort')}
                  value={ranking}
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    if (
                      value === 'requests' ||
                      value === 'success' ||
                      value === 'latency'
                    ) {
                      setRanking(value)
                      setPageIndex(0)
                    }
                  }}
                >
                  <NativeSelectOption value='requests'>
                    {t('Most requests')}
                  </NativeSelectOption>
                  <NativeSelectOption value='success'>
                    {t('Lowest success rate')}
                  </NativeSelectOption>
                  <NativeSelectOption value='latency'>
                    {t('Highest latency')}
                  </NativeSelectOption>
                </NativeSelect>
              </div>
              <StaticDataTable
                tableProps={{ ref: tableRef, 'aria-label': t('Models') }}
                tableClassName={cn(
                  'scroll-mt-20 @max-2xl/health:[&_thead]:sr-only',
                  models.length > 0 &&
                    '@max-2xl/health:block @max-2xl/health:[&_tbody]:block @max-2xl/health:[&_tbody>tr]:h-auto'
                )}
                data={models.slice(offset, offset + MODELS_PER_PAGE)}
                getRowKey={(model) => model.model_name}
                getRowClassName={() =>
                  '@max-2xl/health:grid @max-2xl/health:grid-cols-2 @max-2xl/health:gap-x-4 @max-2xl/health:gap-y-2 @max-2xl/health:p-3 @max-2xl/health:[&>td]:p-0 @max-2xl/health:[&>td]:wrap-anywhere @max-2xl/health:[&>td]:whitespace-normal'
                }
                emptyClassName='whitespace-normal'
                emptyContent={t('No matching models')}
                columns={[
                  {
                    id: 'model',
                    header: t('Model'),
                    className: cn(columnHeaderClassName, '@2xl/health:pl-3'),
                    cellClassName:
                      '@max-2xl/health:col-span-2 @2xl/health:min-w-36 @2xl/health:pl-3',
                    cell: (model) => {
                      const name = (
                        <span className='min-w-0 wrap-anywhere whitespace-normal'>
                          {model.model_name}
                        </span>
                      )
                      if (!logsVisible || !interval) {
                        return (
                          <div className='@2xl/health:max-w-64'>{name}</div>
                        )
                      }
                      return (
                        <Link
                          to='/usage-logs/$section'
                          params={{ section: 'common' }}
                          search={{
                            ...interval,
                            model: model.model_name,
                            type: [String(LOG_TYPE_ENUM.ERROR)],
                          }}
                          className='text-primary inline-flex max-w-full items-center gap-1 hover:underline @2xl/health:max-w-64'
                          aria-label={t('View errors for {{model}}', {
                            model: model.model_name,
                          })}
                          title={t('View errors for {{model}}', {
                            model: model.model_name,
                          })}
                        >
                          {name}
                          <ArrowUpRight
                            aria-hidden
                            className='size-3.5 shrink-0'
                          />
                        </Link>
                      )
                    },
                  },
                  metricColumn('requests', t('Requests'), (model) =>
                    model.request_count == null
                      ? '—'
                      : formatNumber(model.request_count)
                  ),
                  metricColumn('success', t('Success rate'), (model) => (
                    <span
                      className={getSuccessRateTextClass(model.success_rate)}
                    >
                      {formatUptimePct(model.success_rate)}
                    </span>
                  )),
                  metricColumn('latency', t('Average latency'), (model) =>
                    formatLatency(model.avg_latency_ms)
                  ),
                  metricColumn('tps', t('Throughput'), (model) =>
                    formatThroughput(model.avg_tps)
                  ),
                ]}
              />
              <DataTablePagination
                rowCount={models.length}
                pageIndex={currentPageIndex}
                pageCount={pageCount}
                onPageIndexChange={(index) => {
                  if (index === currentPageIndex) return
                  setPageIndex(index)
                  const table = tableRef.current
                  if (table && table.getBoundingClientRect().top < 0) {
                    table.scrollIntoView({ block: 'start' })
                  }
                }}
              />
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
    <div className='bg-muted/40 flex min-w-0 flex-col gap-1.5 rounded-md px-1 py-2 text-center @md/health:px-3 @md/health:py-2.5 @md/health:text-left'>
      <div className='text-muted-foreground flex flex-1 items-center justify-center gap-1.5 text-[11px] font-medium @md/health:justify-start'>
        <IconBadge
          tone={props.tone}
          size='xs'
          className='@max-md/health:hidden'
        >
          <Icon />
        </IconBadge>
        <span className='wrap-anywhere'>{props.label}</span>
      </div>
      {props.loading ? (
        <Skeleton className='h-5 w-16 max-w-full @max-md/health:self-center' />
      ) : (
        <div
          className={cn(
            'font-mono text-xs font-semibold wrap-anywhere tabular-nums @md/health:text-sm',
            props.valueClassName
          )}
        >
          {props.value}
        </div>
      )}
    </div>
  )
}
