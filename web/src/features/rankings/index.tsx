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
import { useNavigate, useSearch } from '@tanstack/react-router'
import { RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { PublicLayout } from '@/components/layout/components/public-layout'
import { PageTransition } from '@/components/page-transition'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  PricingLinkProvider,
  MarketShareSection,
  ModelsSection,
  PulseSection,
  RankingsHero,
} from './components'
import { useRankings } from './hooks/use-rankings'
import type { RankingPeriod } from './types'

const VALID_PERIODS = new Set<RankingPeriod>(['today', 'week', 'month', 'year'])

export function Rankings() {
  const { t, i18n } = useTranslation()
  const search = useSearch({ from: '/rankings/' })
  const navigate = useNavigate()

  const period: RankingPeriod = VALID_PERIODS.has(
    search.period as RankingPeriod
  )
    ? (search.period as RankingPeriod)
    : 'week'

  const rankingsQuery = useRankings(period)
  const snapshot = rankingsQuery.data?.data
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const refresh = () => void rankingsQuery.refetch()

  const handlePeriodChange = (next: RankingPeriod) => {
    navigate({
      to: '/rankings',
      search: (prev) => ({ ...prev, period: next }),
    })
  }

  let content
  if (rankingsQuery.isLoading) content = <RankingsLoading />
  else if (!snapshot) {
    content = (
      <ErrorState
        title={t('Unable to load rankings')}
        description={getServerErrorMessage(
          rankingsQuery.error,
          t('Unable to load rankings data')
        )}
        onRetry={refresh}
      />
    )
  } else {
    content = (
      <>
        <div className='flex flex-wrap items-center justify-end gap-3 max-lg:px-3'>
          {rankingsQuery.isError && (
            <p role='alert' className='text-warning me-auto text-sm'>
              {t('Refresh failed. Showing the last successful snapshot.')}
            </p>
          )}
          <span className='text-muted-foreground text-xs tabular-nums'>
            {t('Last updated')}{' '}
            {new Date(rankingsQuery.dataUpdatedAt).toLocaleString(locale)}
          </span>
          <Button
            variant='outline'
            disabled={rankingsQuery.isFetching}
            aria-busy={rankingsQuery.isFetching}
            onClick={refresh}
          >
            <RefreshCw
              data-icon='inline-start'
              aria-hidden
              className={rankingsQuery.isFetching ? 'animate-spin' : undefined}
            />
            {t('Refresh')}
          </Button>
        </div>
        <ModelsSection
          history={snapshot.models_history}
          rows={snapshot.models}
          period={period}
        />

        <MarketShareSection
          history={snapshot.vendor_share_history}
          rows={snapshot.vendors}
          period={period}
        />

        <PulseSection
          movers={snapshot.top_movers}
          droppers={snapshot.top_droppers}
        />
      </>
    )
  }

  return (
    <PublicLayout showMainContainer={false}>
      <main className='relative'>
        <div
          aria-hidden='true'
          className='public-page-glow pointer-events-none absolute inset-x-0 top-0 h-[520px]'
        />
        <PageTransition className='public-page-frame relative pt-20 pb-10 sm:pb-12 lg:pt-24'>
          <RankingsHero period={period} onPeriodChange={handlePeriodChange}>
            <PricingLinkProvider>{content}</PricingLinkProvider>
          </RankingsHero>
        </PageTransition>
      </main>
    </PublicLayout>
  )
}

function RankingsLoading() {
  return (
    <div className='space-y-6'>
      <Skeleton className='h-[420px] w-full rounded-xl' />
      <Skeleton className='h-[360px] w-full rounded-xl' />
      <Skeleton className='h-[180px] w-full rounded-xl' />
    </div>
  )
}
