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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Fragment,
  lazy,
  Suspense,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useUptimeStatus } from '@/features/dashboard/hooks/use-uptime-status'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { orderCatalogModels } from '@/features/pricing/lib/model-order'
import type { PricingData, PricingModel } from '@/features/pricing/types'
import { useSidebarConfig } from '@/hooks/use-sidebar-config'
import {
  hasPermission,
  ADMIN_PERMISSION_RESOURCES,
  ADMIN_PERMISSION_ACTIONS,
} from '@/lib/admin-permissions'
import { parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'
import { ROLE } from '@/lib/roles'
import { statusQueryOptions } from '@/lib/status-query'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getHomeAccess } from '../lib/home-access'
import { homeExamples } from '../lib/home-examples'
import {
  defaultHomeLayout,
  localizedHomeLayout,
  type HomeLayout,
  type HomeSection,
} from '../lib/home-layout'
import { CTA } from './sections/cta'
import { Features } from './sections/features'
import { Hero } from './sections/hero'
import { HowItWorks, type HomeGuideStep } from './sections/how-it-works'
import { Stats } from './sections/stats'
import { Updates } from './sections/updates'

const RecommendedModels = lazy(() =>
  import('./sections/recommended-models').then((m) => ({
    default: m.RecommendedModels,
  }))
)
const HeroTerminalDemo = lazy(() =>
  import('./hero-terminal-demo').then((m) => ({ default: m.HeroTerminalDemo }))
)

const previewModels: PricingModel[] = [
  {
    id: 1,
    model_name: 'MODEL_ID',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 2,
    enable_groups: ['default'],
    supported_endpoint_types: ['openai'],
  },
]
const homeNavigation = [
  {
    title: '',
    items: [
      '/dashboard',
      '/channels',
      '/keys',
      '/usage-logs',
      '/playground',
    ].map((url) => ({ title: url, url })),
  },
]

export function DefaultHome(props: {
  authenticated: boolean
  layout?: HomeLayout
  preview?: boolean
  previewLanguage?: string
}) {
  const { t, i18n } = useTranslation()
  const [selected, setSelected] = useState('')
  const [dismissed, setDismissed] = useState<number>()
  const user = useAuthStore((state) => state.auth.user)
  const client = useQueryClient()
  const layout = localizedHomeLayout(
    props.layout ?? defaultHomeLayout,
    props.previewLanguage ?? i18n.resolvedLanguage ?? i18n.language
  )
  const visible = layout.sections.filter(
    (section) => !layout.hidden.includes(section)
  )
  const needsCatalog =
    visible.includes('stats') ||
    visible.includes('models') ||
    visible.includes('examples')
  // Only a live status result can grant access, never the persisted placeholder.
  const { data, isError } = useQuery(statusQueryOptions)
  const status = isError ? null : (data ?? null)
  const access = getHomeAccess(status, props.authenticated)
  const modules = parseHeaderNavModulesFromStatus(status)
  const sidebar = useSidebarConfig(homeNavigation)
  const consoleEnabled = Boolean(
    status && modules.console && props.authenticated
  )
  const links = new Set(
    consoleEnabled
      ? sidebar.flatMap((group) => group.items.map((item) => item.url))
      : []
  )
  if (access.primary === '/dashboard' && !links.has('/dashboard')) {
    access.primary = null
  }
  const steps: HomeGuideStep[] = []
  const adminSteps: HomeGuideStep[] = []
  if (access.pricing) steps.push({ label: t('Search models'), to: '/pricing' })
  if (props.authenticated) {
    if (links.has('/keys')) steps.push({ label: t('API Keys'), to: '/keys' })
    if (links.has('/playground')) {
      steps.push({ label: t('Playground'), to: '/playground' })
    }
  } else if (access.pricing) {
    steps.push({ label: t('Compare models'), to: '/pricing' })
  }
  if (!props.authenticated && access.primary) {
    steps.push({
      label:
        access.primary === '/sign-up' ? t('Sign up') : t('Continue to sign in'),
      to: access.primary,
    })
  }
  if (access.docs) steps.push({ label: t('Documentation'), href: access.docs })
  if (visible.includes('examples')) {
    steps.push({ label: t('Connect'), href: '#home-code-samples' })
  }
  if (visible.includes('stats') && status) {
    steps.push({ label: t('Base URL'), href: '#home-api' })
  }
  if (
    !props.preview &&
    user &&
    user.role >= ROLE.ADMIN &&
    links.has('/channels') &&
    hasPermission(
      user,
      ADMIN_PERMISSION_RESOURCES.CHANNEL,
      ADMIN_PERMISSION_ACTIONS.READ
    )
  ) {
    adminSteps.push({ label: t('Channels'), to: '/channels' })
    if (modules.groupHealth) {
      adminSteps.push({ label: t('Group status'), to: '/channel-health' })
    }
    if (links.has('/usage-logs')) {
      adminSteps.push({ label: t('Usage Logs'), to: '/usage-logs' })
    }
  }
  const {
    isLoading,
    error,
    refetch,
    hasCatalog,
    models,
    modelOrder,
    endpointMap,
    priceRate,
    usdExchangeRate,
  } = usePricingData(access.pricing && needsCatalog && !props.preview, {
    inlineErrors: true,
  })
  const previewCatalog =
    props.preview && access.pricing
      ? client.getQueryData<PricingData>(['pricing'])
      : undefined
  const ordered = useMemo(() => {
    if (props.preview && access.pricing) {
      return previewCatalog?.data?.length === 0 ? [] : previewModels
    }
    return hasCatalog ? orderCatalogModels(models, modelOrder?.recommended) : []
  }, [
    hasCatalog,
    models,
    modelOrder,
    previewCatalog,
    props.preview,
    access.pricing,
  ])
  const vendors = useMemo(
    () =>
      new Set(
        ordered.flatMap((model) => (model.vendor_id ? [model.vendor_id] : []))
      ).size,
    [ordered]
  )
  const enabled =
    status?.uptime_kuma_enabled === true &&
    (visible.includes('stats') || visible.includes('updates'))
  const uptime = useUptimeStatus(enabled)
  const monitors =
    enabled && !uptime.error
      ? (uptime.data?.flatMap((group) => group.monitors ?? []) ?? [])
      : []
  const fallback = <Skeleton className='my-6 h-72 w-full' />
  // Pair adjacent instructions and samples without overriding a saved order.
  const guided = visible.some(
    (section, index) => section === 'steps' && visible[index + 1] === 'examples'
  )
  const supportedExamples = useMemo(
    () => homeExamples(ordered, endpointMap),
    [ordered, endpointMap]
  )
  const availableExamples = useMemo(
    () => new Set(supportedExamples.map((example) => example.model_name)),
    [supportedExamples]
  )
  const examples = isLoading ? (
    fallback
  ) : (
    <Suspense fallback={fallback}>
      <HeroTerminalDemo
        models={ordered}
        endpointMap={endpointMap}
        embedded={guided}
        selected={selected}
        onSelect={setSelected}
      />
    </Suspense>
  )

  const recent =
    user &&
    props.authenticated &&
    access.pricing &&
    !modules.pricing.requireAuth
      ? client.getQueryData<string>(['recent-public-model', user.id])
      : undefined
  const showRecent =
    recent && ordered.some((model) => model.model_name === recent)
  const shortcuts = user &&
    !props.preview &&
    user.id !== dismissed &&
    recent &&
    showRecent && (
      <div className='my-2 flex min-w-0 items-center gap-1 max-lg:px-2'>
        <Button
          className='min-h-11 min-w-0'
          variant='secondary'
          render={
            <Link
              to='/pricing/$modelId'
              params={{ modelId: recent }}
              state={{ fromModelCatalogLink: true }}
            />
          }
        >
          <span className='truncate'>{recent}</span>
        </Button>
        {links.has('/playground') && (
          <Button
            className='min-h-11'
            variant='ghost'
            render={<Link to='/playground' />}
          >
            {t('Playground')}
          </Button>
        )}
        {links.has('/usage-logs') && (
          <Button
            className={cn(
              'min-h-11',
              links.has('/playground') && 'hidden md:inline-flex'
            )}
            variant='ghost'
            render={<Link to='/usage-logs' />}
          >
            {t('Usage Logs')}
          </Button>
        )}
        <Button
          variant='ghost'
          size='sm'
          className='ms-auto min-h-11'
          onClick={() => {
            client.removeQueries({
              queryKey: ['recent-public-model', user.id],
              exact: true,
            })
            setDismissed(user.id)
          }}
        >
          {t('Hide')}
        </Button>
      </div>
    )
  let catalog: ReactNode = null
  if (access.pricing && isLoading) {
    catalog = (
      <div aria-busy='true' aria-label={t('Recommended models')}>
        {fallback}
      </div>
    )
  }
  if (access.pricing && error) {
    catalog = (
      <ErrorState
        title={t('Failed to load models')}
        onRetry={() => void refetch()}
      />
    )
  }
  if (ordered.length) {
    catalog = (
      <Suspense fallback={fallback}>
        <RecommendedModels
          models={ordered}
          priceRate={priceRate}
          usdExchangeRate={usdExchangeRate}
          examples={availableExamples}
          onExample={
            visible.includes('examples')
              ? (name) => {
                  setSelected(name)
                  const section =
                    document.querySelector<HTMLElement>('#home-code-samples')
                  section?.focus({ preventScroll: true })
                  section?.scrollIntoView?.({ block: 'start' })
                }
              : undefined
          }
        />
      </Suspense>
    )
  }
  const sections: Record<HomeSection, ReactNode> = {
    hero: (
      <>
        <Hero
          access={access}
          layout={layout}
          language={props.previewLanguage}
        />
        {shortcuts}
      </>
    ),
    stats: (
      <Stats
        catalog={
          hasCatalog || ordered.length
            ? { models: ordered.length, vendors }
            : undefined
        }
        monitors={monitors}
        siteStatus={status}
        showHealth={Boolean(status && modules.groupHealth && !props.preview)}
        playground={links.has('/playground')}
        showExamples={visible.includes('examples')}
        protocols={
          new Set(
            supportedExamples.flatMap(
              (model) => model.supported_endpoint_types ?? []
            )
          )
        }
      />
    ),
    models: catalog,
    examples: !guided && examples,
    features: <Features />,
    steps: (
      <HowItWorks steps={steps} adminSteps={adminSteps}>
        {guided && examples}
      </HowItWorks>
    ),
    updates: <Updates showUptime={monitors.length > 0} />,
    signup: (
      <CTA access={access} layout={layout} language={props.previewLanguage} />
    ),
  }
  const Container = props.preview ? 'div' : 'main'

  return (
    <Container
      className={cn(
        'relative isolate pb-6',
        props.preview
          ? 'public-page-frame w-full min-w-0 pt-20 @min-[64rem]/preview:pt-24 [--public-gutter:clamp(0px,calc((100cqw-64rem)*0.18),min(4cqw,6rem))]!'
          : 'public-page-frame grow pt-20 lg:pt-24'
      )}
    >
      {visible.map((section) => (
        <Fragment key={section}>{sections[section]}</Fragment>
      ))}
    </Container>
  )
}
