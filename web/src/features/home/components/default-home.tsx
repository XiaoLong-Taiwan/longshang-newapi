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
import { Fragment, lazy, Suspense, useMemo, type ReactNode } from 'react'

import { Skeleton } from '@/components/ui/skeleton'
import { useUptimeStatus } from '@/features/dashboard/hooks/use-uptime-status'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { orderCatalogModels } from '@/features/pricing/lib/model-order'
import { statusQueryOptions } from '@/lib/status-query'
import { cn } from '@/lib/utils'

import { getHomeAccess } from '../lib/home-access'
import {
  defaultHomeLayout,
  type HomeLayout,
  type HomeSection,
} from '../lib/home-layout'
import { CTA } from './sections/cta'
import { Features } from './sections/features'
import { Hero } from './sections/hero'
import { HowItWorks } from './sections/how-it-works'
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

export function DefaultHome(props: {
  authenticated: boolean
  layout?: HomeLayout
  preview?: boolean
}) {
  const layout = props.layout ?? defaultHomeLayout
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
  const {
    hasCatalog,
    models,
    modelOrder,
    endpointMap,
    priceRate,
    usdExchangeRate,
  } = usePricingData(access.pricing && needsCatalog)
  const ordered = useMemo(
    () =>
      hasCatalog ? orderCatalogModels(models, modelOrder?.recommended) : [],
    [hasCatalog, models, modelOrder]
  )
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
  const examples = (
    <Suspense fallback={fallback}>
      <HeroTerminalDemo
        models={ordered}
        endpointMap={endpointMap}
        embedded={guided}
      />
    </Suspense>
  )

  const sections: Record<HomeSection, ReactNode> = {
    hero: <Hero access={access} layout={layout} />,
    stats: (
      <Stats
        catalog={hasCatalog ? { models: ordered.length, vendors } : undefined}
        monitors={monitors}
        siteStatus={status}
      />
    ),
    models: ordered.length > 0 && (
      <Suspense fallback={fallback}>
        <RecommendedModels
          models={ordered}
          priceRate={priceRate}
          usdExchangeRate={usdExchangeRate}
        />
      </Suspense>
    ),
    examples: !guided && examples,
    features: <Features />,
    steps: <HowItWorks>{guided && examples}</HowItWorks>,
    updates: <Updates showUptime={monitors.length > 0} />,
    signup: <CTA access={access} layout={layout} />,
  }
  const Container = props.preview ? 'div' : 'main'

  return (
    <Container
      className={cn(
        'relative isolate pb-6',
        props.preview
          ? 'w-full min-w-0 px-3 pt-4 sm:px-6'
          : 'public-page-frame grow pt-20 lg:pt-24'
      )}
    >
      {visible.map((section) => (
        <Fragment key={section}>{sections[section]}</Fragment>
      ))}
    </Container>
  )
}
