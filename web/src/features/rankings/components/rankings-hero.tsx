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
import { useTranslation } from 'react-i18next'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import type { RankingPeriod } from '../types'

const PERIODS: { id: RankingPeriod; labelKey: string }[] = [
  { id: 'today', labelKey: 'Last 24 hours' },
  { id: 'week', labelKey: 'Last 7 days' },
  { id: 'month', labelKey: 'Last 30 days' },
  { id: 'year', labelKey: 'Last 365 days' },
]

type RankingsHeroProps = {
  children: React.ReactNode
  period: RankingPeriod
  onPeriodChange: (period: RankingPeriod) => void
}

/**
 * Hero strip for the rankings page. Intentionally minimal — title +
 * subtitle + period tabs only.
 */
export function RankingsHero(props: RankingsHeroProps) {
  const { t } = useTranslation()

  return (
    <Tabs
      value={props.period}
      onValueChange={(value) => props.onPeriodChange(value as RankingPeriod)}
      className='min-w-0 gap-4 sm:gap-6'
    >
      <section className='space-y-3 wrap-anywhere max-lg:px-3 sm:space-y-5'>
        <div className='space-y-2'>
          <h1 className='text-[clamp(1.75rem,4vw,2.5rem)] leading-[1.15] font-bold tracking-tight'>
            {t('Rankings')}
          </h1>
          <p className='text-muted-foreground/80 max-w-2xl text-sm'>
            {t(
              'Discover the most-used models and rising vendors on the platform, updated from live usage data.'
            )}
          </p>
        </div>

        <TabsList
          variant='line'
          activateOnFocus
          aria-label={t('Period')}
          className='w-full flex-wrap justify-start border-b px-0 group-data-horizontal/tabs:h-auto'
        >
          {PERIODS.map((p) => (
            <TabsTrigger
              key={p.id}
              value={p.id}
              className='h-auto min-h-10 flex-none px-2 text-sm whitespace-normal sm:px-3'
            >
              {t(p.labelKey)}
            </TabsTrigger>
          ))}
        </TabsList>
      </section>
      {PERIODS.map(({ id }) => (
        <TabsContent
          key={id}
          value={id}
          className='min-w-0 space-y-4 sm:space-y-8'
        >
          {props.period === id && props.children}
        </TabsContent>
      ))}
    </Tabs>
  )
}
