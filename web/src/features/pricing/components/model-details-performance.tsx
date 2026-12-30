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
import type { UseQueryResult } from '@tanstack/react-query'
import { AlertTriangle, HeartPulse, Timer } from 'lucide-react'
import { lazy, Suspense, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  staticDataTableClassNames as tableStyles,
} from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { GroupBadge } from '@/components/group-badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  formatLatency,
  formatThroughput,
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import type {
  PerformanceMetricsData,
  PerformanceSeriesPoint,
} from '@/features/performance-metrics/types'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import type { UptimeDayPoint } from '../lib/mock-stats'
import { UptimeSparkline } from './model-details-uptime-sparkline'

const LatencyTrendChart = lazy(() =>
  import('./model-details-charts').then((module) => ({
    default: module.LatencyTrendChart,
  }))
)
const UptimeTrendChart = lazy(() =>
  import('./model-details-charts').then((module) => ({
    default: module.UptimeTrendChart,
  }))
)

function StatCard(props: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: React.ReactNode
  hint?: string
  valueClassName?: string
}) {
  const Icon = props.icon
  return (
    <div className='bg-background flex flex-col gap-1 rounded-lg border p-3'>
      <span className='text-muted-foreground inline-flex items-center gap-1.5 text-xs font-medium tracking-wider uppercase'>
        <Icon className='size-3' />
        {props.label}
      </span>
      <span
        className={cn(
          'text-foreground font-mono text-lg font-semibold tabular-nums',
          props.valueClassName
        )}
      >
        {props.value}
      </span>
      {props.hint && (
        <span className='text-muted-foreground text-xs'>{props.hint}</span>
      )}
    </div>
  )
}

type PerformanceRow = {
  group: string
  avg_ttft_ms: number
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
}

function toUptimePct(value: number): number {
  if (!Number.isFinite(value)) return 0
  const clamped = Math.min(100, Math.max(0, value))
  return Math.round(clamped * 100) / 100
}

function toLatencySeries(series: PerformanceSeriesPoint[]) {
  return series
    .filter((point) => point.avg_ttft_ms > 0)
    .map((point) => ({
      timestamp: new Date(point.ts * 1000).toISOString(),
      group: 'latency',
      ttft_ms: point.avg_ttft_ms,
    }))
}

type SuccessSample = Pick<UptimeDayPoint, 'date' | 'uptime_pct'>
function toUptimeSeries(series: PerformanceSeriesPoint[]): SuccessSample[] {
  return series
    .filter((point) => Number.isFinite(point.success_rate))
    .map((point) => ({
      date: new Date(point.ts * 1000).toISOString(),
      uptime_pct: toUptimePct(point.success_rate),
    }))
}

export function ModelDetailsPerformance({
  metricsQuery,
}: {
  metricsQuery: UseQueryResult<PerformanceMetricsData>
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const groups = useMemo(
    () => metricsQuery.data?.data.groups ?? [],
    [metricsQuery.data]
  )
  const summary = metricsQuery.data?.data.summary
  const series = useMemo(
    () => metricsQuery.data?.data.series ?? [],
    [metricsQuery.data]
  )
  const performances = useMemo<PerformanceRow[]>(
    () =>
      groups.map((group) => ({
        group: group.group,
        avg_ttft_ms: group.avg_ttft_ms,
        avg_latency_ms: group.avg_latency_ms,
        success_rate: group.success_rate,
        avg_tps: group.avg_tps,
      })),
    [groups]
  )
  const latencySeries = useMemo(() => toLatencySeries(series), [series])
  const uptimeSeries = useMemo(() => toUptimeSeries(series), [series])
  const uptimeByGroup = useMemo<Record<string, SuccessSample[]>>(() => {
    const map: Record<string, SuccessSample[]> = {}
    for (const group of groups) {
      map[group.group] = toUptimeSeries(group.series ?? [])
    }
    return map
  }, [groups])

  if (metricsQuery.isPending) {
    return (
      <div
        aria-busy='true'
        role='status'
        aria-label={t('Loading performance metrics')}
        className='space-y-3'
      >
        <Skeleton className='h-20' />
        <Skeleton className='h-40' />
      </div>
    )
  }
  const refresh = () => void metricsQuery.refetch()
  if (!metricsQuery.data) {
    return (
      <ErrorState
        title={t('Failed to load performance metrics')}
        onRetry={refresh}
      />
    )
  }
  const controls = (
    <div className='flex flex-wrap items-center justify-end gap-2'>
      {metricsQuery.isError && (
        <p role='alert' className='text-warning me-auto text-sm'>
          {t('Refresh failed. Showing the last successful snapshot.')}
        </p>
      )}
      <span className='text-muted-foreground text-xs'>
        {t('Last updated')}{' '}
        {new Date(metricsQuery.dataUpdatedAt).toLocaleString(locale)}
      </span>
      <Button
        variant='outline'
        size='sm'
        onClick={refresh}
        disabled={metricsQuery.isFetching}
        aria-busy={metricsQuery.isFetching}
      >
        {metricsQuery.isError ? t('Retry') : t('Refresh')}
      </Button>
    </div>
  )
  if (!performances.length && !series.length && !summary) {
    return (
      <div className='space-y-2'>
        {controls}
        <p className='text-muted-foreground rounded-lg border p-6 text-center text-sm'>
          {t('Performance data is not yet available for this model.')}
        </p>
      </div>
    )
  }
  const avgTps = summary?.avg_tps ?? Number.NaN
  const avgTpsText = avgTps === 0 ? '0 t/s' : formatThroughput(avgTps)
  const avgLatency = summary?.avg_latency_ms ?? Number.NaN
  const avgLatencyText = avgLatency === 0 ? '0ms' : formatLatency(avgLatency)
  const successRate = summary?.success_rate ?? Number.NaN
  const samples = series.filter((point) => Number.isFinite(point.success_rate))
  const belowTarget = samples.filter((point) => point.success_rate < 100).length

  return (
    <div className='flex flex-col gap-4'>
      {controls}
      <div className='grid grid-cols-1 gap-2 sm:grid-cols-3'>
        <StatCard
          icon={Timer}
          label='TPS'
          value={
            Number.isFinite(avgTps)
              ? avgTpsText
              : t('No performance data available')
          }
          hint={t('Sustained tokens per second')}
        />
        <StatCard
          icon={Timer}
          label={t('Average latency')}
          value={
            Number.isFinite(avgLatency)
              ? avgLatencyText
              : t('No performance data available')
          }
        />
        <StatCard
          icon={HeartPulse}
          label={t('Success rate')}
          value={
            Number.isFinite(successRate)
              ? formatUptimePct(successRate)
              : t('No performance data available')
          }
          hint={
            samples.length
              ? t('Hourly samples below 100% success: {{count}}', {
                  count: belowTarget,
                })
              : t('No performance data available')
          }
          valueClassName={getSuccessRateTextClass(successRate)}
        />
      </div>

      <section>
        <SectionHeader
          icon={HeartPulse}
          title={t('Per-group performance')}
          description={t('Average latency, TTFT, TPS, and success rate')}
        />
        <StaticDataTable
          className='rounded-lg'
          tableClassName='text-sm'
          headerRowClassName={tableStyles.compactHeaderRow}
          data={performances}
          getRowKey={(perf) => perf.group}
          columns={[
            {
              id: 'group',
              header: t('Group'),
              className: tableStyles.compactHeaderCell,
              cellClassName: tableStyles.compactCell,
              cell: (perf) => <GroupBadge group={perf.group} size='sm' />,
            },
            {
              id: 'tps',
              header: 'TPS',
              className: tableStyles.compactHeaderCellRight,
              cellClassName: tableStyles.compactNumericCell,
              cell: (perf) => formatThroughput(perf.avg_tps),
            },
            {
              id: 'ttft',
              header: t('Average TTFT'),
              className: tableStyles.compactHeaderCellRight,
              cellClassName: tableStyles.compactNumericCell,
              cell: (perf) => formatLatency(perf.avg_ttft_ms),
            },
            {
              id: 'latency',
              header: t('Average latency'),
              className: tableStyles.compactHeaderCellRight,
              cellClassName: tableStyles.compactMutedNumericCell,
              cell: (perf) => formatLatency(perf.avg_latency_ms),
            },
            {
              id: 'success',
              header: t('Success rate'),
              className: cn(tableStyles.compactHeaderCell, 'min-w-[180px]'),
              cellClassName: tableStyles.compactCell,
              cell: (perf) => (
                <UptimeSparkline
                  size='sm'
                  series={uptimeByGroup[perf.group] ?? []}
                  overallSuccessRate={perf.success_rate}
                />
              ),
            },
          ]}
        />
      </section>

      <section>
        <SectionHeader
          icon={Timer}
          title={t('Latency trend (last 24h)')}
          description={t('Average TTFT')}
        />
        <Suspense fallback={<Skeleton className='h-64 sm:h-72' />}>
          <LatencyTrendChart series={latencySeries} />
        </Suspense>
      </section>

      <section>
        <SectionHeader
          icon={HeartPulse}
          title={t('Availability (last 24h)')}
          description={t(
            'Success rate excludes business rejections and includes the current partial hour.'
          )}
          accent={
            belowTarget > 0 ? (
              <span className='text-warning inline-flex items-center gap-1'>
                <AlertTriangle className='size-3.5' />
                {t('Below 100%')} · {belowTarget} / {samples.length}
              </span>
            ) : null
          }
        />
        <Suspense fallback={<Skeleton className='h-56 sm:h-64' />}>
          <UptimeTrendChart series={uptimeSeries} />
        </Suspense>
      </section>
    </div>
  )
}

function SectionHeader(props: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  description?: string
  accent?: React.ReactNode
}) {
  const Icon = props.icon
  return (
    <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
      <div className='flex min-w-0 items-center gap-2'>
        <Icon className='text-muted-foreground size-3.5 shrink-0' />
        <div className='min-w-0'>
          <div className='text-foreground text-sm font-semibold'>
            {props.title}
          </div>
          {props.description && (
            <p className='text-muted-foreground text-xs'>{props.description}</p>
          )}
        </div>
      </div>
      {props.accent && (
        <div className='shrink-0 text-xs font-medium'>{props.accent}</div>
      )}
    </div>
  )
}
