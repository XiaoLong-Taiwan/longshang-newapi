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

import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

interface AccountStatsProps {
  user: { quota: number; used_quota: number; request_count: number } | null
  embedded?: boolean
}

export function AccountStats(props: AccountStatsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const stats: {
    label: string
    value: string | null
    description: string
    icon: typeof WalletCards
    tone: IconBadgeTone
  }[] = [
    {
      label: t('Current Balance'),
      value: props.user && formatQuota(props.user.quota),
      description: t('Remaining quota'),
      icon: WalletCards,
      tone: 'success',
    },
    {
      label: t('Total Usage'),
      value: props.user && formatQuota(props.user.used_quota),
      description: t('Total consumed quota'),
      icon: BarChart3,
      tone: 'info',
    },
    {
      label: t('API Requests'),
      value: props.user && formatNumber(props.user.request_count, locale),
      description: t('Total requests made'),
      icon: Activity,
      tone: 'chart-4',
    },
  ]

  return (
    <div className='@container/stats'>
      <dl
        aria-busy={!props.user}
        className={cn(
          'bg-border gap-px overflow-hidden @xl/stats:grid-cols-3',
          props.embedded
            ? 'flex flex-wrap border-t @xl/stats:grid'
            : 'grid grid-cols-1 rounded-lg border @xs/stats:grid-cols-2'
        )}
      >
        {stats.map((item, index) => (
          <div
            key={item.label}
            className={cn(
              'bg-card flex flex-col p-3',
              props.embedded
                ? 'max-w-full flex-1 first:basis-full @xl/stats:min-w-0 @2xl/stats:px-7 @2xl/stats:py-5'
                : 'min-w-0 @xs/stats:first:col-span-2 @xl/stats:first:col-span-1 @2xl/stats:px-5 @2xl/stats:py-4'
            )}
          >
            <dt className='text-muted-foreground flex flex-1 items-center gap-1.5 text-xs font-medium wrap-anywhere sm:gap-2'>
              {item.value === null ? (
                <Skeleton className='h-5 w-24 max-w-full sm:h-7' />
              ) : (
                <>
                  <IconBadge tone={item.tone} size='stat'>
                    <item.icon />
                  </IconBadge>
                  <span>{item.label}</span>
                </>
              )}
            </dt>
            <dd
              className={cn(
                'text-foreground mt-1.5 overflow-x-auto text-base tracking-tight whitespace-nowrap tabular-nums',
                props.embedded
                  ? 'font-semibold @xl/stats:mt-2 @xl/stats:text-lg @5xl/stats:text-2xl'
                  : 'font-mono font-bold @xl/stats:mt-2.5 @2xl/stats:text-xl',
                props.embedded && index === 0 && '@max-xl/stats:text-2xl'
              )}
            >
              {item.value ?? <Skeleton className='h-[1lh] w-28 max-w-full' />}
            </dd>
            <dd className='text-muted-foreground mt-1 hidden text-xs wrap-anywhere @xl/stats:block'>
              {item.value === null ? (
                <Skeleton className='h-4 w-24 max-w-full' />
              ) : (
                item.description
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
