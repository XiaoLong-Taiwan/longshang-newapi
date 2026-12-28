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
import { Activity, BarChart3, WalletCards } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota, formatTimestampToDate } from '@/lib/format'

import type { UserWalletData } from '../types'

interface WalletStatsCardProps {
  user: UserWalletData | null
  loading?: boolean
  failed?: boolean
  onRetry: () => void
  updatedAt: number
}

export function WalletStatsCard(props: WalletStatsCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const grid =
    'bg-border grid grid-cols-1 gap-px overflow-hidden rounded-lg border @xs/stats:grid-cols-2 @xl/stats:grid-cols-3'
  const cell =
    'bg-card min-w-0 p-3 @xs/stats:first:col-span-2 @xl/stats:first:col-span-1 @2xl/stats:px-5 @2xl/stats:py-4'

  if (props.loading) {
    return (
      <div className='@container/stats'>
        <div className={grid}>
          {['balance', 'usage', 'requests'].map((key) => (
            <div key={key} className={cell}>
              <Skeleton className='h-3.5 w-full' />
              <Skeleton className='mt-2 h-6 w-full sm:h-7' />
              <Skeleton className='mt-1.5 hidden h-3.5 w-24 @xl/stats:block' />
            </div>
          ))}
        </div>
      </div>
    )
  }
  if (!props.user) {
    return (
      <ErrorState
        className='min-h-28'
        title={t('Unable to load wallet balance')}
        onRetry={props.onRetry}
      />
    )
  }
  const stats: {
    label: string
    value: string
    description: string
    icon: typeof WalletCards
    tone: IconBadgeTone
  }[] = [
    {
      label: t('Current Balance'),
      value: formatQuota(props.user.quota),
      description: t('Remaining quota'),
      icon: WalletCards,
      tone: 'success',
    },
    {
      label: t('Total Usage'),
      value: formatQuota(props.user.used_quota),
      description: t('Total consumed quota'),
      icon: BarChart3,
      tone: 'info',
    },
    {
      label: t('API Requests'),
      value: formatNumber(props.user.request_count, locale),
      description: t('Total requests made'),
      icon: Activity,
      tone: 'chart-4',
    },
  ]

  return (
    <div className='@container/stats space-y-2'>
      {props.failed && (
        <Alert variant='destructive'>
          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
            <span>
              {t('Refresh failed. Showing the last successful snapshot.')}{' '}
              {t('Last updated')}{' '}
              {formatTimestampToDate(props.updatedAt, 'milliseconds')}
            </span>
            <Button variant='outline' size='sm' onClick={props.onRetry}>
              {t('Retry')}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <div className={grid}>
        {stats.map((item) => (
          <div key={item.label} className={cell}>
            <div className='flex items-center gap-1.5 sm:gap-2.5'>
              <IconBadge tone={item.tone} size='stat'>
                <item.icon />
              </IconBadge>
              <div className='text-muted-foreground text-xs font-medium wrap-anywhere'>
                {item.label}
              </div>
            </div>

            <div className='text-foreground mt-1.5 overflow-x-auto font-mono text-base font-bold tracking-tight whitespace-nowrap tabular-nums @xl/stats:mt-2.5 @2xl/stats:text-xl'>
              {item.value}
            </div>
            <div className='text-muted-foreground mt-1 hidden text-xs wrap-anywhere @xl/stats:block'>
              {item.description}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
