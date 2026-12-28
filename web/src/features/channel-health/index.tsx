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
import {
  Activity,
  CircleAlert,
  HeartPulse,
  RefreshCw,
  Search,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import {
  AuthenticatedLayout,
  PublicLayout,
  SectionPageLayout,
} from '@/components/layout'
import { PageTransition } from '@/components/page-transition'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { canRetryQuery } from '@/lib/query-client'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  fastMs,
  regularMs,
  responseStatus,
  segmentColors,
  segmentLabels,
  segmentStatus,
  slowMs,
  verySlowMs,
} from './latency'
import { type GroupMonitor, MonitorRow } from './monitor'

type Report = {
  as_of: number
  interval_minutes?: number
  groups: GroupMonitor[]
}

async function getGroupHealth() {
  const result = await api.get<{
    success: boolean
    message?: string
    data: Report
  }>('/api/group-health')
  return requireServerSuccess(result.data).data
}

function MonitorList({ report }: { report: Report }) {
  const { t, i18n } = useTranslation()
  const [search, setSearch] = useState('')
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const clock = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
    [locale]
  )
  const rows = report.groups
  if (!rows.length) {
    return (
      <EmptyState
        bordered
        className='max-sm:min-h-48'
        icon={HeartPulse}
        title={t('No public group monitors yet')}
      />
    )
  }
  const query = search.trim().toLowerCase()
  const filtered = rows.filter(
    (row) =>
      row.name.toLowerCase().includes(query) ||
      row.model.toLowerCase().includes(query)
  )
  const online = rows.filter((row) => row.status === 'up').length
  const failed = rows.some((row) => row.status === 'down')
  let summary = t('Waiting for fresh checks')
  let tone: IconBadgeTone = 'info'
  if (failed) {
    summary = t('Some groups are offline')
    tone = 'destructive'
  } else if (
    rows.some(
      (row) => row.status === 'up' && responseStatus(row.latency_ms) !== 'up'
    )
  ) {
    summary = t('Some groups are responding slowly')
    tone = 'warning'
  } else if (online === rows.length) {
    summary = t('All systems operational')
    tone = 'success'
  } else if (rows.every((row) => row.status === 'paused')) {
    summary = t('Monitoring paused')
    tone = 'neutral'
  }
  const labels = segmentLabels(t)
  const [fast, regular, slow, verySlow] = [
    fastMs,
    regularMs,
    slowMs,
    verySlowMs,
  ].map((ms) => t('{{value}}s', { value: formatNumber(ms / 1000, locale) }))
  const latencyLegend = [
    [`≤${fast}`, segmentColors.fast],
    [`>${fast}–≤${regular}`, segmentColors.regular],
    [`>${regular}–≤${slow}`, segmentColors.up],
    [`>${slow}–≤${verySlow}`, segmentColors.slow],
    [`>${verySlow}`, segmentColors.verySlow],
  ]
  const statusLegend = [
    [labels.partial, segmentColors.partial],
    [labels.down, segmentColors.down],
    [labels.missing, segmentColors.missing],
  ]
  if (
    filtered.some((row) =>
      row.history.some((item) => segmentStatus(item) === 'untimed')
    )
  ) {
    statusLegend.push([t('No latency data available'), segmentColors.untimed])
  }
  const legends = [
    { title: t('Peak latency'), items: latencyLegend },
    { title: t('Status'), items: statusLegend },
  ]
  return (
    <Card
      className='@container/monitors w-full min-w-0 gap-0 py-0'
      data-card-hover='false'
    >
      <div className='bg-muted/20 flex flex-wrap items-center justify-between gap-4 border-b px-4 py-4 @xl/monitors:px-6'>
        <div className='flex min-w-0 items-center gap-3'>
          <IconBadge size='lg' tone={tone}>
            {failed ? <CircleAlert /> : <Activity />}
          </IconBadge>
          <div className='min-w-0 wrap-anywhere'>
            <p className='font-semibold'>{summary}</p>
            <p className='text-muted-foreground mt-0.5 text-xs tabular-nums'>
              {t('{{online}} of {{total}} groups online', {
                online: formatNumber(online, locale),
                total: formatNumber(rows.length, locale),
              })}
            </p>
          </div>
        </div>
        <div className='relative w-full @xl/monitors:w-64'>
          <Search
            className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2'
            aria-hidden
          />
          <Input
            type='search'
            className='bg-background pl-9'
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
            aria-label={t('Search groups or models')}
            placeholder={t('Search groups or models')}
          />
        </div>
      </div>
      {filtered.length ? (
        <ul className='divide-y'>
          {filtered.map((monitor, index) => (
            <MonitorRow
              key={JSON.stringify([monitor.name, monitor.model, index])}
              monitor={monitor}
              asOf={report.as_of}
              clock={clock}
              locale={locale}
              labels={labels}
            />
          ))}
        </ul>
      ) : (
        <EmptyState
          title={t('No matching groups')}
          icon={Search}
          action={
            <Button variant='outline' onClick={() => setSearch('')}>
              {t('Clear search')}
            </Button>
          }
        />
      )}
      <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t px-4 py-4 text-xs tabular-nums @xl/monitors:px-6'>
        {legends.map(({ title, items }) => (
          <div
            key={title}
            className='flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2'
          >
            <span className='text-foreground font-medium'>{title}</span>
            {items.map(([label, color]) => (
              <span
                key={label}
                className='flex min-w-0 items-center gap-1.5 wrap-anywhere'
              >
                <span
                  className={cn('size-2.5 shrink-0 rounded-[3px]', color)}
                  aria-hidden
                />
                {label}
              </span>
            ))}
          </div>
        ))}
        <span>{t('Each segment represents 30 minutes.')}</span>
      </div>
    </Card>
  )
}

export function ChannelHealth() {
  const signedIn = useAuthStore((state) => !!state.auth.user)
  if (signedIn) {
    return (
      <AuthenticatedLayout>
        <GroupHealthReport />
      </AuthenticatedLayout>
    )
  }

  return (
    <PublicLayout showMainContainer={false}>
      <main className='public-page-frame pt-20 lg:pt-24'>
        <GroupHealthReport publicPage />
      </main>
    </PublicLayout>
  )
}

function GroupHealthReport({ publicPage }: { publicPage?: boolean }) {
  const { t, i18n } = useTranslation()
  const health = useQuery({
    queryKey: ['group-health'],
    queryFn: getGroupHealth,
    refetchInterval: 60_000,
    staleTime: 15_000,
    retry: (failureCount, error) => failureCount < 1 && canRetryQuery(error),
    meta: { errorToast: false, errorRedirect: false },
  })
  const report = health.data
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <PageTransition className='flex min-h-0 w-full min-w-0 flex-1 flex-col'>
      <SectionPageLayout scrollWholePage flushOnDesktop={publicPage}>
        <SectionPageLayout.Title>{t('Group status')}</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button
            variant='outline'
            className='max-sm:size-11'
            disabled={health.isFetching}
            onClick={() => void health.refetch()}
          >
            <RefreshCw
              data-icon='inline-start'
              className={cn(health.isFetching && 'animate-spin')}
              aria-hidden
            />
            <span className='max-sm:sr-only'>{t('Refresh')}</span>
          </Button>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className='flex min-w-0 flex-col gap-4 pt-3'>
            <div className='text-muted-foreground flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2'>
              <p className='min-w-0 flex-[1_1_32rem] text-sm leading-relaxed wrap-anywhere'>
                {t(
                  'Every {{minutes}} min, groups with no traffic during that interval send a check through an available channel. Each request counts once per group, including retries. Image models use real traffic only. Periods without data are excluded.',
                  {
                    minutes: formatNumber(
                      report?.interval_minutes ?? 5,
                      locale
                    ),
                  }
                )}
              </p>
              {report && (
                <span className='text-xs tabular-nums'>
                  {t('Last updated')}{' '}
                  <span className='whitespace-nowrap'>
                    {new Date(report.as_of * 1000).toLocaleString(locale, {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </span>
              )}
            </div>
            {health.isLoading && (
              <Skeleton className='h-72 w-full rounded-md' />
            )}
            {health.isError && !report && (
              <ErrorState
                title={t('Unable to load group status')}
                onRetry={() => void health.refetch()}
              />
            )}
            {health.isError && report && (
              <p role='alert' className='text-warning text-sm'>
                {t('Refresh failed. Showing the last successful snapshot.')}
              </p>
            )}
            {report && <MonitorList report={report} />}
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>
    </PageTransition>
  )
}
