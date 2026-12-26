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

import type { UptimeMonitor } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { StatItem } from '../stat-item'

interface StatsProps {
  catalog?: { models: number; vendors: number }
  monitors: UptimeMonitor[]
  siteOnline: boolean
}

export function Stats(props: StatsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const hasMonitoring = props.monitors.length > 0
  const online = props.monitors.filter((monitor) => monitor.status === 1).length
  const allOnline = hasMonitoring
    ? online === props.monitors.length
    : props.siteOnline
  let status = props.siteOnline ? t('Online') : t('Unknown')
  if (hasMonitoring) {
    status = `${formatNumber(online, locale)} / ${formatNumber(
      props.monitors.length,
      locale
    )}`
  }

  return (
    <section className='relative px-4 py-4 sm:px-6 sm:py-6'>
      <dl className='bg-border border-border/70 mx-auto grid max-w-6xl auto-cols-fr grid-flow-col gap-px overflow-hidden rounded-md border shadow-xs'>
        {props.catalog && (
          <>
            <StatItem
              value={formatNumber(props.catalog.models, locale)}
              description={t('Models')}
            />
            {props.catalog.vendors > 0 && (
              <StatItem
                value={formatNumber(props.catalog.vendors, locale)}
                description={t('Providers')}
              />
            )}
          </>
        )}
        <StatItem
          description={hasMonitoring ? t('Monitors online') : t('Site API')}
          value={
            <>
              <span
                aria-hidden
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  allOnline ? 'bg-emerald-500' : 'bg-amber-500'
                )}
              />
              {status}
            </>
          }
        />
      </dl>
    </section>
  )
}
