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
  useCallback,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { AnimateInView } from '@/components/animate-in-view'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useUptimeStatus } from '@/features/dashboard/hooks/use-uptime-status'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { orderCatalogModels } from '@/features/pricing/lib/model-order'
import type { PricingData, PricingModel } from '@/features/pricing/types'
import { parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'
import { statusQueryOptions } from '@/lib/status-query'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getHomeAccess, useHomeConsoleLinks } from '../lib/home-access'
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
import { Usage } from './sections/usage'

const RecommendedModels = lazy(() =>
  import('./sections/recommended-models').then((m) => ({
    default: m.RecommendedModels,
  }))
)
const HeroTerminalDemo = lazy(() =>
  import('./hero-terminal-demo').then((m) => ({ default: m.HeroTerminalDemo }))
)

function HomeCodeSamples(props: { embedded: boolean }) {
  const { t } = useTranslation()
  const [ready, setReady] = useState(typeof IntersectionObserver !== 'function')
  const observe = useCallback((section: HTMLElement | null) => {
    if (!section) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setReady(true)
      },
      { rootMargin: '320px 0px' }
    )
    observer.observe(section)
    return () => observer.disconnect()
  }, [])

  const placeholder = (
    <>
      <h2 className='mb-5 text-2xl font-semibold tracking-tight max-lg:px-3 sm:text-3xl'>
        {t('Code samples')}
      </h2>
      <Skeleton className='h-96 w-full motion-reduce:animate-none' />
    </>
  )

  return (
    <section
      id='home-code-samples'
      tabIndex={-1}
      ref={ready ? undefined : observe}
      onFocus={ready ? undefined : () => setReady(true)}
      className={
        props.embedded ? 'min-w-0 scroll-mt-24' : 'scroll-mt-24 py-8 sm:py-10'
      }
    >
      {ready ? (
        <Suspense fallback={placeholder}>
          <HeroTerminalDemo />
        </Suspense>
      ) : (
        placeholder
      )}
    </section>
  )
}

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

export function DefaultHome(props: {
  authenticated: boolean
  layout?: HomeLayout
  preview?: boolean
  previewLanguage?: string
}) {
  const { t, i18n } = useTranslation()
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
  const needsCatalog = visible.includes('stats') || visible.includes('models')
  // Only a live status result can grant access, never the persisted placeholder.
  const { data, isError } = useQuery(statusQueryOptions)
  const status = isError ? null : (data ?? null)
  const access = getHomeAccess(status, props.authenticated)
  const modules = parseHeaderNavModulesFromStatus(status)
  const links = useHomeConsoleLinks(status)
  if (access.primary === '/dashboard' && !links.has('/dashboard')) {
    access.primary = null
  }
  const steps: HomeGuideStep[] = []
  if (access.pricing) {
    steps.push({
      label: t('Search models'),
      description: t('Find a model by name, provider or task.'),
      to: '/pricing',
    })
  }
  if (props.authenticated) {
    if (links.has('/keys')) {
      steps.push({
        label: t('API Keys'),
        description: t('Create an API key and set its usage limit.'),
        to: '/keys',
      })
    }
    if (links.has('/playground')) {
      steps.push({
        label: t('Playground'),
        description: t('Try a prompt and see how the model responds.'),
        to: '/playground',
      })
    }
  } else if (access.pricing) {
    steps.push({
      label: t('Compare models'),
      description: t('Compare prices and supported API formats.'),
      to: '/pricing',
    })
  }
  if (!props.authenticated && access.primary) {
    const register = access.primary === '/sign-up'
    steps.push({
      label: register ? t('Sign up') : t('Continue to sign in'),
      description: register
        ? t('Create an account to start using the API.')
        : t('Sign in to manage your API access.'),
      to: access.primary,
    })
  }
  if (access.docs) {
    steps.push({
      label: t('Documentation'),
      description: t('Look up API endpoints and request parameters.'),
      href: access.docs,
    })
  }
  if (visible.includes('examples')) {
    steps.push({
      label: t('Connect'),
      description: t(
        'Choose a language and run the sample to send your first request.'
      ),
      href: '#home-code-samples',
    })
  }
  if (visible.includes('stats') && status) {
    steps.push({
      label: t('Base URL'),
      description: t('Copy the API base URL into your client.'),
      href: '#home-api',
    })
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
  const examples = <HomeCodeSamples embedded={guided} />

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
          exampleEndpoints={
            visible.includes('examples') ? endpointMap : undefined
          }
        />
      </Suspense>
    )
  }
  // Only the opening banner goes behind the fixed navigation. Keep reordered
  // sections and the editor preview inside their own page frame.
  const fullScreen = !props.preview && visible[0] === 'hero'
  const sections: Record<HomeSection, ReactNode> = {
    hero: fullScreen ? (
      shortcuts
    ) : (
      <>
        <Hero
          access={access}
          layout={layout}
          language={props.previewLanguage}
          preview={props.preview}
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
      />
    ),
    models: catalog,
    examples: !guided && examples,
    features: <Features />,
    usage: (
      <Usage
        overview={links.has('/dashboard')}
        logs={links.has('/usage-logs')}
        language={props.previewLanguage}
      />
    ),
    steps: <HowItWorks steps={steps}>{guided && examples}</HowItWorks>,
    updates: <Updates showUptime={monitors.length > 0} />,
    signup: (
      <CTA access={access} layout={layout} language={props.previewLanguage} />
    ),
  }
  const Container = props.preview ? 'div' : 'main'
  const detailsId =
    fullScreen && visible.some((section) => sections[section])
      ? 'home-details'
      : undefined

  return (
    <Container
      className={cn(
        'relative isolate w-full min-w-0 pb-6',
        !props.preview && 'grow'
      )}
    >
      {fullScreen && (
        <Hero
          access={access}
          layout={layout}
          fullScreen
          detailsId={detailsId}
        />
      )}
      <div
        id={detailsId}
        tabIndex={detailsId ? -1 : undefined}
        className={cn(
          'public-page-frame',
          fullScreen && 'pt-4 empty:hidden',
          !fullScreen && !props.preview && 'pt-20 lg:pt-24',
          props.preview &&
            'pt-20 @min-[64rem]/preview:pt-24 [--public-gutter:clamp(0px,calc((100cqw-64rem)*0.18),min(4cqw,6rem))]!'
        )}
      >
        {visible.map((section) => {
          const content = sections[section]
          if (!content) return null
          // The hero, steps and feature cards have their own entrance timing.
          if (
            props.preview ||
            section === 'hero' ||
            section === 'steps' ||
            section === 'features'
          ) {
            return <Fragment key={section}>{content}</Fragment>
          }
          return (
            <AnimateInView
              key={section}
              threshold={0}
              delay={section === 'stats' ? 120 : 0}
            >
              {content}
            </AnimateInView>
          )
        })}
      </div>
    </Container>
  )
}
