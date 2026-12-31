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
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useState, useCallback, useMemo, lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { FadeIn } from '@/components/page-transition'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { UsagePrivacyToggle } from '@/components/usage-privacy-toggle'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'
import { computeTimeRange, getRollingDateRange } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import { useUsagePrivacy } from '@/stores/usage-privacy-store'

import {
  getFlowQuotaDates,
  getUserQuotaDataByUsers,
  getUserQuotaDates,
} from './api'
import { ModelsChartPreferences } from './components/models/models-chart-preferences'
import { ModelsFilter } from './components/models/models-filter-dialog'
import { OverviewDashboard } from './components/overview/overview-dashboard'
import {
  buildDefaultDashboardFilters,
  buildQueryParams,
  getDefaultDays,
  getSavedChartPreferences,
  saveChartPreferences,
} from './lib/filters'
import { requireSuccessfulFlowRows } from './lib/flow-selection'
import {
  type DashboardSectionId,
  DASHBOARD_DEFAULT_SECTION,
  DASHBOARD_SECTION_IDS,
} from './section-registry'
import type {
  DashboardChartPreferences,
  DashboardFilters,
  FlowQuotaDataItem,
  FlowRole,
  QuotaDataItem,
  UserChartsFilters,
} from './types'

const route = getRouteApi('/_authenticated/dashboard/$section')

const LOG_STAT_CARD_FALLBACK_KEYS = [
  'count',
  'quota',
  'tokens',
  'cache-read',
  'cache-creation',
  'average-rpm',
  'average-tpm',
] as const
const PERFORMANCE_METRIC_FALLBACK_KEYS = [
  'success-rate',
  'average-latency',
  'throughput',
] as const
const PERFORMANCE_MODEL_FALLBACK_KEYS = [
  'primary-model',
  'secondary-model',
] as const

const LazyLogStatCards = lazy(() =>
  import('./components/models/log-stat-cards').then((m) => ({
    default: m.LogStatCards,
  }))
)

const LazyModelCharts = lazy(() =>
  import('./components/models/model-charts').then((m) => ({
    default: m.ModelCharts,
  }))
)

const LazyPerformanceOverview = lazy(() =>
  import('./components/models/performance-overview').then((m) => ({
    default: m.PerformanceOverview,
  }))
)

const LazyUserCharts = lazy(() =>
  import('./components/users/user-charts').then((m) => ({
    default: m.UserCharts,
  }))
)

const LazyFlowCharts = lazy(() =>
  import('./components/flow/flow-charts').then((m) => ({
    default: m.FlowCharts,
  }))
)

function LogStatCardsFallback() {
  return (
    <div className='overflow-hidden rounded-md border p-2 sm:p-3'>
      <div className='divide-border/60 grid min-w-0 grid-cols-2 divide-x sm:grid-cols-3 lg:grid-cols-7'>
        {LOG_STAT_CARD_FALLBACK_KEYS.map((key, index) => (
          <div
            key={key}
            className={cn(
              'min-w-0 px-3 py-3 sm:px-4 sm:py-4 xl:px-5',
              index === LOG_STAT_CARD_FALLBACK_KEYS.length - 1 &&
                'col-span-2 sm:col-span-1'
            )}
          >
            <div className='flex items-center gap-1.5 sm:gap-2'>
              <Skeleton className='size-4 rounded-sm sm:size-7 sm:rounded-md' />
              <Skeleton className='h-4 w-16' />
            </div>
            <Skeleton className='mt-1 h-5 w-16 sm:mt-2 sm:h-7 sm:w-20' />
            <Skeleton className='mt-1 hidden h-3.5 w-28 md:block' />
          </div>
        ))}
      </div>
      <div className='border-t px-3 py-2'>
        <Skeleton className='h-4 w-full max-w-md' />
      </div>
    </div>
  )
}

function ModelChartsFallback() {
  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex items-center justify-between border-b px-4 py-3 sm:px-5'>
        <Skeleton className='h-5 w-32' />
        <Skeleton className='h-8 w-72' />
      </div>
      <div className='h-96 p-2'>
        <Skeleton className='h-full w-full' />
      </div>
    </div>
  )
}

function PerformanceOverviewFallback() {
  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-5'>
        <div className='flex items-center gap-2'>
          <Skeleton className='h-4 w-24' />
        </div>
        {PERFORMANCE_METRIC_FALLBACK_KEYS.map((key) => (
          <div key={key} className='flex items-center gap-1.5'>
            <Skeleton className='h-3 w-14' />
            <Skeleton className='h-4 w-16' />
          </div>
        ))}
        <div className='ml-auto flex items-center gap-2'>
          {PERFORMANCE_MODEL_FALLBACK_KEYS.map((key) => (
            <Skeleton key={key} className='h-5 w-28 rounded-md' />
          ))}
        </div>
      </div>
    </div>
  )
}

const SECTION_META: Record<DashboardSectionId, { titleKey: string }> = {
  overview: {
    titleKey: 'Overview',
  },
  models: {
    titleKey: 'Model Call Analytics',
  },
  flow: {
    titleKey: 'Flow',
  },
  users: {
    titleKey: 'User Analytics',
  },
}

const EMPTY_ROWS: QuotaDataItem[] = []
const EMPTY_FLOW_ROWS: FlowQuotaDataItem[] = []

// Start the selected tab's request outside the lazy chart boundary so chart
// code and data can download concurrently, even on the first visit.
function useAnalyticsParams(filters?: DashboardFilters) {
  return useMemo(() => {
    const range = computeTimeRange(
      getDefaultDays(filters?.time_granularity),
      filters?.start_timestamp,
      filters?.end_timestamp
    )
    return buildQueryParams(range, filters)
  }, [filters])
}

export function FlowAnalytics(props: {
  filters?: DashboardFilters
  sensitiveVisible?: boolean
}) {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const role = useAuthStore((state) => state.auth.user?.role ?? ROLE.GUEST)
  let flowRole: FlowRole = 'user'
  if (role >= ROLE.SUPER_ADMIN) flowRole = 'root'
  else if (role >= ROLE.ADMIN) flowRole = 'admin'
  const params = useAnalyticsParams(props.filters)
  const query = useQuery({
    queryKey: ['dashboard', 'flow', params, flowRole, userId],
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        await getFlowQuotaDates(params, flowRole !== 'user', signal)
      ),
    select: (res) =>
      requireSuccessfulFlowRows(res, t('Please try again later.')),
    staleTime: 60_000,
  })

  return (
    <Suspense fallback={<ModelChartsFallback />}>
      <LazyFlowCharts
        flowRole={flowRole}
        flowRows={query.data ?? EMPTY_FLOW_ROWS}
        isLoading={query.isLoading}
        flowError={query.error}
        sensitiveVisible={props.sensitiveVisible}
      />
    </Suspense>
  )
}

function UserAnalytics(props: {
  filters: UserChartsFilters
  onFiltersChange: (filters: UserChartsFilters) => void
}) {
  const userId = useAuthStore((state) => state.auth.user?.id)
  const role = useAuthStore((state) => state.auth.user?.role)
  const days = props.filters.selectedRange
  const query = useQuery({
    queryKey: ['dashboard', 'user-quota', userId, role, days],
    queryFn: async ({ signal }) => {
      // Anchor the rolling window to each fetch, not each mount.
      const { start, end } = getRollingDateRange(days)
      const range = {
        start_timestamp: Math.floor(start.getTime() / 1000),
        end_timestamp: Math.floor(end.getTime() / 1000),
      }
      return (
        requireServerSuccess(await getUserQuotaDataByUsers(range, signal))
          .data ?? EMPTY_ROWS
      )
    },
    staleTime: 60_000,
  })
  return (
    <Suspense fallback={<ModelChartsFallback />}>
      <LazyUserCharts
        filters={props.filters}
        onFiltersChange={props.onFiltersChange}
        userData={query.data ?? EMPTY_ROWS}
        isLoading={query.isLoading}
      />
    </Suspense>
  )
}

function ModelAnalytics(props: {
  filters: DashboardFilters
  preferences: DashboardChartPreferences
  isAdmin: boolean
}) {
  const userId = useAuthStore((state) => state.auth.user?.id)
  const params = useAnalyticsParams(props.filters)
  const {
    data = EMPTY_ROWS,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['dashboard', 'model-quota', userId, props.isAdmin, params],
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        await getUserQuotaDates(params, props.isAdmin, signal)
      ).data ?? EMPTY_ROWS,
    // Keep filters across tabs, but release raw rows when leaving Models.
    gcTime: 0,
    retry: false,
    meta: { errorToast: false, errorRedirect: false },
  })

  return (
    <>
      <FadeIn>
        <Suspense fallback={<LogStatCardsFallback />}>
          <LazyLogStatCards
            rows={data}
            loading={isLoading}
            error={isError}
            timeRangeMinutes={
              (params.end_timestamp - params.start_timestamp) / 60
            }
          />
        </Suspense>
      </FadeIn>
      {props.isAdmin && (
        <FadeIn delay={0.05}>
          <Suspense fallback={<PerformanceOverviewFallback />}>
            <LazyPerformanceOverview />
          </Suspense>
        </FadeIn>
      )}
      <Suspense
        fallback={
          <>
            <ModelChartsFallback />
            <ModelChartsFallback />
          </>
        }
      >
        <LazyModelCharts
          data={data}
          loading={isLoading}
          defaultChartType={props.preferences.consumptionDistributionChart}
          defaultChartTab={props.preferences.modelAnalyticsChart}
          timeGranularity={props.filters.time_granularity}
        />
      </Suspense>
    </>
  )
}

export function Dashboard() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const params = route.useParams()
  const userRole = useAuthStore((state) => state.auth.user?.role)
  const accountReady = useAuthStore((state) => state.auth.user?.id != null)
  const activeSection = (params.section ??
    DASHBOARD_DEFAULT_SECTION) as DashboardSectionId

  const [chartPreferences, setChartPreferences] =
    useState<DashboardChartPreferences>(() => getSavedChartPreferences())
  const [modelFilters, setModelFilters] = useState<DashboardFilters>(() =>
    buildDefaultDashboardFilters(chartPreferences)
  )
  const [userChartsFilters, setUserChartsFilters] = useState<UserChartsFilters>(
    () => {
      const granularity = chartPreferences.defaultTimeGranularity
      return {
        timeGranularity: granularity,
        selectedRange: getDefaultDays(granularity),
        topUserLimit: 10,
      }
    }
  )
  const flowSensitiveVisible = useUsagePrivacy(
    (state) => state.sensitiveVisible
  )

  const handleFilterChange = useCallback((filters: DashboardFilters) => {
    setModelFilters(filters)
  }, [])

  const handleResetFilters = useCallback(() => {
    setModelFilters(buildDefaultDashboardFilters(chartPreferences))
  }, [chartPreferences])

  const handleChartPreferencesChange = useCallback(
    (preferences: DashboardChartPreferences) => {
      setChartPreferences(preferences)
      setModelFilters(buildDefaultDashboardFilters(preferences))
      saveChartPreferences(preferences)
    },
    []
  )

  const meta = SECTION_META[activeSection] ?? SECTION_META.overview
  const isAdmin = Boolean(userRole && userRole >= ROLE.ADMIN)
  const visibleSections = useMemo(
    () =>
      DASHBOARD_SECTION_IDS.filter(
        (section) => section !== 'overview' && (section !== 'users' || isAdmin)
      ),
    [isAdmin]
  )
  const handleSectionChange = useCallback(
    (section: string) => {
      void navigate({
        to: '/dashboard/$section',
        params: { section: section as DashboardSectionId },
      })
    },
    [navigate]
  )
  const showSectionTabs =
    activeSection !== 'overview' && visibleSections.length > 1
  const modelActions =
    activeSection === 'models' ? (
      <>
        <ModelsChartPreferences
          preferences={chartPreferences}
          onPreferencesChange={handleChartPreferencesChange}
        />
        <ModelsFilter
          preferences={chartPreferences}
          currentFilters={modelFilters}
          onFilterChange={handleFilterChange}
          onReset={handleResetFilters}
        />
      </>
    ) : null
  const flowActions =
    activeSection === 'flow' ? (
      <>
        <UsagePrivacyToggle />
        <ModelsFilter
          preferences={chartPreferences}
          currentFilters={modelFilters}
          onFilterChange={handleFilterChange}
          onReset={handleResetFilters}
          titleKey='Flow Filters'
          descriptionKey='Filter the traffic flow view by time range and user.'
        />
      </>
    ) : null
  const sectionActions = modelActions ?? flowActions

  if (activeSection === 'overview') {
    return <OverviewDashboard />
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t(meta.titleKey)}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='min-w-0 space-y-5 sm:space-y-6'>
          <div className='bg-card border-border/70 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 rounded-xl border p-1.5 sm:flex sm:flex-wrap sm:justify-between sm:gap-3 sm:p-4'>
            {showSectionTabs ? (
              <Tabs
                className='min-w-0'
                value={activeSection}
                onValueChange={handleSectionChange}
              >
                <TabsList className='max-sm:no-scrollbar max-w-full justify-start group-data-horizontal/tabs:h-auto max-sm:overflow-x-auto sm:flex-wrap'>
                  {visibleSections.map((section) => (
                    <TabsTrigger
                      key={section}
                      value={section}
                      className='max-sm:h-9 max-sm:flex-none max-sm:px-1'
                    >
                      {t(SECTION_META[section].titleKey)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            ) : (
              <div />
            )}
            {sectionActions != null && (
              <div className='flex shrink-0 items-center gap-1 sm:gap-2'>
                {sectionActions}
              </div>
            )}
          </div>
          {/* Resolve the account before mounting either a chart or its query. */}
          {!accountReady && <ModelChartsFallback />}
          {accountReady && activeSection === 'models' && (
            <ModelAnalytics
              filters={modelFilters}
              preferences={chartPreferences}
              isAdmin={isAdmin}
            />
          )}
          {accountReady && activeSection === 'users' && isAdmin && (
            <FadeIn>
              <UserAnalytics
                filters={userChartsFilters}
                onFiltersChange={setUserChartsFilters}
              />
            </FadeIn>
          )}
          {accountReady && activeSection === 'flow' && (
            <FadeIn>
              <FlowAnalytics
                filters={modelFilters}
                sensitiveVisible={flowSensitiveVisible}
              />
            </FadeIn>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
