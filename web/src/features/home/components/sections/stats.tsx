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

import { CopyButton } from '@/components/copy-button'
import type { UptimeMonitor } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getApiServerUrl, type StatusData } from '@/lib/status-query'
import { cn } from '@/lib/utils'

import { StatItem } from '../stat-item'

interface StatsProps {
  catalog?: { models: number; vendors: number }
  monitors: UptimeMonitor[]
  siteStatus: StatusData | null
}

export function Stats(props: StatsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const root = props.siteStatus
    ? getApiServerUrl(props.siteStatus).replace(/\/v1$/, '')
    : ''
  const apiUrl = root ? `${root}/v1` : ''
  const hasMonitoring = props.monitors.length > 0
  const online = props.monitors.filter((monitor) => monitor.status === 1).length
  const allOnline = hasMonitoring
    ? online === props.monitors.length
    : !!props.siteStatus
  let status = props.siteStatus ? t('Online') : t('Unknown')
  if (hasMonitoring) {
    status = `${formatNumber(online, locale)} / ${formatNumber(
      props.monitors.length,
      locale
    )}`
  }

  return (
    <section id='home-api' className='@container/stats scroll-mt-24 py-2'>
      <div className='bg-card border-border/70 grid auto-cols-fr overflow-hidden rounded-md border shadow-xs @4xl/stats:grid-flow-col @4xl/stats:py-4'>
        <dl className='grid min-w-0 auto-cols-fr grid-flow-col divide-x py-3 @4xl/stats:contents'>
          {hasMonitoring && (
            <StatItem
              description={t('Site API')}
              value={props.siteStatus ? t('Online') : t('Unknown')}
            />
          )}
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
                    allOnline ? 'bg-success' : 'bg-warning'
                  )}
                />
                {status}
              </>
            }
          />
        </dl>
        {apiUrl && (
          <div className='@container/address flex min-w-0 items-center justify-center gap-2 border-t px-2 py-2 @4xl/stats:border-t-0 @4xl/stats:border-l @4xl/stats:py-0'>
            <div className='flex min-w-0 flex-col items-center gap-0.5 @xs/address:flex-row @xs/address:gap-2'>
              <span className='text-muted-foreground shrink-0 text-xs @xs/address:text-sm'>
                {t('Base URL')}
              </span>
              <code
                className='min-w-0 text-center text-xs [overflow-wrap:anywhere] @xs/address:text-sm'
                title={apiUrl}
              >
                {apiUrl}
              </code>
            </div>
            <CopyButton
              value={apiUrl}
              tooltip={t('Copy API URL')}
              className='size-11'
            />
          </div>
        )}
      </div>
    </section>
  )
}
