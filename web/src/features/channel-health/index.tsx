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
import { useCallback, useMemo, useState } from 'react'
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
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { suggestedGroupProvider } from '@/features/pricing/lib/group-categories'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { resolveModelProvider } from '@/lib/model-provider'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { groupHealthQueryOptions, type Report } from './api'
import { responseStatus, segmentColors, segmentLabels, slowMs } from './latency'
import { MonitorRow, type GroupMonitor } from './monitor'

function monitorProvider(monitor: GroupMonitor): string {
  // Public reports expose the check model and display name, not vendor IDs.
  for (const value of [monitor.model, monitor.name]) {
    const provider = resolveModelProvider(value)
    if (provider?.name === 'OpenAI') return 'GPT'
    if (provider?.name === 'Zhipu') return 'GLM'
    if (provider) return provider.label ?? provider.name
    const alias = suggestedGroupProvider(value)
    if (alias) return alias
  }
  return 'Other'
}

function MonitorList({ report: live }: { report: Report }) {
  const [snapshot, setSnapshot] = useState<Report | null>(null)
  const report = snapshot ?? live
  const onInspect = useCallback(
    (inspect: boolean) =>
      setSnapshot((current) => (inspect ? (current ?? live) : null)),
    [live]
  )
  const [statusFilter, setStatusFilter] = useState('all')
  const [provider, setProvider] = useState('all')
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
  const labels = useMemo(() => segmentLabels(t), [t])
  const { rows, byProvider, counts } = useMemo(() => {
    const counts = {
      paused: 0,
      up: 0,
      down: 0,
      stale: 0,
      pending: 0,
      delayed: 0,
    }
    // Only identical monitors need a tie-breaker. Inserting a different
    // monitor ahead of a row must not remount its slider or move focus.
    const occurrences = new Map<string, number>()
    const rows = report.groups.map((monitor) => {
      const identity = JSON.stringify([monitor.name, monitor.model])
      const occurrence = occurrences.get(identity) ?? 0
      occurrences.set(identity, occurrence + 1)
      counts[monitor.status]++
      const slow =
        monitor.status === 'up' && responseStatus(monitor.latency_ms) !== 'up'
      if (slow) counts.delayed++
      return {
        monitor,
        key: `${identity}:${occurrence}`,
        name: monitor.name.toLowerCase(),
        model: monitor.model.toLowerCase(),
        slow,
        issue: monitor.status === 'down' || monitor.status === 'stale' || slow,
      }
    })
    const byProvider = new Map<string, typeof rows>()
    for (const row of rows) {
      const name = monitorProvider(row.monitor)
      const matches = byProvider.get(name)
      if (matches) matches.push(row)
      else byProvider.set(name, [row])
    }
    return { rows, byProvider, counts }
  }, [report.groups])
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
  const hasFilters = provider !== 'all' || statusFilter !== 'all' || !!query
  const providerNames = [...byProvider.keys()]
  // Keep a selected provider visible if a refresh removes its last monitor.
  if (provider !== 'all' && !byProvider.has(provider)) {
    providerNames.push(provider)
  }
  providerNames.sort((a, b) => {
    if (a === b) return 0
    if (a === 'Other') return 1
    if (b === 'Other') return -1
    return a.localeCompare(b, locale)
  })
  const providerRows =
    provider === 'all' ? rows : (byProvider.get(provider) ?? [])
  const filtered = providerRows.filter((row) => {
    if (query && !row.name.includes(query) && !row.model.includes(query)) {
      return false
    }
    if (statusFilter === 'issues') return row.issue
    if (statusFilter === 'slow') return row.slow
    return statusFilter === 'all' || row.monitor.status === statusFilter
  })
  const reset = () => {
    setStatusFilter('all')
    setProvider('all')
    setSearch('')
    setSnapshot(null)
  }
  const { paused, up: online, down: failed, stale, delayed, pending } = counts
  let summary = t('Waiting for fresh checks')
  let tone: IconBadgeTone = 'neutral'
  if (failed) {
    summary = t('Some groups are offline')
    tone = 'destructive'
  } else if (delayed) {
    summary = t('Some groups are responding slowly')
    tone = 'warning'
  } else if (stale) {
    summary = [t('No recent checks'), formatNumber(stale, locale)].join(' · ')
  } else if (rows.length === paused) {
    summary = t('Monitoring paused')
  } else if (online === rows.length - paused) {
    summary = paused
      ? [
          t('Online'),
          t('Monitoring paused'),
          formatNumber(paused, locale),
        ].join(' · ')
      : t('All systems operational')
    tone = 'success'
  }
  const threshold = t('{{value}}s', {
    value: formatNumber(slowMs / 1000, locale),
  })
  const legend = [
    [`${labels.up} (≤${threshold})`, segmentColors.up],
    [`${labels.slow} (>${threshold}) / ${labels.partial}`, segmentColors.slow],
    [labels.down, segmentColors.down],
    [labels.missing, segmentColors.missing],
  ]
  return (
    <Card
      className='group-health-colors @container/monitors w-full min-w-0 gap-0 py-0'
      data-card-hover='false'
    >
      <div className='bg-muted/20 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 sm:gap-4 sm:py-4 @xl/monitors:px-6'>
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
      <div className='flex flex-wrap items-center gap-2 border-b px-4 py-2 @xl/monitors:px-6'>
        <div
          role='group'
          aria-label={t('Filters')}
          className='flex w-full min-w-0 flex-wrap gap-2 @xl/monitors:w-auto'
        >
          <NativeSelect
            className='max-w-full min-w-0 flex-auto'
            aria-label={t('Status')}
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.currentTarget.value)}
          >
            <NativeSelectOption value='all'>
              {t('All')} · {formatNumber(rows.length, locale)}
            </NativeSelectOption>
            {[
              ['issues', t('Needs attention'), failed + stale + delayed],
              ['down', labels.down, failed],
              ['slow', labels.slow, delayed],
              ['stale', t('No recent checks'), stale],
              ['paused', t('Monitoring paused'), paused],
              ['pending', t('Awaiting first check'), pending],
            ].map(([value, label, n]) => (
              <NativeSelectOption value={value} key={value}>
                {label} · {formatNumber(Number(n), locale)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <NativeSelect
            className='max-w-full min-w-0 flex-auto'
            aria-label={t('Provider')}
            value={provider}
            onChange={(event) => setProvider(event.currentTarget.value)}
          >
            <NativeSelectOption value='all'>
              {t('All Vendors')} · {formatNumber(rows.length, locale)}
            </NativeSelectOption>
            {providerNames.map((name) => (
              <NativeSelectOption key={name} value={name}>
                {name === 'Other' ? t('Other') : name} ·{' '}
                {formatNumber(byProvider.get(name)?.length ?? 0, locale)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        {hasFilters && (
          <Button variant='ghost' size='sm' onClick={reset}>
            {t('Reset')}
          </Button>
        )}
        <small className='text-muted-foreground text-xs'>
          {t('Monitoring {{count}} groups', { count: rows.length - paused })}
        </small>
        {hasFilters && (
          <span role='status' className='text-sm'>
            {t('{{total}} matching groups · {{issues}} need attention', {
              total: formatNumber(filtered.length, locale),
              issues: formatNumber(
                filtered.filter((row) => row.issue).length,
                locale
              ),
            })}
          </span>
        )}
        {snapshot && live !== snapshot && (
          <Button size='sm' variant='outline' onClick={() => setSnapshot(null)}>
            {t('New data available')}
          </Button>
        )}
      </div>
      {filtered.length ? (
        <ul className='divide-y'>
          {filtered.map(({ monitor, key }) => (
            <MonitorRow
              key={key}
              onInspect={onInspect}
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
            <Button variant='outline' onClick={reset}>
              {t('Clear search')}
            </Button>
          }
        />
      )}
      <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t px-4 py-4 text-xs tabular-nums @xl/monitors:px-6'>
        <div className='flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2'>
          <span className='text-foreground font-medium'>
            {t('Peak latency')}
          </span>
          {legend.map(([label, color]) => (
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
        <span>{t('Availability takes priority over latency.')}</span>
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
  const health = useQuery(groupHealthQueryOptions)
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
          <div className='flex min-w-0 flex-col gap-2 pt-2 sm:gap-4 sm:pt-3'>
            {report && (
              <span className='text-muted-foreground text-xs tabular-nums sm:self-end'>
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
